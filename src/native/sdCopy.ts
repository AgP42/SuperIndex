// v0.10.0: a copy of the tablet's storage on the SD card, so a failure of the
// internal memory loses nothing. Every folder of the internal storage (Note,
// Document, EXPORT, MyStyle…) is copied to <card>/SuperIndex-Backup/ with
// the same folders, except the ones the user unticked (and Android/, hidden
// folders). Only new and modified files are copied again; nothing is ever
// deleted on the card (a file deleted on the tablet keeps its copy there).
import {FileUtils} from 'sn-plugin-lib';
import {ensureDeletePermission} from './permissions';
import {AUDIO_NOTE_DIR} from '../core/export/layout';
import {
  listDirNative,
  pluginDir,
  readStateJson,
  readTextFileUtf8,
  stateBackup,
  writeTextAtomic,
} from './fs';
import {overlayModule} from './overlayModule';
import {
  USER_DIR,
  backupExcluded,
  readSettings,
  settingsBroken,
} from './settings';
import {
  changedSince,
  isDenied,
  planSdCopy,
  sdTarget,
  type SdCopied,
  type SdSource,
  adopted,
  ghostsOf,
} from '../core/export/sdCopyPlan';
import {dirname} from '../core/util/docPath';
import {
  BIN_DIR,
  binStamp,
  planClean,
  type Stale,
} from '../core/export/cleanPlan';

// A clean-up from memory checks at most this many files one by one.
export const QUICK_MAX = 300;
import {splitVolumes} from '../core/export/volumes';
import {isExcluded} from '../core/export/exclude';
import {log} from '../core/util/log';
import {journal} from './journal';

// The export and the recordings' transcripts may be adopted where they are.
const adoptable = (p: string): boolean =>
  p.startsWith('/storage/emulated/0/EXPORT/') ||
  p.startsWith(`${AUDIO_NOTE_DIR}/`);

const TAG = '[SuperIndex.sdCopy]';
export const INTERNAL = '/storage/emulated/0';
export const SD_STATE = 'sdcopy.json'; // in the plugin's private folder
// Never copied: apps' own data, and folders the user does not see.
// Also the copies' own memories saved by the cache backup: they change on
// every run and would be sent again after every export.
export const sdSkipped = (path: string, name: string): boolean =>
  name.startsWith('.') ||
  path === `${INTERNAL}/Android` ||
  path === `${USER_DIR}/backup/copies` ||
  // 1.3.11: the plugin's own logs change at every run (copied every time)
  path === `${USER_DIR}/SuperIndex-log.txt` ||
  path === `${USER_DIR}/kdrive-test.log`;

// 1.3.11: which files a copy takes, in the journal (a few: their names)
export const namesOf = (todo: ReadonlyArray<{path: string}>): string =>
  todo.length === 0 || todo.length > 12
    ? ''
    : `: ${todo
        .map(x => x.path.replace(/^\/storage\/emulated\/0\//, ''))
        .join(', ')}`;

export type SdCopyInfo = {
  at: number; // last successful run
  card: string; // the folder the notes were copied to
  notes: number; // files to keep on the card at that time
  copied: number; // copied by that run
  failed: number; // could not be copied (or not tried: the run stopped)
  denied?: number; // v0.13.1: the system does not let the plugin read them
};
// cardId: v0.13.1, also written on the card: another card (or a wiped one)
// makes the next run check everything again.
type State = {
  copied: SdCopied;
  verifyNext?: boolean; // set by Import backup: check the card first
  layout12?: boolean; // 1.2: checked once after the move to the new layout
  denied?: SdCopied;
  cardId?: string;
  last?: SdCopyInfo;
};
const MARKER = '.superexport-backup.json'; // kept from SuperExport

const stateFile = async (): Promise<string | null> => {
  const d = await pluginDir();
  return d === null ? null : `${d}/${SD_STATE}`;
};

// 1.3.12: kept in memory (the Export tab parsed the whole file, one entry
// per copied file, to show a date). Unreadable: throws, so a copy never
// starts from nothing; damaged: its copy in the cache backup.
let mem: State | null = null;
export const resetSdState = (): void => {
  mem = null; // replaced on disk (a backup imported)
};
const readState = async (): Promise<State> => {
  if (mem !== null) {
    return mem;
  }
  const f = await stateFile();
  const o = (
    f === null
      ? null
      : await readStateJson(f, stateBackup(`copies/${SD_STATE}`))
  ) as State | null;
  mem =
    o !== null && typeof o === 'object' && typeof o.copied === 'object'
      ? o
      : {copied: {}};
  return mem;
};
const saveState = async (s: State): Promise<void> => {
  mem = s;
  const f = await stateFile();
  if (f !== null) {
    await writeTextAtomic(f, JSON.stringify(s));
  }
};

// v0.16.0: the SD card only, never a USB drive (a DJI Mic plugged in).
export const findSdCard = async (): Promise<string | null> => {
  const r = await overlayModule()
    ?.listStorageVolumes?.()
    .catch(() => null);
  if (r?.success !== true) {
    return null;
  }
  return splitVolumes(r.roots ?? [], r.appDirs ?? [], r.volumes ?? []).sd;
};

export const readSdCopyInfo = async (): Promise<SdCopyInfo | null> =>
  (await readState()).last ?? null;

export class StoppedError extends Error {}

const walkFiles = async (
  dir: string,
  excluded: readonly string[],
  out: SdSource[],
  shouldStop: () => boolean = () => false,
): Promise<void> => {
  if (shouldStop()) {
    throw new StoppedError('stopped');
  }
  const list = await listDirNative(dir);
  if (list === null) {
    throw new Error(
      `could not read ${dir.slice(INTERNAL.length + 1) || 'the storage'}`,
    );
  }
  for (const e of list) {
    const p = `${dir}/${e.name}`;
    if (sdSkipped(p, e.name) || isExcluded(p, excluded)) {
      continue;
    }
    if (!e.isDir && dir === INTERNAL) {
      continue; // loose files at the root (system updates…): folders only
    }
    if (e.isDir) {
      await walkFiles(p, excluded, out, shouldStop);
    } else if (!e.name.endsWith('.tmp-write')) {
      out.push({path: p, size: e.size ?? -1, mtime: e.mtime ?? 0});
    }
  }
};

// 1.3.12: the files to back up, listed once. The tablet walks its storage
// itself in one call (5 700 files took one call per folder, 4 s, for the SD
// card and again for kDrive); the backups of one export share the list.
let shared: {key: string; sources: SdSource[]} | null | undefined; // undefined: not sharing
export const shareListing = (on: boolean): void => {
  shared = on ? null : undefined;
};
export const listSources = async (
  excluded: readonly string[],
  shouldStop: () => boolean = () => false,
): Promise<SdSource[]> => {
  const key = excluded.join('\n');
  if (shared != null && shared.key === key) {
    return [...shared.sources];
  }
  if (shouldStop()) {
    throw new StoppedError('stopped');
  }
  let out: SdSource[] | null = null;
  const r = await overlayModule()
    ?.walkTree?.(INTERNAL, [
      ...excluded,
      `${INTERNAL}/Android`,
      `${USER_DIR}/backup/copies`,
      `${USER_DIR}/SuperIndex-log.txt`,
      `${USER_DIR}/kdrive-test.log`,
    ])
    .catch(() => null);
  if (r?.success === true && typeof r.paths === 'string') {
    const paths = r.paths === '' ? [] : r.paths.split('\n');
    if (
      paths.length === (r.sizes?.length ?? -1) &&
      paths.length === (r.mtimes?.length ?? -1)
    ) {
      out = [];
      for (let i = 0; i < paths.length; i++) {
        const p = paths[i];
        // loose files at the root (system updates…): folders only; an
        // unfinished write is not a file yet
        if (p.lastIndexOf('/') > INTERNAL.length && !p.endsWith('.tmp-write')) {
          out.push({path: p, size: r.sizes![i], mtime: r.mtimes![i]});
        }
      }
    }
  } else if (r?.code === 'LIST_FAILED') {
    throw new Error(`could not read the storage (${r.message ?? ''})`);
  }
  if (out === null) {
    // an older native module: folder by folder
    out = [];
    await walkFiles(INTERNAL, excluded, out, shouldStop);
  }
  if (shared !== undefined) {
    shared = {key, sources: out};
  }
  return [...out];
};

// Sizes of the files already on the card, by full path.
const walkCard = async (
  dir: string,
  out: Map<string, number>,
  shouldStop: () => boolean,
  dirs?: string[], // the folders met, when asked
  top = true,
): Promise<boolean> => {
  // false: a folder could not be read (a hiccup): the listing is partial,
  // so nothing may be concluded from a file missing in it. (A card pulled
  // out lists as empty: the callers check that it is still there.)
  if (shouldStop()) {
    throw new StoppedError('stopped');
  }
  const list = await listDirNative(dir);
  if (list === null) {
    return false;
  }
  let whole = true;
  for (const e of list) {
    const p = `${dir}/${e.name}`;
    if (e.isDir) {
      if (top && dirs === undefined && e.name === BIN_DIR) {
        continue; // the bin is not part of the backup
      }
      dirs?.push(p);
      whole = (await walkCard(p, out, shouldStop, dirs, false)) && whole;
    } else {
      out.set(p, e.size ?? -1);
    }
  }
  return whole;
};

// Where on the card we can write: the card's root first; if Android refuses,
// the app folder Android keeps on every card for the host app (always
// writable, also visible over USB under Android/data).
const writableFolder = async (
  card: string,
  hadCopies: boolean,
  check = false, // 1.3.5: a Check writes nothing and creates nothing
): Promise<string> => {
  const folder = (await readSettings()).sdFolder;
  const mod = overlayModule();
  const r = await mod?.listStorageVolumes?.().catch(() => null);
  const tries = [
    card,
    ...(r?.appDirs ?? []).filter(a => a.startsWith(`${card}/`)),
  ].map(d => `${d}/${folder}`);
  // 1.2.2: copies were made, but the folder is gone (renamed by hand?): never
  // start again from zero in a new folder; say it and stop.
  if (hadCopies) {
    const here = await Promise.all(
      tries.map(d =>
        mod
          ?.fileExists?.(d)
          .then(x => x?.exists === true)
          .catch(() => false),
      ),
    );
    if (!here.some(Boolean)) {
      throw new Error(
        `the folder ${folder} is not on the card. If you renamed it, type its new name in Settings → Export & backups (its backup section). Nothing was copied`,
      );
    }
  }
  if (check) {
    for (const d of tries) {
      const x = await mod
        ?.fileExists?.(d)
        .then(r => r?.exists === true)
        .catch(() => false);
      if (x === true) {
        return d;
      }
    }
    // never copied yet: the check finds every file missing (nothing created)
    return tries[0];
  }
  let why = 'no answer';
  for (const dest of tries) {
    await mod?.mkdirs?.(dest).catch(() => null);
    const probe = `${dest}/.write-test`;
    const w = await mod?.writeFileUtf8?.(probe, 'ok').catch(() => null);
    if (w?.success === true) {
      await mod?.deleteFile?.(probe).catch(() => null);
      return dest;
    }
    why = w?.message ?? w?.code ?? why;
    log(TAG, `cannot write to ${dest}: ${why}`);
  }
  throw new Error(`the tablet does not let the plugin write to it (${why})`);
};

export type SdProgress = (done: number, total: number) => void;

let running = false;
export const isSdRunning = (): boolean => running;

export const copyToSd = async (
  onProgress: SdProgress,
  shouldStop: () => boolean = () => false,
  opts: {verify?: boolean; dryRun?: boolean} = {},
): Promise<
  SdCopyInfo & {error?: string; checked: boolean; missing?: number}
> => {
  if (running) {
    throw new Error('an SD card copy is already running');
  }
  running = true;
  try {
    return await copyRun(onProgress, shouldStop, opts);
  } finally {
    running = false;
  }
};

const copyRun = async (
  onProgress: SdProgress,
  shouldStop: () => boolean,
  opts: {verify?: boolean; dryRun?: boolean},
): Promise<
  SdCopyInfo & {error?: string; checked: boolean; missing?: number}
> => {
  const mod = overlayModule();
  await readSettings();
  if (settingsBroken()) {
    // the folders left out of the backups may be missing from them
    throw new Error(
      'check the settings first (Settings, first page): they were restored or reset',
    );
  }
  const card = await findSdCard();
  if (card === null) {
    throw new Error('no SD card found');
  }
  const t0 = Date.now();
  const dest = await writableFolder(
    card,
    Object.keys((await readState()).copied ?? {}).length > 0,
    opts.dryRun === true,
  );
  const sources = await listSources(
    backupExcluded(await readSettings()),
    shouldStop,
  );
  const tWalk = Date.now();
  const state = await readState();
  const target = (p: string): string => sdTarget(p, INTERNAL, dest);
  // Same card as last time? (its marker holds our id)
  let marker: string | null = null;
  try {
    marker = JSON.parse(
      (await readTextFileUtf8(`${dest}/${MARKER}`)) ?? 'null',
    )?.id;
  } catch {
    marker = null;
  }
  const verify =
    opts.verify === true ||
    state.verifyNext === true ||
    state.layout12 !== true || // once after the 1.2 layout: adopt what moved
    !state.cardId ||
    marker !== state.cardId;
  let todo: SdSource[];
  if (verify) {
    const onCard = new Map<string, number>();
    const whole = await walkCard(dest, onCard, shouldStop);
    // 1.3.19: the card listed whole: what the memory remembers but is on
    // neither side any more is forgotten here too — only on this plugin's
    // own card (its marker), and if the card is still there after the walk
    // (a card pulled out lists as empty)
    const still = whole
      ? await overlayModule()
          ?.fileExists?.(dest)
          .catch(() => null)
      : null;
    if (
      whole &&
      still?.exists === true &&
      state.cardId !== undefined &&
      marker === state.cardId
    ) {
      const here = new Set(sources.map(x => x.path));
      for (const src of ghostsOf(state.copied, here, p =>
        onCard.has(target(p)),
      )) {
        delete state.copied[src];
      }
    }
    todo = planSdCopy(
      sources,
      state.copied,
      p => onCard.get(p),
      target,
      adoptable,
    ).filter(s => changedSince([s], {}, state.denied ?? {}).length > 0);
    Object.assign(state.copied, adopted(sources, todo, state.copied));
  } else {
    todo = changedSince(sources, state.copied, state.denied ?? {});
  }
  const tPlan = Date.now();
  await journal(
    `  SD copy: ${sources.length} files listed in ${secs(t0, tWalk)}${
      verify ? `, card checked in ${secs(tWalk, tPlan)}` : ''
    }, ${todo.length} to copy → ${dest}${namesOf(todo)}`,
  ).catch(() => undefined);
  log(TAG, `${sources.length} file(s), ${todo.length} to copy → ${dest}`);
  if (opts.dryRun === true) {
    // 1.2.2: "Check the card" only counts; copying is another tap. What it
    // found in place is remembered.
    await saveState(state);
    return {
      at: Date.now(),
      card: dest,
      notes: sources.length,
      copied: 0,
      failed: 0,
      denied: 0,
      checked: true,
      missing: todo.length,
    };
  }

  const made = new Set<string>();
  const denied: SdCopied = {...(state.denied ?? {})};
  let nDenied = 0;
  let failed = 0;
  let inARow = 0;
  let error: string | undefined;
  let done = 0;
  let saved = Date.now();
  onProgress(0, todo.length);
  for (const s of todo) {
    if (shouldStop()) {
      break;
    }
    const to = target(s.path);
    const dir = dirname(to);
    if (!made.has(dir)) {
      await mod?.mkdirs?.(dir).catch(() => null);
      made.add(dir);
    }
    // A big file takes minutes (~1 MB/s measured, 345 MB in 6 min): say which.
    const tBig = Date.now();
    if (s.size >= 50e6) {
      await journal(
        `  SD copy: ${s.path} (${Math.round(s.size / 1e6)} MB)…`,
      ).catch(() => undefined);
    }
    const r = await mod?.copyFile?.(s.path, to).catch(() => null);
    if (s.size >= 50e6) {
      await journal(
        `  SD copy: ${r?.success === true ? 'done' : 'FAILED'} in ${secs(
          tBig,
          Date.now(),
        )}`,
      ).catch(() => undefined);
    }
    done++;
    if (r?.success === true) {
      state.copied[s.path] = {size: s.size, mtime: s.mtime};
      delete denied[s.path];
      inARow = 0;
    } else if (isDenied(r?.message ?? '')) {
      denied[s.path] = {size: s.size, mtime: s.mtime};
      nDenied++;
      await journal(
        `  SD copy: skipped (the system refuses it) ${s.path}`,
      ).catch(() => undefined);
    } else {
      failed++;
      inARow++;
      const why = `${s.path.slice(INTERNAL.length + 1)}: ${
        r?.message ?? 'no answer'
      }`;
      error = error ?? why;
      log(TAG, `copy failed: ${why}`);
      if (failed <= 5) {
        await journal(`  SD copy FAILED: ${why}`).catch(() => undefined);
      }
      if (inARow >= 3) {
        break; // card full or removed: stop rather than fail every file
      }
    }
    if (Date.now() - saved > 10_000) {
      state.denied = denied;
      await saveState(state); // a long first copy survives an interruption
      saved = Date.now();
    }
    onProgress(done, todo.length);
  }
  const info: SdCopyInfo = {
    at: Date.now(),
    card: dest,
    notes: sources.length,
    copied: done - failed - nDenied,
    failed: failed + (todo.length - done),
    denied: nDenied,
  };
  state.denied = denied;
  state.last = info;
  if (verify && done === todo.length) {
    state.verifyNext = false; // checked to the end
    state.layout12 = true;
  }
  if (!state.cardId || marker !== state.cardId) {
    state.cardId = `${Date.now().toString(36)}${Math.random()
      .toString(36)
      .slice(2, 8)}`;
  }
  await mod
    ?.writeFileUtf8?.(`${dest}/${MARKER}`, JSON.stringify({id: state.cardId}))
    .catch(() => null);
  await saveState(state);
  await journal(
    `  SD copy: ${
      info.copied
    } copied, ${failed} failed, ${nDenied} refused by the system, in ${secs(
      t0,
      Date.now(),
    )}`,
  ).catch(() => undefined);
  return {...info, error, checked: verify};
};

const secs = (a: number, b: number): string =>
  `${((b - a) / 1000).toFixed(1)} s`;

// ---- 1.3.13: clean-up (what the tablet no longer has → a dated bin) -------

export type CleanCheck = {
  root: string; // the backup folder
  stale: Stale[];
  files: number; // files in the backup (the bin left out)
  bytes: number; // size of the stale ones
};
export type BinInfo = {root: string; files: number; bytes: number};
export type CleanResult = {moved: number; failed: number; kept: number};

// Right before a file is moved: is it back on the tablet (restored, or its
// folder ticked again) since the check? Then it stays where it is.
export const stillBackedUp = async (src: string): Promise<boolean> => {
  const s = await readSettings();
  if (isExcluded(src, backupExcluded(s))) {
    return false; // left out of the backups: its copy may go
  }
  // never backed up any more (the plugin's own logs, Android/…): its old
  // copy may go too
  for (let p = src; p.length > INTERNAL.length; p = dirname(p)) {
    if (sdSkipped(p, p.slice(p.lastIndexOf('/') + 1))) {
      return false;
    }
  }
  const r = await overlayModule()
    ?.fileExists?.(src)
    .catch(() => null);
  // unsure (no answer): kept, never moved on a doubt
  return r?.exists !== false;
};

// Only one SD job at a time (a copy, a check, a clean-up).
const exclusive = async <T>(fn: () => Promise<T>): Promise<T> => {
  if (running) {
    throw new Error('an SD card job is already running');
  }
  running = true;
  try {
    return await fn();
  } finally {
    running = false;
  }
};

// The backup folder on the card, as it is (never created here).
const backupRoot = async (): Promise<string> => {
  await readSettings();
  if (settingsBroken()) {
    throw new Error(
      'check the settings first (Settings, first page): they were restored or reset',
    );
  }
  const card = await findSdCard();
  if (card === null) {
    throw new Error('no SD card found');
  }
  return writableFolder(
    card,
    Object.keys((await readState()).copied ?? {}).length > 0,
    true,
  );
};

// What the card's backup holds that the tablet no longer has (or that sits
// in a folder now left out of the backups). Nothing is moved.
// quick (1.3.16, "Do all"): from the plugin's memory of what it copied,
// not a walk of the card (8 s).
export const checkSdClean = (
  shouldStop: () => boolean = () => false,
  quick = false,
): Promise<CleanCheck> =>
  exclusive(async () => {
    const root = await backupRoot();
    // every file the backup copies now: never partial (throws if the
    // tablet cannot be read whole)
    const here = new Set(
      (await listSources(backupExcluded(await readSettings()), shouldStop)).map(
        s => s.path,
      ),
    );
    // the card this plugin copies to (its marker holds our id)
    const state = await readState();
    let marker: string | null = null;
    try {
      marker = JSON.parse(
        (await readTextFileUtf8(`${root}/${MARKER}`)) ?? 'null',
      )?.id;
    } catch {
      marker = null;
    }
    if (marker !== null && state.cardId && marker !== state.cardId) {
      throw new Error(
        `${root} holds the backup of another tablet or card: nothing is cleaned there`,
      );
    }
    const copied = state.copied ?? {};
    const stamp = binStamp(new Date());
    // remembered as copied, but on neither side any more: forgotten only
    // once the whole check went well (never on a partial view)
    const ghostList: string[] = [];
    const onCard = new Map<string, number>();
    let stale: Stale[] = [];
    let files = 0;
    let walked = !quick;
    if (quick) {
      // 1.3.18: the memory may remember files long gone from the card too
      // (moved by the 1.2 layout, deleted, cleaned up): each candidate is
      // looked for on the card first. Too many: the card is walked instead.
      const mem = new Map<string, number>();
      for (const [src, c] of Object.entries(copied)) {
        mem.set(sdTarget(src, INTERNAL, root), c.size);
      }
      const cand = planClean(mem, root, here, INTERNAL, stamp, copied);
      if (cand.length <= QUICK_MAX) {
        for (const x of cand) {
          if (shouldStop()) {
            throw new StoppedError('stopped');
          }
          const r = await overlayModule()
            ?.fileExists?.(x.dst)
            .catch(() => null);
          if (r?.success === true && r.exists === false) {
            ghostList.push(x.src);
          } else {
            stale.push(x);
          }
        }
        files = Object.keys(copied).length - ghostList.length;
      } else {
        walked = true;
      }
    }
    if (walked) {
      const whole = await walkCard(root, onCard, shouldStop);
      stale = planClean(onCard, root, here, INTERNAL, stamp, copied);
      // the memory tidied: what is on neither the tablet nor the card —
      // only from a listing read whole
      if (whole) {
        for (const src of Object.keys(copied)) {
          if (!here.has(src) && !onCard.has(sdTarget(src, INTERNAL, root))) {
            ghostList.push(src);
          }
        }
      }
      files = onCard.size;
    }
    const ghosts = ghostList.length;
    if (ghosts > 0) {
      // the card still there at the end (pulled out meanwhile, every file
      // would have looked gone): else nothing is forgotten
      const still = await overlayModule()
        ?.fileExists?.(root)
        .catch(() => null);
      if (still?.exists !== true) {
        throw new Error('the SD card went away during the check');
      }
      for (const src of ghostList) {
        delete copied[src];
      }
      await saveState(state);
    }
    await journal(
      `  SD clean-up check${walked ? '' : ' (from memory)'}: ${
        stale.length
      } of ${files} file(s) no longer on the tablet${
        ghosts > 0 ? `, ${ghosts} forgotten (gone from the card too)` : ''
      }${namesOf(stale.map(x => ({path: x.src})))}`,
    ).catch(() => undefined);
    return {
      root,
      stale,
      files,
      bytes: stale.reduce((n, x) => n + Math.max(0, x.size), 0),
    };
  });

// The files of a check → the bin, kept in the same tree under
// <backup>/_Deleted/<date>/. Forgotten as copied (copied again if they come
// back). Empty folders left behind are removed.
export const sdCleanToBin = (
  plan: CleanCheck,
  onProgress: SdProgress,
  shouldStop: () => boolean = () => false,
): Promise<CleanResult> =>
  exclusive(async () => {
    const mod = overlayModule();
    const state = await readState();
    let moved = 0;
    let failed = 0;
    let kept = 0;
    let saved = Date.now();
    const left = new Set<string>();
    onProgress(0, plan.stale.length);
    for (const [i, x] of plan.stale.entries()) {
      if (shouldStop()) {
        break;
      }
      onProgress(i, plan.stale.length);
      if (await stillBackedUp(x.src)) {
        kept++; // back on the tablet since the check: left alone
        continue;
      }
      // never over a file already in the bin
      const taken = await mod?.fileExists?.(x.bin).catch(() => null);
      if (taken?.exists !== false) {
        failed++;
        continue;
      }
      const r = await mod?.renameFile?.(x.dst, x.bin).catch(() => null);
      if (r?.code === 'NOT_FOUND') {
        // already gone from the card (by hand): forgotten, not a failure
        delete state.copied[x.src];
        continue;
      }
      if (r?.success === true) {
        moved++;
        delete state.copied[x.src];
        if (state.denied) {
          delete state.denied[x.src];
        }
        left.add(dirname(x.dst));
      } else {
        failed++;
      }
      if (Date.now() - saved > 10_000) {
        await saveState(state); // a stop or a crash keeps what moved
        saved = Date.now();
      }
    }
    onProgress(plan.stale.length, plan.stale.length);
    await saveState(state);
    // the folders emptied by the moves, deepest first (never the backup root)
    const dirs = [...left]
      .flatMap(d => {
        const out: string[] = [];
        for (let c = d; c.length > plan.root.length; c = dirname(c)) {
          out.push(c);
        }
        return out;
      })
      .sort((a, b) => b.length - a.length);
    for (const d of new Set(dirs)) {
      await mod?.deleteEmptyDir?.(d).catch(() => null);
    }
    await journal(
      `  SD clean-up: ${moved} file(s) moved to ${plan.root}/${BIN_DIR}, ${kept} back on the tablet (kept), ${failed} failed`,
    ).catch(() => undefined);
    return {moved, failed, kept};
  });

// (read only: no lock, a copy may run meanwhile)
export const sdBinInfo = async (): Promise<BinInfo | null> => {
  const root = await backupRoot().catch(() => null);
  if (root === null) {
    return null;
  }
  const bin = new Map<string, number>();
  await walkCard(`${root}/${BIN_DIR}`, bin, () => false, []);
  return {
    root,
    files: bin.size,
    bytes: [...bin.values()].reduce((n, z) => n + Math.max(0, z), 0),
  };
};

// The bin deleted for good: its files, then its folders.
export const emptySdBin = (
  onProgress: SdProgress,
  shouldStop: () => boolean = () => false,
): Promise<{deleted: number; failed: number}> =>
  exclusive(async () => {
    const mod = overlayModule();
    const root = await backupRoot();
    const bin = `${root}/${BIN_DIR}`;
    const files = new Map<string, number>();
    const dirs: string[] = [];
    await walkCard(bin, files, shouldStop, dirs);
    // 1.3.15: deleting needs the plugin's delete permission, asked at run
    // time, and goes through the host (a plain delete of the plugin's own
    // fails on the card: "46 failed"); then the native module; each file is
    // checked afterwards
    if (!(await ensureDeletePermission())) {
      throw new Error(
        'delete permission refused: allow it in the plugin settings, then try again',
      );
    }
    const gone = async (f: string): Promise<boolean> =>
      (await mod?.fileExists?.(f).catch(() => null))?.exists === false;
    let deleted = 0;
    let failed = 0;
    let i = 0;
    const why: string[] = [];
    onProgress(0, files.size);
    for (const f of files.keys()) {
      if (shouldStop()) {
        break;
      }
      try {
        await (FileUtils as any).deleteFile(f);
      } catch (e) {
        if (why.length < 3) {
          why.push(`host: ${(e as Error).message}`);
        }
      }
      if (!(await gone(f))) {
        const r = await mod?.deleteFile?.(f).catch(() => null);
        if (r?.success !== true && why.length < 3) {
          why.push(`native: ${r?.message ?? 'no answer'}`);
        }
      }
      if (await gone(f)) {
        deleted++;
      } else {
        failed++;
      }
      onProgress(++i, files.size);
    }
    for (const d of [...dirs, bin].sort((a, b) => b.length - a.length)) {
      await mod?.deleteEmptyDir?.(d).catch(() => null);
    }
    // emptied to the end (not stopped): the bin's folders left, through the
    // host too (the card may refuse the plain delete of a folder as well)
    if (!shouldStop() && failed === 0 && !(await gone(bin))) {
      await (FileUtils as any).deleteDir(bin).catch(() => false);
    }
    await journal(
      `  SD bin emptied: ${deleted} file(s) deleted, ${failed} failed${
        why.length > 0 ? ` (${why.join('; ')})` : ''
      }`,
    ).catch(() => undefined);
    return {deleted, failed};
  });

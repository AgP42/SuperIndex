// v0.13.0: the backup to kDrive. The same folders as the SD card copy
// (Settings → Export & backups → Folders backed up) go to /<kDrive>/Supernote-Backup
// with the same tree. Only new and modified files are sent; nothing is ever
// deleted on kDrive. Files of 1 MB and more are sent under a temporary name
// then renamed, so a cut connection never leaves half a file under its real
// name. Each folder is created before the first file sent into it.
import {AUDIO_NOTE_DIR} from '../core/export/layout';
import {pluginDir, readStateJson, stateBackup, writeTextAtomic} from './fs';
import {backupExcluded, readSettings, settingsBroken} from './settings';
import {ensureInternetPermission} from './mistralNative';
import {KDRIVE_STATE, dav, getKDriveAuth} from './kdrive';
import {INTERNAL, StoppedError, listSources, namesOf} from './sdCopy';
import {
  PROPFIND_BODY,
  backupDir,
  davUrl,
  parseListing,
  remotePath,
  statusHint,
  type KDriveAuth,
} from '../core/kdrive/webdav';
import {
  changedSince,
  isDenied,
  planSdCopy,
  type SdCopied,
  type SdSource,
  adopted,
  ghostsOf,
} from '../core/export/sdCopyPlan';
import {sleep} from '../core/util/sleep';
import {journal} from './journal';
import {dirname} from '../core/util/docPath';
import {
  BIN_DIR,
  binStamp,
  planClean,
  type Stale,
} from '../core/export/cleanPlan';
import {
  QUICK_MAX,
  stillBackedUp,
  type BinInfo,
  type CleanCheck,
  type CleanResult,
} from './sdCopy';
import {log} from '../core/util/log';

// The export and the recordings' transcripts may be adopted where they are.
const adoptable = (p: string): boolean =>
  p.startsWith('/storage/emulated/0/EXPORT/') ||
  p.startsWith(`${AUDIO_NOTE_DIR}/`);

const TAG = '[SuperIndex.kdriveCopy]';
export {KDRIVE_STATE};
const BIG = 1_000_000; // from this size: temporary name, then rename

export type KDriveInfo = {
  at: number; // end of the last run
  drive: string;
  files: number; // files to keep on kDrive at that time
  copied: number; // sent by that run
  failed: number; // not sent (or not tried: the run stopped)
  bytes: number; // sent by that run
  denied?: number; // v0.13.1: the system does not let the plugin read them
};
type State = {
  copied: SdCopied;
  denied?: SdCopied;
  verifyNext?: boolean; // set by Import backup: check kDrive first
  layout12?: boolean; // 1.2: checked once after the move to the new layout
  last?: KDriveInfo;
};

const stateFile = async (): Promise<string | null> => {
  const d = await pluginDir();
  return d === null ? null : `${d}/${KDRIVE_STATE}`;
};
// 1.3.12: kept in memory (the Export tab parsed the whole file, one entry
// per copied file, to show a date). Unreadable: throws, so a copy never
// starts from nothing; damaged: its copy in the cache backup.
let mem: State | null = null;
export const resetKDriveState = (): void => {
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
      : await readStateJson(f, stateBackup(`copies/${KDRIVE_STATE}`))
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

export const readKDriveInfo = async (): Promise<KDriveInfo | null> =>
  (await readState()).last ?? null;

let running = false;
export const isKDriveRunning = (): boolean => running;

export type KDriveProgress = {
  done: number;
  total: number;
  bytesDone: number;
  bytesTotal: number;
};

class Fatal extends Error {}

// No HTTP answer (connection cut, Wi-Fi asleep, portal): try twice more,
// after 3 s then 10 s. An HTTP answer, even an error, is returned as is.
const withRetry = async (
  f: () => Promise<Awaited<ReturnType<typeof dav>>>,
): Promise<Awaited<ReturnType<typeof dav>>> => {
  let r = await f();
  for (const wait of [3_000, 10_000]) {
    if (r.status !== 0 || isDenied(r.why)) {
      return r;
    }
    await sleep(wait);
    r = await f();
  }
  return r;
};

// Sizes of the files already on kDrive, by remote path (one listing per
// folder: Depth 1, as kDrive serves it).
const listRemote = async (
  a: KDriveAuth,
  dir: string,
  out: Map<string, number>,
  shouldStop: () => boolean,
  skip?: string, // a folder not walked (the bin)
): Promise<void> => {
  if (shouldStop()) {
    throw new StoppedError('stopped');
  }
  const r = await dav(a, 'PROPFIND', `${dir}/`, {
    headers: {Depth: '1', 'Content-Type': 'application/xml; charset=utf-8'},
    body: PROPFIND_BODY.replace(
      '<d:resourcetype/>',
      '<d:resourcetype/><d:getcontentlength/>',
    ),
    timeoutMs: 60_000,
  });
  if (r.status === 404) {
    return; // not created yet: nothing there
  }
  if (r.status !== 207) {
    throw new Fatal(`could not list ${dir} on kDrive (${r.why})`);
  }
  for (const e of parseListing(r.body)) {
    if (e.path === dir) {
      continue;
    }
    if (e.isDir) {
      if (e.path === skip) {
        continue;
      }
      await listRemote(a, e.path, out, shouldStop, skip);
    } else {
      out.set(e.path, e.size);
    }
  }
};

export const uploadToKDrive = async (
  onProgress: (p: KDriveProgress) => void,
  shouldStop: () => boolean = () => false,
  opts: {verify?: boolean; dryRun?: boolean} = {},
): Promise<KDriveInfo & {error?: string; missing?: number}> => {
  if (running) {
    throw new Error('a kDrive upload is already running');
  }
  await readSettings();
  if (settingsBroken()) {
    throw new Error(
      'check the settings first (Settings, first page): they were restored or reset',
    );
  }
  running = true;
  try {
    return await run(
      onProgress,
      shouldStop,
      opts.verify === true,
      opts.dryRun === true,
    );
  } catch (e) {
    throw e instanceof Fatal ? new Error(e.message) : e;
  } finally {
    running = false;
  }
};

const run = async (
  onProgress: (p: KDriveProgress) => void,
  shouldStop: () => boolean,
  verify: boolean,
  dryRun = false,
): Promise<KDriveInfo & {error?: string; missing?: number}> => {
  const a = await getKDriveAuth();
  if (a === null || a.drive === undefined) {
    throw new Error('kDrive not connected: test the connection first');
  }
  const drive = a.drive;
  if (
    !(await ensureInternetPermission(
      'SuperIndex copies your files to your kDrive (Infomaniak) for the backup you set up. Nothing is sent otherwise.',
    ))
  ) {
    throw new Error('Internet permission refused');
  }
  const t0 = Date.now();
  // Is kDrive reachable at all? One clear message instead of 5000 failures.
  const ping = await withRetry(() =>
    dav(a, 'PROPFIND', '/', {headers: {Depth: '0'}, timeoutMs: 30_000}),
  );
  if (ping.status !== 207) {
    await journal(`  kDrive: no access (${ping.why})`).catch(() => undefined);
    throw new Error(
      ping.status === 0
        ? `no connection to kDrive (${ping.why})`
        : statusHint(ping.status),
    );
  }
  const folder = (await readSettings()).kdriveFolder;
  const sources = await listSources(
    backupExcluded(await readSettings()),
    shouldStop,
  );
  const state = await readState();
  const target = (p: string): string => remotePath(p, INTERNAL, drive, folder);
  // 1.2.2: copies were sent, but the folder is gone (renamed by hand?): never
  // start again from zero in a new folder; say it and stop.
  if (Object.keys(state.copied ?? {}).length > 0) {
    const here = await withRetry(() =>
      dav(a, 'PROPFIND', `${backupDir(drive, folder)}/`, {
        headers: {Depth: '0'},
        timeoutMs: 30_000,
      }),
    );
    if (here.status === 404) {
      throw new Error(
        `the folder ${folder} is not on kDrive. If you renamed it, type its new name in Settings → Export & backups (its backup section). Nothing was sent`,
      );
    }
  }
  let todo: SdSource[];
  // Another kDrive than last time, or a memory restored by Import backup:
  // compare with what is really there before trusting it.
  const check =
    verify ||
    state.verifyNext === true ||
    state.layout12 !== true || // once after the 1.2 layout: adopt what moved
    (state.last !== undefined && state.last.drive !== drive);
  if (check) {
    const remote = new Map<string, number>();
    await listRemote(
      a,
      backupDir(drive, folder),
      remote,
      shouldStop,
      `${backupDir(drive, folder)}/${BIN_DIR}`,
    );
    // 1.3.19: kDrive listed whole (a failed folder throws): what the memory
    // remembers but is on neither side any more is forgotten here too
    const here = new Set(sources.map(x => x.path));
    for (const src of ghostsOf(state.copied, here, p =>
      remote.has(target(p)),
    )) {
      delete state.copied[src];
    }
    todo = planSdCopy(
      sources,
      state.copied,
      p => remote.get(p),
      target,
      adoptable,
    ).filter(x => changedSince([x], {}, state.denied ?? {}).length > 0);
    Object.assign(state.copied, adopted(sources, todo, state.copied));
  } else {
    todo = changedSince(sources, state.copied, state.denied ?? {});
  }
  const bytesTotal = todo.reduce((n, s) => n + Math.max(0, s.size), 0);
  const plan = `${sources.length} file(s), ${
    todo.length
  } to send (${bytesTotal} bytes)${
    check ? ' after a full check' : ''
  } → ${backupDir(drive, folder)}`;
  log(TAG, plan);
  await journal(
    `  kDrive: ${plan} (${((Date.now() - t0) / 1000).toFixed(1)} s)${namesOf(
      todo,
    )}`,
  ).catch(() => undefined);
  if (dryRun) {
    // 1.2.2: "Check kDrive" only counts; sending is another tap.
    await saveState(state);
    return {
      at: Date.now(),
      drive,
      files: sources.length,
      copied: 0,
      failed: 0,
      bytes: 0,
      missing: todo.length,
    };
  }

  const made = new Set<string>();
  const mkdirs = async (dir: string): Promise<void> => {
    const root = backupDir(drive, folder);
    const parts = dir
      .slice(root.length)
      .split('/')
      .filter(x => x !== '');
    let cur = root;
    for (const p of ['', ...parts]) {
      cur = p === '' ? cur : `${cur}/${p}`;
      if (made.has(cur)) {
        continue;
      }
      const r = await withRetry(() => dav(a, 'MKCOL', `${cur}/`));
      if (!(r.ok || r.status === 405)) {
        throw new Error(`could not create ${cur} (${r.why})`);
      }
      made.add(cur);
    }
  };
  const fatal = (status: number): void => {
    if (status === 401 || status === 403 || status === 507) {
      throw new Fatal(statusHint(status));
    }
  };
  const put = async (file: string, to: string, size: number) => {
    const o = {
      headers: {'Content-Type': 'application/octet-stream'},
      file,
      timeoutMs: Math.max(120_000, size / 20), // ≥ 50 KB/s
    };
    // v0.14.1: the folder first. A PUT into a missing folder gets its 409
    // while the file is still being sent, and kDrive then closes the
    // connection: the plugin only saw "EOFException" (device logs,
    // 2026-11-17). Each folder is created once per run (405 = already there).
    await mkdirs(dirname(to));
    let r = await withRetry(() => dav(a, 'PUT', to, o));
    if (r.status === 409) {
      made.clear(); // a folder vanished meanwhile: create them again
      await mkdirs(dirname(to));
      r = await withRetry(() => dav(a, 'PUT', to, o));
    }
    return r;
  };

  const denied: SdCopied = {...(state.denied ?? {})};
  let nDenied = 0;
  let done = 0;
  let failed = 0;
  let inARow = 0;
  let bytesDone = 0;
  let error: string | undefined;
  let saved = Date.now();
  onProgress({done: 0, total: todo.length, bytesDone, bytesTotal});
  for (const s of todo) {
    if (shouldStop()) {
      break;
    }
    const to = target(s.path);
    let ok = false;
    let why = '';
    try {
      if (s.size >= BIG) {
        const part = `${to}.part`;
        const r = await put(s.path, part, s.size);
        fatal(r.status);
        if (r.ok) {
          const mv = await withRetry(() =>
            dav(a, 'MOVE', part, {
              headers: {Destination: davUrl(to), Overwrite: 'T'},
            }),
          );
          fatal(mv.status);
          ok = mv.ok;
          why = mv.why;
        } else {
          why = r.why;
        }
      } else {
        const r = await put(s.path, to, s.size);
        fatal(r.status);
        ok = r.ok;
        why = r.why;
      }
    } catch (e) {
      if (e instanceof Fatal) {
        error = e.message;
        break; // the password, the rights or the space: every file would fail
      }
      why = (e as Error).message;
    }
    done++;
    if (ok) {
      state.copied[s.path] = {size: s.size, mtime: s.mtime};
      delete denied[s.path];
      bytesDone += Math.max(0, s.size);
      inARow = 0;
    } else if (isDenied(why)) {
      denied[s.path] = {size: s.size, mtime: s.mtime};
      nDenied++;
      await journal(
        `  kDrive: skipped (the system refuses it) ${s.path}`,
      ).catch(() => undefined);
    } else {
      failed++;
      inARow++;
      error = error ?? `${s.path.slice(INTERNAL.length + 1)}: ${why}`;
      log(TAG, `send failed: ${s.path} (${why})`);
      if (failed <= 5) {
        await journal(
          `  kDrive FAILED: ${s.path.slice(INTERNAL.length + 1)} (${
            s.size
          } bytes): ${why}`,
        ).catch(() => undefined);
      }
      if (inARow >= 3) {
        break; // no network any more: stop rather than fail every file
      }
    }
    if (Date.now() - saved > 10_000) {
      state.denied = denied;
      await saveState(state); // a long first upload survives an interruption
      saved = Date.now();
    }
    onProgress({done, total: todo.length, bytesDone, bytesTotal});
  }
  const info: KDriveInfo = {
    at: Date.now(),
    drive,
    files: sources.length,
    copied: done - failed - nDenied,
    failed: failed + (todo.length - done),
    bytes: bytesDone,
    denied: nDenied,
  };
  state.denied = denied;
  state.last = info;
  if (check && done === todo.length) {
    state.verifyNext = false; // checked to the end
    state.layout12 = true;
  }
  await saveState(state);
  await journal(
    `  kDrive: ${
      info.copied
    } sent (${bytesDone} bytes), ${failed} failed, ${nDenied} refused by the system, in ${(
      (Date.now() - t0) /
      1000
    ).toFixed(1)} s${error ? ` · first error: ${error}` : ''}`,
  ).catch(() => undefined);
  return {...info, error};
};

// ---- 1.3.13: clean-up (what the tablet no longer has → a dated bin) -------

const exclusive = async <T>(fn: () => Promise<T>): Promise<T> => {
  if (running) {
    throw new Error('a kDrive job is already running');
  }
  running = true;
  try {
    return await fn();
  } catch (e) {
    throw e instanceof Fatal ? new Error(e.message) : e;
  } finally {
    running = false;
  }
};

// The account, the backup folder, and kDrive reachable (never created here).
const connect = async (): Promise<{a: KDriveAuth; root: string}> => {
  await readSettings();
  if (settingsBroken()) {
    throw new Error(
      'check the settings first (Settings, first page): they were restored or reset',
    );
  }
  const a = await getKDriveAuth();
  if (a === null || a.drive === undefined) {
    throw new Error('kDrive not connected: test the connection first');
  }
  if (
    !(await ensureInternetPermission(
      'SuperIndex tidies your kDrive backup (Infomaniak). Nothing is sent otherwise.',
    ))
  ) {
    throw new Error('Internet permission refused');
  }
  const root = backupDir(a.drive, (await readSettings()).kdriveFolder);
  const here = await withRetry(() =>
    dav(a, 'PROPFIND', `${root}/`, {headers: {Depth: '0'}, timeoutMs: 30_000}),
  );
  if (here.status === 404) {
    throw new Error(`the folder ${root} is not on kDrive`);
  }
  if (here.status !== 207) {
    throw new Error(
      here.status === 0
        ? `no connection to kDrive (${here.why})`
        : statusHint(here.status),
    );
  }
  return {a, root};
};

// quick (1.3.16, "Do all"): from the plugin's memory of what it sent, not
// a listing of every folder on kDrive.
export const checkKDriveClean = (
  shouldStop: () => boolean = () => false,
  quick = false,
): Promise<CleanCheck> =>
  exclusive(async () => {
    const {a, root} = await connect();
    const here = new Set(
      (await listSources(backupExcluded(await readSettings()), shouldStop)).map(
        s => s.path,
      ),
    );
    const state = await readState();
    const copied = state.copied ?? {};
    const stamp = binStamp(new Date());
    // remembered as sent, but on neither side any more: forgotten only once
    // the whole check went well
    const ghostList: string[] = [];
    let stale: Stale[] = [];
    let files = 0;
    if (quick) {
      // 1.3.18: the memory may remember files long gone from kDrive too:
      // each candidate is looked for there first. Too many: nothing is done
      // (listing kDrive takes minutes): a Check by hand tidies the memory.
      const mem = new Map<string, number>();
      for (const [src, c] of Object.entries(copied)) {
        mem.set(`${root}${src.slice(INTERNAL.length)}`, c.size);
      }
      const cand = planClean(mem, root, here, INTERNAL, stamp, copied);
      if (cand.length > QUICK_MAX) {
        throw new Error(
          `${cand.length} files to look for on kDrive: tap Check once in Settings → Export & backups → Clean up kDrive (it also tidies the plugin's memory)`,
        );
      }
      for (const x of cand) {
        if (shouldStop()) {
          throw new StoppedError('stopped');
        }
        const r = await withRetry(() =>
          dav(a, 'PROPFIND', x.dst, {headers: {Depth: '0'}, timeoutMs: 30_000}),
        );
        if (r.status === 404) {
          ghostList.push(x.src);
        } else if (r.status === 207) {
          stale.push(x);
        } // (no answer: left for next time)
      }
      files = Object.keys(copied).length - ghostList.length;
    } else {
      const remote = new Map<string, number>();
      await listRemote(a, root, remote, shouldStop, `${root}/${BIN_DIR}`);
      // only what this plugin sent there (another tablet's files in the
      // same folder are never touched)
      stale = planClean(remote, root, here, INTERNAL, stamp, copied);
      // the memory tidied: what is on neither the tablet nor kDrive
      for (const src of Object.keys(copied)) {
        if (
          !here.has(src) &&
          !remote.has(`${root}${src.slice(INTERNAL.length)}`)
        ) {
          ghostList.push(src);
        }
      }
      files = remote.size;
    }
    const ghosts = ghostList.length;
    if (ghosts > 0) {
      for (const src of ghostList) {
        delete copied[src];
      }
      await saveState(state);
    }
    await journal(
      `  kDrive clean-up check${quick ? ' (from memory)' : ''}: ${
        stale.length
      } of ${files} file(s) no longer on the tablet${
        ghosts > 0 ? `, ${ghosts} forgotten (gone from kDrive too)` : ''
      }${namesOf(stale.map(x => ({path: x.src})))}`,
    ).catch(() => undefined);
    return {
      root,
      stale,
      files,
      bytes: stale.reduce((n, x) => n + Math.max(0, x.size), 0),
    };
  });

// Moved on kDrive itself (nothing is sent): <backup>/_Deleted/<date>/…
export const kdriveCleanToBin = (
  plan: CleanCheck,
  onProgress: (done: number, total: number) => void,
  shouldStop: () => boolean = () => false,
): Promise<CleanResult> =>
  exclusive(async () => {
    const {a} = await connect();
    const state = await readState();
    let kept = 0;
    let saved = Date.now();
    const made = new Set<string>();
    const mkcol = async (dir: string): Promise<boolean> => {
      const chain: string[] = [];
      for (let d = dir; d.length > plan.root.length; d = dirname(d)) {
        chain.unshift(d);
      }
      for (const d of chain) {
        if (made.has(d)) {
          continue;
        }
        const r = await withRetry(() => dav(a, 'MKCOL', `${d}/`));
        if (!(r.ok || r.status === 405)) {
          return false;
        }
        made.add(d);
      }
      return true;
    };
    let moved = 0;
    let failed = 0;
    onProgress(0, plan.stale.length);
    for (const [i, x] of plan.stale.entries()) {
      if (shouldStop()) {
        break;
      }
      if (await stillBackedUp(x.src)) {
        kept++; // back on the tablet since the check: left alone
        onProgress(i + 1, plan.stale.length);
        continue;
      }
      let ok = await mkcol(dirname(x.bin));
      if (ok) {
        const r = await withRetry(() =>
          dav(a, 'MOVE', x.dst, {
            headers: {Destination: davUrl(x.bin), Overwrite: 'F'},
          }),
        );
        ok = r.ok;
        if (!ok && r.status === 404) {
          // a retry after a cut connection: the first MOVE may have worked
          const there = await withRetry(() =>
            dav(a, 'PROPFIND', x.bin, {headers: {Depth: '0'}}),
          );
          ok = there.status === 207;
          if (!ok && there.status === 404) {
            // not on kDrive at all (removed by hand): forgotten, no failure
            delete state.copied[x.src];
            onProgress(i + 1, plan.stale.length);
            continue;
          }
        }
      }
      if (ok) {
        moved++;
        delete state.copied[x.src];
        if (state.denied) {
          delete state.denied[x.src];
        }
      } else {
        failed++;
      }
      if (Date.now() - saved > 10_000) {
        await saveState(state); // a stop or a crash keeps what moved
        saved = Date.now();
      }
      onProgress(i + 1, plan.stale.length);
    }
    await saveState(state);
    await journal(
      `  kDrive clean-up: ${moved} file(s) moved to ${plan.root}/${BIN_DIR}, ${kept} back on the tablet (kept), ${failed} failed`,
    ).catch(() => undefined);
    return {moved, failed, kept};
  });

export const kdriveBinInfo = (): Promise<BinInfo | null> =>
  (async () => {
    const c = await connect().catch(() => null);
    if (c === null) {
      return null;
    }
    const bin = new Map<string, number>();
    await listRemote(c.a, `${c.root}/${BIN_DIR}`, bin, () => false);
    return {
      root: c.root,
      files: bin.size,
      bytes: [...bin.values()].reduce((n, z) => n + Math.max(0, z), 0),
    };
  })().catch(e => {
    throw e instanceof Fatal ? new Error(e.message) : e;
  });

// The bin deleted for good: one request (kDrive deletes the folder and
// everything in it).
export const emptyKDriveBin = (): Promise<{deleted: boolean}> =>
  exclusive(async () => {
    const {a, root} = await connect();
    const r = await withRetry(() =>
      dav(a, 'DELETE', `${root}/${BIN_DIR}/`, {timeoutMs: 120_000}),
    );
    const ok = r.ok || r.status === 404;
    await journal(
      `  kDrive bin ${ok ? 'emptied' : `NOT emptied (${r.why})`}`,
    ).catch(() => undefined);
    if (!ok) {
      throw new Error(`could not empty the bin (${r.why})`);
    }
    return {deleted: true};
  });

// Back up the plugin's private memory to MyStyle/Plugins/SuperIndex/backup,
// so the plugin can be removed and installed again without paying Mistral
// twice. What is saved: the transcript cache (every page Mistral read), the
// tablet's reading of every page, the export log (which files are current,
// so nothing is redone), the settings and what the SD card and kDrive
// copies hold. NEVER the API key nor the kDrive password.
// SuperIndex 1.0 also imports SuperExport's backup (same format), once.
import {
  listDirNative,
  pluginDir,
  readTextFileUtf8,
  readTextFileUtf8Ex,
  writeTextAtomic,
} from './fs';
import {resetDocMemory} from './docs';
import {reloadAudioTexts} from './searchSource';
import {overlayModule} from './overlayModule';
import {
  USER_DIR,
  readSettings,
  settingsBroken,
  updateSettings,
  type Settings,
} from './settings';
import {
  isLocalText,
  localTextDir,
  readLocalText,
  writeLocalText,
} from './localText';
import {
  readTranscriptCache,
  transcriptCacheDir,
  writeTranscriptCache,
  type NoteCache,
} from './mistralNative';
import {flushExportLog, mergeExportLog} from './exportLog';
import {log} from '../core/util/log';
import {isCopyState, mergeCopyState} from '../core/export/copyState';
import {SD_STATE, isSdRunning, resetSdState} from './sdCopy';
import {KDRIVE_STATE, isKDriveRunning, resetKDriveState} from './kdriveCopy';

// The memories of the SD card copy and of the kDrive upload.
const COPY_STATES = [SD_STATE, KDRIVE_STATE];

const TAG = '[SuperIndex.backup]';
export const BACKUP_DIR = `${USER_DIR}/backup`;
const MANIFEST = `${BACKUP_DIR}/backup.json`;
const TRANSCRIPTS = `${BACKUP_DIR}/transcripts`;
const LOCALTEXT = `${BACKUP_DIR}/localtext`;

export type BackupInfo = {
  at: number;
  notes: number;
  pages: number; // the notes' pages read by Mistral
  docs?: number; // 1.3.11: documents read (PDF, EPUB)
  recordings?: number; // 1.3.11: recordings transcribed
  changed?: boolean; // this backup wrote something
};

const mkdirs = async (d: string): Promise<void> => {
  const r = await overlayModule()
    ?.mkdirs?.(d)
    .catch(() => null);
  if (r?.success !== true) {
    const ex = await overlayModule()
      ?.fileExists?.(d)
      .catch(() => null);
    if (ex?.exists !== true) {
      throw new Error(`cannot create ${d}`);
    }
  }
};

const write = async (path: string, text: string): Promise<void> => {
  if (!(await writeTextAtomic(path, text))) {
    throw new Error(`could not write ${path}`);
  }
};

// v0.14.0: an unchanged file is not written again — its date stays, so the
// SD card and kDrive copies do not send it again after every export.
let wrote = 0; // files written by the backup running now
const writeIfChanged = async (
  path: string,
  text: string,
  count = true,
): Promise<void> => {
  if ((await readTextFileUtf8(path).catch(() => null)) !== text) {
    await write(path, text);
    if (count) {
      wrote++;
    }
  }
};

// 1.3.12: what each saved file was (size, date) when it was last compared
// with its copy, kept in backup.json: an unchanged file is not read again
// (every file was read twice at every export). p: its pages, or entries.
// x: looked at and left out (an empty transcript).
type Seen = Record<string, {z: number; m: number; p?: number; x?: 1}>;
let recounted = 0; // files compared again by the backup running now

// A private folder's files → their backup folder. null: could not be listed.
const syncDir = async (
  src: string,
  dst: string,
  tag: string,
  old: Seen,
  now: Seen,
  opts: {
    json?: boolean; // only *.json
    pagesOf?: (raw: string) => number | null; // null: not worth saving
    mirror?: boolean; // gone here: gone from the backup too
  } = {},
): Promise<{files: number; pages: number} | null> => {
  const list = await listDirNative(src);
  if (list === null) {
    return null;
  }
  await mkdirs(dst);
  const saved = new Map(
    ((await listDirNative(dst)) ?? []).map(e => [e.name, e]),
  );
  const here = new Set<string>();
  let files = 0;
  let pages = 0;
  for (const e of list) {
    if (
      e.isDir ||
      e.name.includes('.tmp') ||
      (opts.json === true && !e.name.endsWith('.json'))
    ) {
      continue;
    }
    here.add(e.name);
    const key = `${tag}/${e.name}`;
    const z = e.size ?? -1;
    const m = e.mtime ?? 0;
    const o = old[key];
    if (o !== undefined && o.z === z && o.m === m && o.x === 1) {
      now[key] = o;
      continue;
    }
    if (
      o !== undefined &&
      o.z === z &&
      o.m === m &&
      saved.get(e.name)?.size === z
    ) {
      now[key] = o; // as it was when last compared, and its copy is there
      files++;
      pages += o.p ?? 0;
      continue;
    }
    const raw = await readTextFileUtf8(`${src}/${e.name}`);
    if (!raw) {
      continue;
    }
    const p = opts.pagesOf?.(raw);
    if (p === null) {
      now[key] = {z, m, x: 1}; // not worth saving: not read again as it is
      continue;
    }
    await writeIfChanged(`${dst}/${e.name}`, raw);
    recounted++;
    now[key] = {z, m, ...(p !== undefined ? {p} : {})};
    files++;
    pages += p ?? 0;
  }
  // deleted here (or a document now private): gone from the backup too.
  // Never from an empty folder: a new install has nothing yet, and its
  // backup is all there is.
  if (opts.mirror === true && here.size > 0) {
    for (const name of saved.keys()) {
      if (!here.has(name)) {
        const r = await overlayModule()
          ?.deleteFile?.(`${dst}/${name}`)
          .catch(() => null);
        wrote += r?.success === true ? 1 : 0;
      }
    }
  }
  return {files, pages};
};

// One private file → the backup, compared only when it changed.
const syncFile = async (
  privList: Map<string, {size?: number; mtime?: number}>,
  bakList: Map<string, unknown>,
  priv: string,
  name: string,
  dst: string,
  old: Seen,
  now: Seen,
  opts: {entries?: (raw: string) => number; count?: boolean} = {},
): Promise<number> => {
  const e = privList.get(name);
  if (e === undefined) {
    return 0;
  }
  const z = e.size ?? -1;
  const m = e.mtime ?? 0;
  const o = old[name];
  if (
    o !== undefined &&
    o.z === z &&
    o.m === m &&
    bakList.has(dst.slice(dst.lastIndexOf('/') + 1))
  ) {
    now[name] = o;
    return o.p ?? 0;
  }
  const raw = await readTextFileUtf8(`${priv}/${name}`).catch(() => null);
  if (!raw) {
    return 0;
  }
  let p = 0;
  try {
    p = opts.entries?.(raw) ?? 0;
  } catch {
    return 0; // damaged: its good copy in the backup is left alone
  }
  await writeIfChanged(dst, raw, opts.count !== false);
  if (opts.count !== false) {
    recounted++;
  }
  now[name] = {z, m, p};
  return p;
};

// 1.3.11: the documents' and recordings' memory, folder by folder (what was
// read by Mistral OCR, the handwritten PDFs' pages, the recordings' text):
// without it, a reinstall would send every PDF and recording again.
const MEMORY_DIRS = ['doctext', 'docpages', 'audiotext', 'mdfull'];
const MEMORY_FILES = ['docs.json', 'audio.json'];

// Back after a reinstall: a file this install has wins; docs.json and
// audio.json are merged entry by entry (this install's entry wins).
const restoreMemory = async (dir: string, priv: string): Promise<number> => {
  let n = 0;
  for (const d of MEMORY_DIRS) {
    const mine = new Set(
      ((await listDirNative(`${priv}/${d}`)) ?? []).map(e => e.name),
    );
    for (const e of (await listDirNative(`${dir}/${d}`)) ?? []) {
      if (!e.isDir && !mine.has(e.name)) {
        try {
          const raw = await readTextFileUtf8(`${dir}/${d}/${e.name}`);
          if (raw !== null) {
            await mkdirs(`${priv}/${d}`);
            await write(`${priv}/${d}/${e.name}`, raw);
            n++;
          }
        } catch {
          // one file not back: the others still are
        }
      }
    }
  }
  for (const f of MEMORY_FILES) {
    try {
      const b = JSON.parse(
        (await readTextFileUtf8(`${dir}/${f}`)) ?? 'null',
      ) as Record<string, unknown> | null;
      if (b === null) {
        continue;
      }
      // this install's file: only absent counts as empty (a failed read
      // would replace it with the backup's older one)
      const rd = await readTextFileUtf8Ex(`${priv}/${f}`);
      if (rd.data === null && !rd.notFound) {
        continue;
      }
      const l = (JSON.parse(rd.data ?? '{}') ?? {}) as Record<string, unknown>;
      // a recording only prepared points to audio the reinstall removed:
      // only the transcribed ones come back
      const doneRecs = Object.fromEntries(
        Object.entries(
          (b.recs ?? {}) as Record<string, {state?: string}>,
        ).filter(([, r]) => r.state === 'done'),
      );
      const merged =
        f === 'docs.json'
          ? {...b, ...l}
          : {
              // 1.12.4: the links and the user's choices ("No note") too
              ...b,
              ...l,
              ignored: {
                ...((b.ignored as object) ?? {}),
                ...((l.ignored as object) ?? {}),
              },
              recs: {
                ...doneRecs,
                ...((l.recs as object) ?? {}),
              },
            };
      await write(`${priv}/${f}`, JSON.stringify(merged));
    } catch {
      // a damaged one: left as it is
    }
  }
  return n;
};

const isCache = (o: unknown): o is NoteCache =>
  o !== null &&
  typeof o === 'object' &&
  typeof (o as NoteCache).path === 'string' &&
  (o as NoteCache).pages !== null &&
  typeof (o as NoteCache).pages === 'object';

export const readBackupInfo = async (
  dir = BACKUP_DIR,
): Promise<BackupInfo | null> => {
  try {
    const raw = await readTextFileUtf8(`${dir}/backup.json`);
    const o = raw ? JSON.parse(raw) : null;
    return o !== null && typeof o.at === 'number'
      ? {
          at: o.at,
          notes: Number(o.notes) || 0,
          pages: Number(o.pages) || 0,
          ...(typeof o.docs === 'number' ? {docs: o.docs} : {}),
          ...(typeof o.recordings === 'number'
            ? {recordings: o.recordings}
            : {}),
        }
      : null;
  } catch {
    return null;
  }
};

// 1.3.12: a backup belongs to the install that made it. After a reinstall,
// the new install (nearly empty) must import it before it may write into
// it: its export list, documents and recordings would replace the backup's.
const readInstallId = async (priv: string): Promise<string | null> =>
  (
    await readTextFileUtf8(`${priv}/install-id.txt`).catch(() => null)
  )?.trim() || null;
const installId = async (priv: string): Promise<string> => {
  const cur = await readInstallId(priv);
  if (cur !== null) {
    return cur;
  }
  const id = `${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 10)}`;
  await write(`${priv}/install-id.txt`, id);
  return id;
};
type Manifest = {at?: number; owner?: string} | null;
const readManifest = async (): Promise<Manifest> => {
  try {
    return JSON.parse((await readTextFileUtf8(MANIFEST)) ?? 'null') as Manifest;
  } catch {
    return null;
  }
};
// 'none': no backup yet; 'mine': this install's; 'other': to import first.
const backupOwner = async (
  priv: string,
): Promise<'none' | 'mine' | 'other'> => {
  const man = await readManifest();
  if (man === null) {
    return 'none';
  }
  const id = await readInstallId(priv);
  if (typeof man.owner === 'string') {
    return man.owner === id ? 'mine' : 'other';
  }
  // a backup of before 1.3.12: this install's if it holds something older
  // than it (a reinstall only holds newer files)
  const at = typeof man.at === 'number' ? man.at : 0;
  const lists = [
    await listDirNative(priv),
    await listDirNative(`${priv}/transcripts`),
  ];
  return lists.some(l =>
    (l ?? []).some(
      e =>
        !e.isDir && e.name !== 'install-id.txt' && (e.mtime ?? Infinity) < at,
    ),
  )
    ? 'mine'
    : 'other';
};
const SEEN_FILE = 'backup-seen.json'; // private: what was compared, and when

// Writes the backup (replaces the previous one, file by file).
export const exportBackup = async (): Promise<BackupInfo> => {
  const priv = await pluginDir();
  const src = await transcriptCacheDir();
  if (priv === null || src === null) {
    throw new Error("the plugin's private folder is not available");
  }
  const prev = await readBackupInfo();
  if ((await backupOwner(priv)) === 'other') {
    throw new Error(
      'the backup in MyStyle is from another install (a reinstall?): import it first (Settings → Export & backups → Plugin cache backup → Import backup). Nothing was saved',
    );
  }
  const owner = await installId(priv);
  const adopted = (await readManifest())?.owner !== owner; // to be signed
  wrote = 0;
  recounted = 0;
  let old: Seen = {};
  try {
    old =
      (JSON.parse(
        (await readTextFileUtf8(`${priv}/${SEEN_FILE}`).catch(() => null)) ??
          'null',
      ) as Seen | null) ?? {};
  } catch {
    old = {};
  }
  const now: Seen = {};
  const tr = await syncDir(src, TRANSCRIPTS, 'transcripts', old, now, {
    json: true,
    pagesOf: raw => {
      try {
        const c: unknown = JSON.parse(raw);
        const n = isCache(c) ? Object.keys(c.pages).length : 0;
        return n > 0 ? n : null; // an empty or unreadable one is not saved
      } catch {
        return null;
      }
    },
  });
  const notes = tr?.files ?? 0;
  const pages = tr?.pages ?? 0;
  // SuperIndex 1.0: the tablet's reading of every page (slow to redo).
  const ldir = await localTextDir();
  if (ldir !== null) {
    await syncDir(ldir, LOCALTEXT, 'localtext', old, now, {json: true});
  }
  // Notes saved by an older backup but gone from the cache: kept on purpose
  // (they hold paid pages); the import merges them.
  await flushExportLog();
  const privList = new Map(
    ((await listDirNative(priv)) ?? []).map(e => [e.name, e]),
  );
  const bakList = new Map(
    ((await listDirNative(BACKUP_DIR)) ?? []).map(e => [e.name, e as unknown]),
  );
  await syncFile(
    privList,
    bakList,
    priv,
    'exported.json',
    `${BACKUP_DIR}/exported.json`,
    old,
    now,
  );
  // never the defaults over the user's saved settings; without the window's
  // place and the search history (they change all the time)
  const st = await readSettings();
  if (!settingsBroken()) {
    await writeIfChanged(
      `${BACKUP_DIR}/settings.json`,
      JSON.stringify({
        ...st,
        panel: undefined,
        searchSize: undefined,
        searchHistory: undefined,
        review: undefined,
      }),
    );
  }
  // v0.14.2: what the SD card and kDrive copies already hold (paths, sizes,
  // dates; never a password), so a reinstall does not send everything again.
  // They change at every copy: not counted as a change of the backup.
  await mkdirs(`${BACKUP_DIR}/copies`);
  const copiesList = new Map(
    ((await listDirNative(`${BACKUP_DIR}/copies`)) ?? []).map(e => [
      e.name,
      e as unknown,
    ]),
  );
  for (const f of COPY_STATES) {
    await syncFile(
      privList,
      copiesList,
      priv,
      f,
      `${BACKUP_DIR}/copies/${f}`,
      old,
      now,
      {count: false},
    );
  }
  for (const d of MEMORY_DIRS) {
    await syncDir(`${priv}/${d}`, `${BACKUP_DIR}/${d}`, d, old, now, {
      mirror: true,
    });
  }
  const docs = await syncFile(
    privList,
    bakList,
    priv,
    'docs.json',
    `${BACKUP_DIR}/docs.json`,
    old,
    now,
    {entries: raw => Object.keys(JSON.parse(raw) as object).length},
  );
  const recordings = await syncFile(
    privList,
    bakList,
    priv,
    'audio.json',
    `${BACKUP_DIR}/audio.json`,
    old,
    now,
    {
      entries: raw =>
        Object.values(
          ((JSON.parse(raw) as {recs?: object}).recs ?? {}) as Record<
            string,
            {state?: string}
          >,
        ).filter(r => r.state === 'done').length,
    },
  );
  // 1.3.11: the manifest (its date) is written only when something changed:
  // a backup with nothing new leaves no new file for the SD card and kDrive
  const info: BackupInfo = {at: Date.now(), notes, pages, docs, recordings};
  if (recounted > 0 || wrote > 0) {
    await writeTextAtomic(`${priv}/${SEEN_FILE}`, JSON.stringify(now)).catch(
      () => false,
    );
  }
  if (
    wrote === 0 &&
    !adopted &&
    prev !== null &&
    prev.notes === notes &&
    prev.pages === pages &&
    prev.docs === docs &&
    prev.recordings === recordings
  ) {
    return {...prev, changed: false};
  }
  await write(MANIFEST, JSON.stringify({...info, version: 2, owner}));
  log(TAG, `backup: ${notes} note(s), ${pages} page(s) → ${BACKUP_DIR}`);
  return {...info, changed: wrote > 0 || prev === null};
};

export type ImportResult = {
  notes: number;
  pages: number;
  logged: number;
  copies: number; // v0.14.2: files the SD card / kDrive copies know again
};

// The memories of the SD card copy and of the kDrive upload.

// Merges the backup in: pages this install already has are kept, the others
// come back; notes the export log does not know are added; the settings are
// restored (the API key is never in a backup: paste it again if needed).
export const importBackup = async (dir = BACKUP_DIR): Promise<ImportResult> => {
  if (isSdRunning() || isKDriveRunning()) {
    throw new Error('a copy is running: import when it is done');
  }
  if ((await readBackupInfo(dir)) === null) {
    throw new Error(
      `no backup in ${dir.replace(/^\/storage\/emulated\/0\//, '')}`,
    );
  }
  const list = (await listDirNative(`${dir}/transcripts`)) ?? [];
  let notes = 0;
  let pages = 0;
  for (const e of list) {
    if (e.isDir || !e.name.endsWith('.json')) {
      continue;
    }
    let c: unknown;
    try {
      c = JSON.parse(
        (await readTextFileUtf8(`${dir}/transcripts/${e.name}`)) ?? '',
      );
    } catch {
      continue;
    }
    if (!isCache(c)) {
      continue;
    }
    const cur = await readTranscriptCache(c.path);
    const added = Object.keys(c.pages).filter(k => cur.pages[k] === undefined);
    if (added.length === 0) {
      continue;
    }
    // what this install has wins (same key = the same page read the same way)
    const cut = {...c.cut, ...cur.cut}; // pages cut twice: still not sent
    const ok = await writeTranscriptCache({
      path: c.path,
      pages: {...c.pages, ...cur.pages},
      ...(Object.keys(cut).length > 0 ? {cut} : {}),
      // 1.13: a note waiting to be read again stays so
      ...(cur.redo !== undefined ? {redo: cur.redo} : {}),
    });
    if (!ok) {
      throw new Error('could not save the transcripts');
    }
    notes++;
    pages += added.length;
  }
  let logged = 0;
  // The tablet's reading of the pages (SuperIndex backups only).
  for (const e of (await listDirNative(`${dir}/localtext`)) ?? []) {
    if (e.isDir || !e.name.endsWith('.json')) {
      continue;
    }
    try {
      const o: unknown = JSON.parse(
        (await readTextFileUtf8(`${dir}/localtext/${e.name}`)) ?? '',
      );
      if (isLocalText(o)) {
        const cur = await readLocalText(o.path);
        const known = Object.keys(cur.pages).length > 0;
        await writeLocalText({
          path: o.path,
          private: known ? cur.private : o.private,
          pages: {...o.pages, ...cur.pages},
          sig: cur.sig ?? o.sig,
        });
      }
    } catch {
      // an unreadable one: read again by the next export
    }
  }
  const rawLog = await readTextFileUtf8(`${dir}/exported.json`);
  if (rawLog) {
    logged = await mergeExportLog(JSON.parse(rawLog));
  }
  const rawSettings = await readTextFileUtf8(`${dir}/settings.json`);
  if (rawSettings) {
    // 1.3.12: the backup's settings, but: a note or folder made private (or
    // left out of the backups) since stays so; the window's place, the
    // search history and a pending check of the settings stay this install's
    const b = JSON.parse(rawSettings) as Partial<Settings>;
    const cur = await readSettings();
    const both = (x?: string[], y?: string[]): string[] => [
      ...new Set([...(x ?? []), ...(y ?? [])]),
    ];
    const rest: Partial<Settings> = {...b};
    delete rest.panel;
    delete rest.searchSize;
    delete rest.searchHistory;
    delete rest.review;
    await updateSettings({
      ...rest,
      excluded: both(b.excluded, cur.excluded),
      sdExcluded: both(b.sdExcluded, cur.sdExcluded),
    });
  }
  log(
    TAG,
    `import: ${pages} page(s) of ${notes} note(s), ${logged} log entr(ies)`,
  );
  // The copies' memories: merged, then checked by their next run.
  let copies = 0;
  const priv = await pluginDir();
  for (const f of priv === null ? [] : COPY_STATES) {
    let b: unknown = null;
    try {
      b = JSON.parse((await readTextFileUtf8(`${dir}/copies/${f}`)) ?? 'null');
    } catch {
      continue; // an unreadable backup: the next copy checks anyway
    }
    if (!isCopyState(b)) {
      continue;
    }
    let l: unknown = null;
    try {
      l = JSON.parse(
        (await readTextFileUtf8(`${priv}/${f}`).catch(() => null)) ?? 'null',
      );
    } catch {
      l = null; // a damaged local memory: the backup's replaces it
    }
    const local = isCopyState(l) ? l : {};
    const m = mergeCopyState(b, local);
    await write(`${priv}/${f}`, JSON.stringify(m));
    // replaced on disk: the copies read it again (never their older memory)
    resetSdState();
    resetKDriveState();
    copies = Math.max(
      copies,
      Object.keys(m.copied ?? {}).length -
        Object.keys(local.copied ?? {}).length,
    );
  }
  log(TAG, `import: ${copies} copied file(s) remembered again`);
  // 1.3.11: the documents' and recordings' memory
  if (priv !== null) {
    const n = await restoreMemory(dir, priv).catch(() => 0);
    resetDocMemory();
    reloadAudioTexts();
    log(TAG, `import: ${n} document or recording file(s) back`);
    // 1.3.12: this install now holds what its backup held: the backup is
    // its own (it may write into it again)
    if (dir === BACKUP_DIR) {
      const man = await readManifest();
      if (man !== null) {
        await write(
          MANIFEST,
          JSON.stringify({...man, owner: await installId(priv)}),
        );
      }
    }
  }
  return {notes, pages, logged, copies};
};

// ---- A reinstall: the plugin's own backup, to import first ---------------

export type ImportOffer = {
  notes: number;
  pages: number;
  at: number;
  own: true; // SuperIndex's own backup (made by the install before)
};

export const needsImport = async (): Promise<ImportOffer | null> => {
  const priv = await pluginDir();
  if (priv !== null && (await backupOwner(priv)) === 'other') {
    const b = await readBackupInfo(BACKUP_DIR);
    if (b !== null) {
      return {notes: b.notes, pages: b.pages, at: b.at, own: true};
    }
  }
  return null;
};

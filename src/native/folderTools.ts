// Settings-screen tools on the export folder: write README_COPILOT.md, and
// "Clean-up export folder" (keep only the newest export of each note).
import {FileUtils} from 'sn-plugin-lib';
import {listDirNative, readTextFileUtf8, writeTextAtomic} from './fs';
import {overlayModule} from './overlayModule';
import {ensureDeletePermission} from './permissions';
import {OLD_USER_DIR, readSettings, type Settings} from './settings';
import {README_NAME, copilotReadme} from '../core/export/readme';
import {
  makeNameParser,
  planCleanup,
  type FoundFile,
} from '../core/export/cleanup';
import {isRunning} from './exportJob';
import {exportPaths} from '../core/export/layout';
import {readExportLog} from './exportLog';
import {log, logAlways, warn} from '../core/util/log';

const TAG = '[SuperIndex.folder]';
const MAX_DEPTH = 8;

export const writeReadme = async (): Promise<string | null> => {
  const s = await readSettings();
  const path = `${s.folder}/${README_NAME}`;
  const ok = await writeTextAtomic(path, copilotReadme(s));
  return ok ? path : null;
};

// v0.5.1: after every export, so the README always describes what the
// folder holds; written only when its text changed (it has no date).
export const writeReadmeIfChanged = async (s: Settings): Promise<boolean> => {
  const path = `${s.folder}/${README_NAME}`;
  const text = copilotReadme(s);
  if ((await readTextFileUtf8(path).catch(() => null)) === text) {
    return true;
  }
  return writeTextAtomic(path, text);
};

// SuperExport's file name template, from its backup; its default otherwise.
const oldTemplate = async (): Promise<string> => {
  try {
    const raw = await readTextFileUtf8(`${OLD_USER_DIR}/backup/settings.json`);
    const t = raw ? (JSON.parse(raw) as {template?: unknown}).template : null;
    return typeof t === 'string' && t.trim() !== '' ? t : '{note}_{datetime}';
  } catch {
    return '{note}_{datetime}';
  }
};

// A file the clean-up would delete: an older export, or an unfinished one
// (".tmp-write", left by an export cut short by a crash or a restart).
export type CleanupFile = {
  dir: string;
  name: string;
  size: number;
  unfinished?: boolean;
};
const TMP_RE = /\.tmp-write$/;

// The files the clean-up would delete (nothing is deleted here).
export const scanCleanup = async (): Promise<
  {remove: CleanupFile[]; scanned: number} | {error: string}
> => {
  const s = await readSettings();
  // SuperIndex names files after the note only. The dated names an older
  // SuperExport wrote follow the template it had (in its backup's settings).
  const parse = makeNameParser(await oldTemplate());
  const found: Array<FoundFile & {size: number}> = [];
  const unfinished: CleanupFile[] = [];
  // An export running now is writing its own .tmp-write: leave them all.
  const keepTmp = isRunning();
  let scanned = 0;
  const walk = async (dir: string, depth: number): Promise<boolean> => {
    const list = await listDirNative(dir);
    if (list === null) {
      return false;
    }
    for (const e of list) {
      if (e.name.startsWith('.')) {
        continue;
      }
      if (e.isDir) {
        // the change packages hold copies on purpose: never cleaned up
        if (
          depth < MAX_DEPTH &&
          `${dir}/${e.name}` !== exportPaths(s.folder).changes
        ) {
          await walk(`${dir}/${e.name}`, depth + 1);
        }
        continue;
      }
      scanned++;
      if (TMP_RE.test(e.name)) {
        if (!keepTmp) {
          unfinished.push({
            dir,
            name: e.name,
            size: e.size ?? 0,
            unfinished: true,
          });
        }
        continue;
      }
      const parsed = parse(e.name);
      if (parsed !== null) {
        found.push({dir, name: e.name, parsed, size: e.size ?? 0});
      }
    }
    return true;
  };
  if (!(await walk(s.folder, 0))) {
    return {error: `cannot read ${s.folder}`};
  }
  // The PDF parts the plugin knows are current are never deleted: an
  // unchanged part keeps its old date, so "newest wins" alone would take it.
  const current = new Set<string>();
  for (const r of Object.values(await readExportLog())) {
    for (const p of r.pdf?.parts ?? []) {
      current.add(`${r.pdf!.dir}/${p.file}`);
    }
    for (const p of r.png?.pages ?? []) {
      current.add(`${r.png!.dir}/${p.file}`);
    }
  }
  const older = (
    planCleanup(found) as Array<FoundFile & {size: number}>
  ).filter(f => !current.has(`${f.dir}/${f.name}`));
  const remove: CleanupFile[] = [
    ...unfinished,
    ...older.map(f => ({dir: f.dir, name: f.name, size: f.size})),
  ];
  log(
    TAG,
    `scan ${s.folder}: ${scanned} file(s), ${found.length} export(s), ${older.length} older copie(s), ${unfinished.length} unfinished`,
  );
  return {remove, scanned};
};

const exists = async (p: string): Promise<boolean | null> => {
  const r = await overlayModule()
    ?.fileExists?.(p)
    .catch(() => null);
  return r?.success === true ? r.exists === true : null;
};

// Delete the planned files: through the host first (it applies the plugin
// permissions), then the native module; each file is checked afterwards.
export const deleteFiles = async (
  files: readonly CleanupFile[],
): Promise<{deleted: number; failed: string[]} | {error: string}> => {
  if (!(await ensureDeletePermission())) {
    return {
      error:
        'Delete permission refused — allow it in the plugin settings, then try again.',
    };
  }
  let deleted = 0;
  const failed: string[] = [];
  for (const f of files) {
    const p = `${f.dir}/${f.name}`;
    try {
      await (FileUtils as any).deleteFile(p);
    } catch (e) {
      warn(TAG, `host delete ${p}: ${(e as Error).message}`);
    }
    if ((await exists(p)) === true) {
      await overlayModule()
        ?.deleteFile?.(p)
        .catch(() => undefined);
    }
    if ((await exists(p)) === false) {
      deleted++;
    } else {
      failed.push(f.name);
    }
  }
  logAlways(
    `${TAG} clean-up: ${deleted} deleted, ${failed.length} failed${
      failed.length > 0 ? ` (first: ${failed[0]})` : ''
    }`,
  );
  return {deleted, failed};
};

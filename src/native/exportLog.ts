// What was exported, for "Batch export": per note path, the note's
// signature at its last FULL export (exported.json in the plugin's private
// folder). Partial exports are not recorded: they do not bring a note up to
// date.
import {pluginDir, readStateJson, stateBackup, writeTextAtomic} from './fs';
import {overlayModule} from './overlayModule';
import {makeWriteQueue} from '../core/util/writeQueue';
import {sanitizeLog, type ExportLog} from '../core/export/batch';
import type {PdfManifest} from '../core/export/parts';
import type {PngManifest} from '../core/export/pngPlan';

const queue = makeWriteQueue();
let cache: ExportLog | null = null;

const logPath = async (): Promise<string | null> => {
  const dir = await pluginDir();
  return dir === null ? null : `${dir}/exported.json`;
};

export const readExportLog = async (): Promise<ExportLog> => {
  if (cache !== null) {
    return cache;
  }
  const p = await logPath();
  if (p === null) {
    return {};
  }
  // unreadable: throws (never cached, never saved over); damaged: a new one
  cache = sanitizeLog(
    (await readStateJson(p, stateBackup('exported.json'))) ?? {},
  );
  return cache;
};

// Signature of each note ('' when it cannot be read).
export const noteSignatures = async (
  paths: readonly string[],
): Promise<Record<string, string>> => {
  if (paths.length === 0) {
    return {};
  }
  try {
    const r = await overlayModule()?.noteStamps?.([...paths]);
    return r ?? {};
  } catch {
    return {};
  }
};

// pdf / png: what this export wrote or kept; undefined = not exported in
// that format this time (the previous files, still on disk, stay recorded).
export const recordExport = (
  path: string,
  sig: string,
  pdf?: PdfManifest,
  png?: PngManifest,
  texts?: string[],
): Promise<boolean> =>
  queue(async () => {
    const cur = await readExportLog();
    const keepPdf = pdf ?? cur[path]?.pdf;
    const keepPng = png ?? cur[path]?.png;
    const keepTexts =
      texts !== undefined && texts.length > 0 ? texts : cur[path]?.texts;
    cache = {
      ...cur,
      [path]: {
        sig,
        at: Date.now(),
        ...(keepPdf ? {pdf: keepPdf} : {}),
        ...(keepPng ? {png: keepPng} : {}),
        ...(keepTexts ? {texts: keepTexts} : {}),
      },
    };
    // 1.3.12: the whole log (0.8 MB) was written after every note; now at
    // most every 20 s, and at the end of the job (flushExportLog)
    dirty = true;
    return Date.now() - savedAt < 20_000 ? true : save();
  });

let dirty = false;
let savedAt = 0;
const save = async (): Promise<boolean> => {
  const p = await logPath();
  if (p === null || cache === null) {
    return false;
  }
  const ok = await writeTextAtomic(p, JSON.stringify(cache));
  if (ok) {
    dirty = false;
    savedAt = Date.now();
  }
  return ok;
};
// What recordExport still holds in memory, saved now.
export const flushExportLog = (): Promise<boolean> =>
  queue(async () => (dirty ? save() : true));

// 1.11.2: true: the tablet says it is not there; false: it is; null: no
// answer.
export const noteGone = async (path: string): Promise<boolean | null> => {
  const r = await overlayModule()
    ?.fileExists?.(path)
    .catch(() => null);
  return r?.success === true ? r.exists !== true : null;
};

// 1.11.2: the notes that are no longer on the tablet (moved, renamed,
// deleted) are forgotten, saved at once.
export const forgetExports = (paths: readonly string[]): Promise<boolean> =>
  queue(async () => {
    const cur = await readExportLog();
    const left = Object.fromEntries(
      Object.entries(cur).filter(([path]) => !paths.includes(path)),
    );
    if (Object.keys(left).length === Object.keys(cur).length) {
      return true;
    }
    cache = left;
    dirty = true;
    return save();
  });

// v0.9.0 backup import: adds the notes this log does not know yet (what is
// recorded here is newer, so it wins). The number of notes added.
export const mergeExportLog = (incoming: unknown): Promise<number> =>
  queue(async () => {
    const cur = await readExportLog();
    const add: Array<[string, ExportLog[string]]> = [];
    for (const [path, r] of Object.entries(sanitizeLog(incoming))) {
      // 1.11.2: never a note no longer on the tablet (its export is gone)
      if (cur[path] === undefined && (await noteGone(path)) !== true) {
        add.push([path, r]);
      }
    }
    if (add.length === 0) {
      return 0;
    }
    cache = {...cur, ...Object.fromEntries(add)};
    const p = await logPath();
    if (p === null || !(await writeTextAtomic(p, JSON.stringify(cache)))) {
      throw new Error('could not save the export log');
    }
    return add.length;
  });

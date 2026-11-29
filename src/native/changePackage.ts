// The change package (v0.15.0; 1.7: ONE package, completed by every export).
// EXPORT_CHANGES/ holds what changed in EXPORT_FULL since the user last took
// it to the PC and emptied it: the files (in EXPORT_FULL's tree), CHANGES.md,
// APPLY_CHANGES.bat, and its memory .pending.json. See core/export/changes.
// The plugin never deletes the package: the user does, over USB.
import {listDirNative, readStateJson, writeTextAtomic} from './fs';
import {overlayModule} from './overlayModule';
import type {Settings} from './settings';
import {journal} from './journal';
import {
  BAT_NAME,
  CHANGES_NAME,
  CHECK_BAT_NAME,
  PENDING_NAME,
  applyBat,
  pendingMd,
  type Pending,
} from '../core/export/changes';
import {INDEX_NAME} from '../core/export/exportIndex';
import {README_NAME} from '../core/export/readme';
import {dirname} from '../core/util/docPath';
import {log} from '../core/util/log';
import {makeWriteQueue} from '../core/util/writeQueue';
import {exportPaths} from '../core/export/layout';

const TAG = '[SuperIndex.changes]';

// What the export deleted or renamed, gathered while it runs.
let deleted: string[] = [];
let renamed: Array<{from: string; to: string}> = [];
let running = false; // an export runs: its package is written at its end
export const resetChanges = (): void => {
  deleted = [];
  renamed = [];
};
export const setPackageRun = (on: boolean): void => {
  running = on;
};
export const inPackageRun = (): boolean => running;
export const noteChanges = (
  superseded: readonly string[],
  ren: ReadonlyArray<{from: string; to: string}>,
): void => {
  deleted.push(...superseded);
  renamed.push(...ren);
};

// Files of the export folder written since t0 (not the package itself).
const newerFiles = async (
  dir: string,
  t0: number,
  skip: string,
  out: string[],
): Promise<void> => {
  for (const e of (await listDirNative(dir)) ?? []) {
    const p = `${dir}/${e.name}`;
    if (p === skip || e.name.startsWith('.')) {
      continue;
    }
    if (e.isDir) {
      await newerFiles(p, t0, skip, out);
    } else if ((e.mtime ?? 0) >= t0 - 1000 && !e.name.endsWith('.tmp-write')) {
      out.push(p);
    }
  }
};

const pendingPath = (s: Settings): string =>
  `${exportPaths(s.folder).changes}/${PENDING_NAME}`;

// The package's memory; none (the folder emptied by the user): a new one.
// Unreadable (a read that failed): throws, so it is never started again
// over the changes it holds.
export const readPending = async (s: Settings): Promise<Pending> => {
  const o = (await readStateJson(pendingPath(s)).catch(e => {
    if (/could not read/.test((e as Error).message)) {
      throw e;
    }
    return null; // damaged JSON: a new package (its files stay)
  })) as Pending | null;
  return o !== null && Array.isArray(o.runs) ? o : {runs: []};
};

// A path inside EXPORT_FULL, relative to it ("Notes/Pro/X/X_Mistral.md");
// null outside it, and for EXPORT_FULL's own index and README (the package
// has its own, for the PC).
const fullRel = (s: Settings, abs: string): string | null => {
  const full = exportPaths(s.folder).full;
  if (!abs.startsWith(`${full}/`)) {
    return null;
  }
  const rel = abs.slice(full.length + 1);
  // EXPORT_FULL's own guides and drift check: the package has its own
  return rel === INDEX_NAME || rel === README_NAME || rel === CHECK_BAT_NAME
    ? null
    : rel;
};

export type PackageResult = {
  dir: string;
  set: {written: string[]; deleted: string[]};
  failed: number;
};

const queue = makeWriteQueue();
const MERGE_MS = 30 * 60_000; // the same change again within: one section

// Adds one export's changes (full paths) to the package. Null: nothing
// changed in EXPORT_FULL.
export const addToPackage = (
  s: Settings,
  what: string,
  writtenAbs: readonly string[],
  deletedAbs: readonly string[],
): Promise<PackageResult | null> =>
  queue(async () => {
    const rels = (ps: readonly string[]): string[] => [
      ...new Set(
        ps.map(p => fullRel(s, p)).filter((x): x is string => x !== null),
      ),
    ];
    const written = rels(writtenAbs);
    const w = new Set(written);
    const gone = rels(deletedAbs).filter(p => !w.has(p));
    if (written.length === 0 && gone.length === 0) {
      return null;
    }
    const dir = exportPaths(s.folder).changes;
    const mod = overlayModule();
    let failed = 0;
    const made = new Set<string>();
    for (const rel of written) {
      const to = `${dir}/${rel}`;
      const d = dirname(to);
      if (!made.has(d)) {
        await mod?.mkdirs?.(d).catch(() => null);
        made.add(d);
      }
      const r = await mod
        ?.copyFile?.(`${exportPaths(s.folder).full}/${rel}`, to)
        .catch(() => null);
      if (r?.success !== true) {
        failed++;
        log(TAG, `copy failed: ${rel} (${r?.message})`);
      }
    }
    // a file deleted after it was put in the package: out of it too
    for (const rel of gone) {
      await mod?.deleteFile?.(`${dir}/${rel}`).catch(() => null);
    }
    const p = await readPending(s);
    const last = p.runs[p.runs.length - 1];
    if (
      last !== undefined &&
      last.what === what &&
      Date.now() - (last.until ?? last.when) < MERGE_MS
    ) {
      // the same kind of change again (a recording updated, a page
      // corrected): one section, not one per save
      const lw = new Set([...last.written, ...written]);
      gone.forEach(f => lw.delete(f));
      const ld = new Set([...last.deleted, ...gone]);
      written.forEach(f => ld.delete(f));
      last.written = [...lw].sort((a, b) => a.localeCompare(b));
      last.deleted = [...ld].sort((a, b) => a.localeCompare(b));
      last.until = Date.now(); // its start stays (the index's "since")
    } else {
      p.runs.push({when: Date.now(), what, written, deleted: gone});
    }
    failed += await writePackageFiles(s, p);
    await journal(
      `  Change package: ${written.length} file(s), ${
        gone.length
      } deleted → ${dir}${failed > 0 ? ` (${failed} failed)` : ''}`,
    ).catch(() => undefined);
    return {dir, set: {written, deleted: gone}, failed};
  });

// Its CHANGES.md and .bat, from its memory (and the memory itself).
// Returns how many could not be written.
const writePackageFiles = async (s: Settings, p: Pending): Promise<number> => {
  const dir = exportPaths(s.folder).changes;
  await overlayModule()
    ?.mkdirs?.(dir)
    .catch(() => null);
  let failed = 0;
  for (const [name, text] of [
    [PENDING_NAME, JSON.stringify(p)],
    [CHANGES_NAME, pendingMd(p, s.pcRoot)],
    [BAT_NAME, applyBat(p, s.pcRoot, s.pcFolder)],
  ] as const) {
    if (!(await writeTextAtomic(`${dir}/${name}`, text))) {
      failed++;
    }
  }
  return failed;
};

// 1.7.1: the PC settings changed: the waiting package's CHANGES.md and .bat
// say them at once (not at the next export).
export const refreshPackage = (s: Settings): Promise<void> =>
  queue(async () => {
    const p = await readPending(s);
    if (p.runs.length > 0) {
      await writePackageFiles(s, p);
    }
  });

// After an export: the files it wrote (newer than t0), deleted or renamed.
export const writeChangePackage = async (
  s: Settings,
  t0: number,
  what: string,
): Promise<PackageResult | null> => {
  let newer: string[] = [];
  const changes = exportPaths(s.folder).changes;
  // 1.3.12: the export's tree in one call to the tablet
  const w = await overlayModule()
    ?.walkTree?.(s.folder, [changes])
    .catch(() => null);
  if (
    w?.success === true &&
    typeof w.paths === 'string' &&
    Array.isArray(w.mtimes)
  ) {
    const mt = w.mtimes;
    newer = (w.paths === '' ? [] : w.paths.split('\n')).filter(
      (p, i) => (mt[i] ?? 0) >= t0 - 1000 && !p.endsWith('.tmp-write'),
    );
  } else {
    await newerFiles(s.folder, t0, changes, newer);
  }
  const written = [...newer, ...renamed.map(r => r.to)];
  const gone = [...deleted, ...renamed.map(r => r.from)];
  resetChanges();
  return addToPackage(s, what, written, gone);
};

// 1.7: a file of EXPORT_FULL deleted or moved outside an export (a
// transcript deleted in the reader, moved next to its note): the PC copy
// deletes it too.
export const packageDeleted = async (
  s: Settings,
  what: string,
  abs: readonly string[],
): Promise<void> => {
  if (s.changes) {
    await addToPackage(s, what, [], abs).catch(() => null);
  }
};

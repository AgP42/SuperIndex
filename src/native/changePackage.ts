// v0.15.0: write the change package of one export (see core/export/changes):
// <changes folder>/<yyyy-mm-dd_hhmm>/ with the files the export wrote, in the
// export folder's tree, and CHANGES.md. Nothing is written when the export
// changed nothing. The plugin never deletes packages: the user does, over USB.
import {listDirNative, writeTextAtomic} from './fs';
import {overlayModule} from './overlayModule';
import type {Settings} from './settings';
import {journal} from './journal';
import {
  changeSet,
  changesMd,
  packageName,
  type ChangeSet,
} from '../core/export/changes';
import {dirname} from '../core/util/docPath';
import {log} from '../core/util/log';

import {exportPaths} from '../core/export/layout';

const TAG = '[SuperIndex.changes]';

// What the export deleted or renamed, gathered while it runs.
let deleted: string[] = [];
let renamed: Array<{from: string; to: string}> = [];
export const resetChanges = (): void => {
  deleted = [];
  renamed = [];
};
export const noteChanges = (
  superseded: readonly string[],
  ren: ReadonlyArray<{from: string; to: string}>,
): void => {
  deleted.push(...superseded);
  renamed.push(...ren);
};

// Files of the export folder written since t0 (not the packages themselves,
// should the user put them inside it).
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

export type PackageResult = {dir: string; set: ChangeSet; failed: number};

export const writeChangePackage = async (
  s: Settings,
  t0: number,
  what: string,
): Promise<PackageResult | null> => {
  let newer: string[] = [];
  // 1.3.12: the export's tree in one call to the tablet (one per folder
  // before); folder by folder with an older native module
  const w = await overlayModule()
    ?.walkTree?.(s.folder, [exportPaths(s.folder).changes])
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
    await newerFiles(s.folder, t0, exportPaths(s.folder).changes, newer);
  }
  const set = changeSet(s.folder, newer, deleted, renamed);
  resetChanges();
  // Only the index rewritten: nothing changed for the PC.
  if (
    set.deleted.length === 0 &&
    set.written.every(p => !p.includes('/') && /^EXPORT_INDEX\.md$/i.test(p))
  ) {
    return null;
  }
  const mod = overlayModule();
  const when = new Date(t0);
  let dir = `${exportPaths(s.folder).changes}/${packageName(when)}`;
  // Two exports in the same minute: keep both packages whole.
  for (
    let i = 2;
    (await mod?.fileExists?.(dir).catch(() => null))?.exists;
    i++
  ) {
    dir = `${exportPaths(s.folder).changes}/${packageName(when)}_${i}`;
  }
  const made = new Set<string>();
  let failed = 0;
  for (const rel of set.written) {
    const to = `${dir}/${rel}`;
    const d = dirname(to);
    if (!made.has(d)) {
      await mod?.mkdirs?.(d).catch(() => null);
      made.add(d);
    }
    const r = await mod?.copyFile?.(`${s.folder}/${rel}`, to).catch(() => null);
    if (r?.success !== true) {
      failed++;
      log(TAG, `copy failed: ${rel} (${r?.message})`);
    }
  }
  const ok = await writeTextAtomic(
    `${dir}/CHANGES.md`,
    changesMd({
      when,
      folder: s.folder.replace(/^\/storage\/emulated\/0\//, ''),
      what,
      set,
    }),
  );
  if (!ok) {
    failed++;
  }
  await journal(
    `  Change package: ${set.written.length} file(s), ${
      set.deleted.length
    } deleted → ${dir}${failed > 0 ? ` (${failed} failed)` : ''}`,
  ).catch(() => undefined);
  return {dir, set, failed};
};

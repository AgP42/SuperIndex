// 1.11.2: a note moved, renamed or deleted on the tablet leaves its export
// behind (its .md, its page images, its PDF) and its entry in the export
// memory: the index kept listing it and Rebuild wrote its .md again. "Do
// all" now removes them, and the change package deletes them on the PC.
// Only on positive evidence: the tablet says the note does not exist.
import {overlayModule} from './overlayModule';
import {addToPackage} from './changePackage';
import {forgetExports, noteGone, readExportLog} from './exportLog';
import {fullPath} from './mdRules';
import {NOTE_ROOTS, type Settings} from './settings';
import {dirname} from '../core/util/docPath';
import {journal} from './journal';
import {log} from '../core/util/log';

const TAG = '[SuperIndex.gone]';

export {noteGone};

// More gone than this at once is not believed (a storage not ready).
const MAX_SHARE = 0.25;
const FEW = 5;

export type GoneNotes = {names: string[]; files: string[]};

export const forgetGoneNotes = async (s: Settings): Promise<GoneNotes> => {
  const exportLog = await readExportLog();
  const paths = Object.keys(exportLog);
  const inRoots = (p: string): boolean =>
    NOTE_ROOTS.some(r => p.startsWith(`${r}/`));
  // a root the tablet cannot see: nothing under it is judged
  const rootsSeen: string[] = [];
  for (const r of NOTE_ROOTS) {
    if ((await noteGone(r)) === false) {
      rootsSeen.push(r);
    }
  }
  const gone: string[] = [];
  for (const p of paths) {
    if (
      inRoots(p) &&
      rootsSeen.some(r => p.startsWith(`${r}/`)) &&
      (await noteGone(p)) === true
    ) {
      gone.push(p);
    }
  }
  if (gone.length === 0) {
    return {names: [], files: []};
  }
  if (gone.length > FEW && gone.length > paths.length * MAX_SHARE) {
    await journal(
      `  ⚠ ${gone.length} of ${paths.length} exported notes not found on the tablet: not believed, their exports are kept`,
    ).catch(() => undefined);
    return {names: [], files: []};
  }
  const {done, files} = await removeNoteExports(
    s,
    gone,
    'Notes no longer on the tablet',
  );
  if (done.length === 0) {
    return {names: [], files: []};
  }
  const names = done.map(p =>
    p.slice(p.lastIndexOf('/') + 1).replace(/\.note$/i, ''),
  );
  log(TAG, `${done.length} gone: ${done.join(', ')}`);
  for (const p of done) {
    await journal(
      `  Note no longer on the tablet: ${p} → its export removed`,
    ).catch(() => undefined);
  }
  return {names, files};
};

// 1.13.2: a note's export (its .md, page images, PDF, in the export folder
// only), and its full copy in the plugin; the PC deletes them too (change
// package), then the export memory forgets the note. Returns the notes
// whose export is all gone, and the files.
export const removeNoteExports = async (
  s: Settings,
  paths: readonly string[],
  why: string,
): Promise<{done: string[]; files: string[]}> => {
  const exportLog = await readExportLog();
  const gone = paths.filter(p => exportLog[p] !== undefined);
  const mod = overlayModule();
  // true: deleted, or already not there (the native delete says so)
  const del = async (f: string): Promise<boolean> =>
    (await mod?.deleteFile?.(f).catch(() => null))?.success === true;
  const done: string[] = []; // the notes whose export is all gone
  const files: string[] = [];
  const dirs = new Set<string>();
  for (const p of gone) {
    const r = exportLog[p];
    // only files of the export folder (never anything else)
    const own = [
      ...new Set([
        ...(r.texts ?? []),
        ...(r.png?.pages ?? []).map(x => `${r.png!.dir}/${x.file}`),
        ...(r.pdf?.parts ?? []).map(x => `${r.pdf!.dir}/${x.file}`),
      ]),
    ].filter(f => f.startsWith(`${s.folder}/`));
    let ok = true;
    for (const f of own) {
      if (!(await del(f))) {
        ok = false;
        continue;
      }
      dirs.add(dirname(f));
      if (f.endsWith('.md')) {
        const fp = await fullPath(f);
        if (fp !== null) {
          await del(fp);
        }
      }
    }
    if (ok) {
      done.push(p);
      files.push(...own);
    } else {
      await journal(
        `  ⚠ ${why}: ${p} — some of its export could not be deleted`,
      ).catch(() => undefined);
    }
  }
  // the folders left empty (pages/, then the note's folder), never others
  for (const d of [...dirs].sort((a, b) => b.length - a.length)) {
    await mod?.deleteEmptyDir?.(d).catch(() => null);
    const up = dirname(d);
    if (d.endsWith('/pages') && up.startsWith(`${s.folder}/`)) {
      await mod?.deleteEmptyDir?.(up).catch(() => null);
    }
  }
  if (done.length === 0) {
    return {done, files};
  }
  // the PC deletes them too: in the package BEFORE they are forgotten (a
  // package not written: tried again next time, the deletes are no-ops)
  if (s.changes && files.length > 0) {
    await addToPackage(s, why, [], files);
  }
  await forgetExports(done);
  return {done, files};
};

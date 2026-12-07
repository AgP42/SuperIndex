// The notes of a folder (and its sub-folders) with their
// page count and whether they changed since their last full export.
import {PluginFileAPI, PluginNoteAPI} from 'sn-plugin-lib';
import {listDirNative} from './fs';
import {resultNumber} from './hostApi';
import {currentFilePath} from './docText';
import {noteSignatures, readExportLog} from './exportLog';
import {noteStatus, type NoteStatus} from '../core/export/batch';
import {isNoteName} from '../core/util/docPath';
import {log} from '../core/util/log';
import {readSettings} from './settings';
import {readRedoFlags} from './redoFlags';

const TAG = '[SuperIndex.batch]';
const MAX_DEPTH = 8;

export type ScannedNote = {
  path: string;
  rel: string;
  total: number;
  status: NoteStatus;
  sig: string; // its signature now
};

// 1.3.12: a note's signature, kept while its file keeps its size and date
// (every scan opened every note to read it again).
const stamps = new Map<string, {z: number; m: number; sig: string}>();

// The open note may hold unsaved strokes: saved so its signature is current.
const saveOpenNote = async (): Promise<void> => {
  const cur = await currentFilePath().catch(() => null);
  if (cur !== null && isNoteName(cur)) {
    await (PluginNoteAPI as any).saveCurrentNote?.().catch(() => undefined);
  }
};

export const scanNotes = async (
  root: string,
  save = true,
): Promise<ScannedNote[] | {error: string}> => {
  if (save) {
    await saveOpenNote();
  }
  const found: Array<{path: string; mtime: number; size: number}> = [];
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
        if (depth < MAX_DEPTH) {
          await walk(`${dir}/${e.name}`, depth + 1);
        }
      } else if (isNoteName(e.name)) {
        found.push({
          path: `${dir}/${e.name}`,
          mtime: e.mtime ?? 0,
          size: e.size ?? -1,
        });
      }
    }
    return true;
  };
  if (!(await walk(root, 0))) {
    return {error: `cannot read ${root}`};
  }
  const same = (f: {path: string; mtime: number; size: number}): boolean => {
    const k = stamps.get(f.path);
    return k !== undefined && k.z === f.size && k.m === f.mtime && k.sig !== '';
  };
  const [fresh, logged] = await Promise.all([
    noteSignatures(found.filter(f => !same(f)).map(f => f.path)),
    readExportLog(),
  ]);
  const sigs: Record<string, string> = {};
  for (const f of found) {
    const sig = same(f) ? stamps.get(f.path)!.sig : fresh[f.path] ?? '';
    sigs[f.path] = sig;
    if (sig !== '') {
      stamps.set(f.path, {z: f.size, m: f.mtime, sig});
    }
  }
  // 1.13: a note to read again by Mistral (Manage transcripts) is modified
  const forced = (await readSettings().catch(() => null))?.mistralMd
    ? await readRedoFlags().catch(() => new Set<string>())
    : new Set<string>();
  const out: ScannedNote[] = [];
  for (const f of found) {
    const rec = logged[f.path];
    const st = noteStatus(rec, sigs[f.path] ?? '', f.mtime);
    const status = st === 'same' && forced.has(f.path) ? 'changed' : st;
    // 1.3.10: the page count (one call to the tablet per note) only for the
    // notes to export: asking it of every note made the Export tab slow
    const total =
      status === 'same'
        ? 0
        : resultNumber(
            await (PluginFileAPI as any)
              .getNoteTotalPageNum(f.path)
              .catch(() => null),
          ) ?? 0;
    out.push({
      path: f.path,
      rel: f.path.slice(root.length + 1),
      total: Math.max(total, 1),
      status,
      sig: sigs[f.path] ?? '',
    });
  }
  out.sort((a, b) => a.rel.localeCompare(b.rel));
  log(
    TAG,
    `scan ${root}: ${out.length} note(s), ${
      out.filter(n => n.status !== 'same').length
    } new or changed`,
  );
  return out;
};

// Every root (Note, Document): rel paths start with the root's name
// ("Note/Pro/a.note") so the tree shows both. A root that cannot be read
// (no Document folder) is skipped.
export const scanRoots = async (
  roots: readonly string[],
): Promise<ScannedNote[] | {error: string}> => {
  const out: ScannedNote[] = [];
  let read = 0;
  await saveOpenNote(); // once, not once per root
  for (const root of roots) {
    const r = await scanNotes(root, false);
    if ('error' in r) {
      continue;
    }
    read++;
    const name = root.slice(root.lastIndexOf('/') + 1);
    out.push(...r.map(n => ({...n, rel: `${name}/${n.rel}`})));
  }
  return read === 0 ? {error: `cannot read ${roots.join(', ')}`} : out;
};

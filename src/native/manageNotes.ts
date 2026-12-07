// SuperIndex 1.13: Settings → Manage transcripts → Notes. Each note Mistral
// read: pages read, corrected by hand, when, about what it cost; and
// "Transcribe again": the next Do all sends its pages to Mistral once more
// (paid). The pages to send are saved in the note's cache file, with its
// readings (see core/mistral/redo.ts): a Stop never makes a page paid twice.
import {listDirNative, readTextFileUtf8, stateBackup} from './fs';
import {overlayModule} from './overlayModule';
import {localTextFile} from './localText';
import {removeNoteExports} from './goneNotes';
import {forgetSearchNote} from './searchSource';
import {readSettings, updateSettings} from './settings';
import {
  readTranscriptCache,
  transcriptCacheDir,
  transcriptCacheFile,
  writeTranscriptCache,
} from './mistralNative';
import {noteGone, readExportLog} from './exportLog';
import {isRunning} from './exportJob';
import {clearRedoFlag, setRedoFlag} from './redoFlags';
import {journal} from './journal';
import type {Settings} from './settings';
import {isExcluded, toggleExclusion} from '../core/export/exclude';
import {noteName} from '../core/export/naming';
import {MODELS, modelSpec} from '../core/mistral/transcribe';
import {summarizeCache, type CacheSummary} from '../core/export/cacheSummary';

export type NoteRow = CacheSummary & {
  path: string;
  name: string;
  folder: string;
  state: 'tablet' | 'gone' | 'unknown' | 'private';
};

// € per page of a model id (the prices measured on the bench)
const priceOf = (id: string): number | undefined => {
  const m = Object.values(MODELS).find(x => x.id === id);
  return m?.eurPer1000 !== undefined ? m.eurPer1000 / 1000 : undefined;
};

const folderOf = (path: string): string =>
  path.slice(0, path.lastIndexOf('/')).replace(/^\/storage\/emulated\/0\//, '');

export const listNoteTranscripts = async (s0: Settings): Promise<NoteRow[]> => {
  // the settings as they are now (an action may just have changed them)
  const s = await readSettings().catch(() => s0);
  const dir = await transcriptCacheDir();
  if (dir === null) {
    return [];
  }
  const log = await readExportLog().catch(() => ({}));
  const rows: NoteRow[] = [];
  for (const e of (await listDirNative(dir)) ?? []) {
    if (e.isDir || !e.name.endsWith('.json')) {
      continue;
    }
    let c: {path?: unknown; pages?: unknown; redo?: {ids?: string[]}};
    try {
      c = JSON.parse((await readTextFileUtf8(`${dir}/${e.name}`)) ?? '');
    } catch {
      continue;
    }
    if (
      typeof c?.path !== 'string' ||
      c.pages === null ||
      typeof c.pages !== 'object'
    ) {
      continue;
    }
    const path = c.path;
    const priv = isExcluded(path, s.excluded);
    const gone = priv ? null : await noteGone(path);
    rows.push({
      ...summarizeCache(c as Parameters<typeof summarizeCache>[0], priceOf),
      path,
      name: noteName(path),
      folder: folderOf(path),
      state: priv
        ? 'private'
        : gone === true
        ? 'gone'
        : gone === false || path in log
        ? 'tablet'
        : 'unknown',
    });
  }
  return rows.sort(
    (a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name),
  );
};

// About what reading the note again costs with the model chosen now.
export const redoEstimate = (
  s: Settings,
  row: NoteRow,
  corrected: boolean,
  all?: number, // every page, whatever was read
): {pages: number; model: string; eur: number | null} => {
  const spec = modelSpec(s.mistralModel, s.mistralCustom);
  const pages = all ?? row.textPages - (corrected ? 0 : row.corrected);
  return {
    pages,
    model: spec.label,
    eur:
      spec.eurPer1000 !== undefined ? (pages * spec.eurPer1000) / 1000 : null,
  };
};

export type RedoAnswer =
  | 'ok'
  | 'running'
  | 'private'
  | 'gone'
  | 'no mistral'
  | 'nothing read'
  | 'already';

export const requestRedo = async (
  s: Settings,
  path: string,
  corrected: boolean,
): Promise<RedoAnswer> => {
  if (isRunning()) {
    return 'running'; // its readings are being written by the export
  }
  if (isExcluded(path, s.excluded)) {
    return 'private';
  }
  if (!s.mistralMd) {
    return 'no mistral';
  }
  if ((await noteGone(path)) !== false) {
    return 'gone';
  }
  const c = await readTranscriptCache(path);
  if (Object.keys(c.pages).length === 0) {
    return 'nothing read';
  }
  if (c.redo !== undefined) {
    return 'already'; // its pages read again so far stay read
  }
  // the readings' file first (the truth), then the mark for Do all
  const ok = await writeTranscriptCache({
    ...c,
    redo: {at: Date.now(), ...(corrected ? {corrected: true} : {})},
  });
  if (!ok) {
    throw new Error('could not save it in the plugin');
  }
  await setRedoFlag(path);
  await journal(
    `=== Notes · ${noteName(path)}: read again by Mistral with the next Do all${
      corrected ? ' (corrections too)' : ''
    }`,
    true,
  ).catch(() => undefined);
  return 'ok';
};

// The pages not read again yet stay as they are.
export const cancelRedo = async (path: string): Promise<'ok' | 'running'> => {
  if (isRunning()) {
    return 'running';
  }
  const c = await readTranscriptCache(path);
  if (c.redo !== undefined) {
    const rest = {...c};
    delete rest.redo;
    if (!(await writeTranscriptCache(rest))) {
      throw new Error('could not save it in the plugin');
    }
  }
  await clearRedoFlag(path);
  await journal(
    `=== Notes · ${noteName(path)}: reading again cancelled`,
    true,
  ).catch(() => undefined);
  return 'ok';
};

// ---- 1.13.2: delete, delete and exclude, include again ------------------

const delFile = async (f: string | null): Promise<void> => {
  if (f !== null) {
    await overlayModule()
      ?.deleteFile?.(f)
      .catch(() => null);
  }
};

// Its readings' file, here and in the plugin's own backup (an Import would
// bring them back otherwise).
const dropReadings = async (path: string): Promise<void> => {
  const f = await transcriptCacheFile(path);
  await delFile(f);
  if (f !== null) {
    await delFile(
      stateBackup(`transcripts/${f.slice(f.lastIndexOf('/') + 1)}`),
    );
  }
};

const dropLocalText = async (path: string): Promise<void> => {
  const f = await localTextFile(path);
  await delFile(f);
  if (f !== null) {
    await delFile(stateBackup(`localtext/${f.slice(f.lastIndexOf('/') + 1)}`));
  }
};

// Everything deleted (its export, on the PC too, and Mistral's readings,
// corrections included): the next Do all reads the whole note again (paid).
export const deleteNoteTranscript = async (
  s: Settings,
  path: string,
): Promise<'ok' | 'running' | 'private'> => {
  if (isRunning()) {
    return 'running';
  }
  if (isExcluded(path, s.excluded)) {
    return 'private';
  }
  // the readings first (right after the check: an export started now
  // finds them already empty), then the export
  // an empty reading, marked: never filled from another note's readings
  // and every page to read (the note counts as modified even if its
  // export could not all be deleted)
  const ok = await writeTranscriptCache({
    path,
    pages: {},
    fresh: true,
    redo: {at: Date.now(), corrected: true},
  });
  if (!ok) {
    throw new Error('could not save it in the plugin');
  }
  const f = await transcriptCacheFile(path);
  if (f !== null) {
    await delFile(
      stateBackup(`transcripts/${f.slice(f.lastIndexOf('/') + 1)}`),
    );
  }
  await setRedoFlag(path);
  await removeNoteExports(s, [path], 'Transcript deleted');
  await journal(
    `=== Notes · ${noteName(
      path,
    )}: transcript deleted, read again by the next Do all`,
    true,
  ).catch(() => undefined);
  return 'ok';
};

// Unticked in "Which notes" (never read, sent or exported again), its
// export deleted (on the PC too), its readings and the tablet's reading
// deleted. Only its name stays in Search.
export const deleteAndExclude = async (
  s: Settings,
  path: string,
): Promise<'ok' | 'running'> => {
  if (isRunning()) {
    return 'running';
  }
  // private first: nothing reads it from now on (the settings as they are
  // now; not saved: nothing is deleted)
  const cur = await readSettings();
  if (!isExcluded(path, cur.excluded)) {
    const saved = await updateSettings({
      excluded: toggleExclusion(path, cur.excluded),
    });
    if (!saved) {
      throw new Error('the settings could not be saved: nothing deleted');
    }
  }
  await removeNoteExports(s, [path], 'Note made private');
  await dropReadings(path);
  await dropLocalText(path);
  await clearRedoFlag(path);
  forgetSearchNote(path);
  await journal(
    `=== Notes · ${noteName(path)}: made private, its transcript deleted`,
    true,
  ).catch(() => undefined);
  return 'ok';
};

// Ticked again; a note under a private folder: its folder is to change.
export const includeAgain = async (path: string): Promise<'ok' | 'folder'> => {
  const cur = await readSettings();
  if (!cur.excluded.includes(path)) {
    return isExcluded(path, cur.excluded) ? 'folder' : 'ok';
  }
  if (
    !(await updateSettings({excluded: toggleExclusion(path, cur.excluded)}))
  ) {
    throw new Error('the settings could not be saved');
  }
  return 'ok';
};

// A note no longer on the tablet: what is left of its readings.
export const deleteGoneReadings = async (
  path: string,
): Promise<'ok' | 'running' | 'on tablet'> => {
  if (isRunning()) {
    return 'running';
  }
  if ((await noteGone(path)) !== true) {
    return 'on tablet';
  }
  await dropReadings(path);
  await dropLocalText(path);
  await clearRedoFlag(path);
  forgetSearchNote(path);
  await journal(
    `=== Notes · ${noteName(
      path,
    )} (no longer on the tablet): its readings deleted`,
    true,
  ).catch(() => undefined);
  return 'ok';
};

// Pure: where things go in the export folder (SuperIndex 1.2).
//
//   <root>/                      the export folder (Settings, EXPORT/SuperIndex)
//     EXPORT_INDEX.md, README_COPILOT.md
//     EXPORT_FULL/Notes/…        the tree of Note/ (Note/Pro/X.note → Notes/Pro/X/)
//       Audio/                   copies of the recordings' transcripts
//     EXPORT_FULL/Documents/…    the tree of Document/
//     EXPORT_CHANGES/<date>/     one change package per export
import {stripDocExt} from '../util/docPath';

export const FULL = 'EXPORT_FULL';
export const CHANGES = 'EXPORT_CHANGES';
// The recordings' transcripts, on the tablet: sources, like the notes.
export const AUDIO_NOTE_DIR = '/storage/emulated/0/Note/Audio';

export type ExportPaths = {
  root: string;
  full: string;
  notes: string;
  docs: string;
  changes: string;
};

export const exportPaths = (root: string): ExportPaths => ({
  root,
  full: `${root}/${FULL}`,
  notes: `${root}/${FULL}/Notes`,
  docs: `${root}/${FULL}/Documents`,
  changes: `${root}/${CHANGES}`,
});

// "Note" → "Notes", "Document" → "Documents"; any other top folder as it is.
const TOP: Record<string, string> = {Note: 'Notes', Document: 'Documents'};

// The export folder of a file's parent, from its path on the tablet (any
// storage): '/storage/emulated/0/Note/Pro/X.note' → '<root>/EXPORT_FULL/Notes/Pro'.
export const exportDirOf = (root: string, srcPath: string): string => {
  const m = /^\/storage\/(?:emulated\/\d+|[^/]+)\/(.*)$/.exec(srcPath);
  const rel = m === null ? srcPath.replace(/^\/+/, '') : m[1];
  const parts = rel.split('/').filter(Boolean);
  const top = parts[0] ?? '';
  const sub = parts.slice(1, -1);
  return [`${root}/${FULL}`, TOP[top] ?? top, ...sub].filter(Boolean).join('/');
};

// ---- The move from SuperExport's layout (SuperIndex 1.2) ----------------------

const nameOf = (notePath: string): string =>
  stripDocExt(notePath.slice(notePath.lastIndexOf('/') + 1));

// Where a note's folder was: <old root>/<its folders minus the top>/<Note>.
export const oldNoteDir = (oldRoot: string, notePath: string): string => {
  const m = /^\/storage\/(?:emulated\/\d+|[^/]+)\/(.*)$/.exec(notePath);
  const rel = m === null ? notePath.replace(/^\/+/, '') : m[1];
  const sub = rel.split('/').filter(Boolean).slice(1, -1);
  return [oldRoot, ...sub, nameOf(notePath)].join('/');
};

// Where it goes: <root>/EXPORT_FULL/Notes|Documents/<its folders>/<Note>.
export const newNoteDir = (root: string, notePath: string): string =>
  `${exportDirOf(root, notePath)}/${nameOf(notePath)}`;

// A path under `from` moved under `to`; any other path as it is.
export const moveUnder = (p: string, from: string, to: string): string =>
  p === from
    ? to
    : p.startsWith(`${from}/`)
    ? `${to}${p.slice(from.length)}`
    : p;

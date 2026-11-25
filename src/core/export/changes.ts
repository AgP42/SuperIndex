// v0.15.0: the change package of one export. Every export (a note, a batch,
// "new & modified") also writes, in a folder of its own named after the
// date and time, only the files it wrote, with the export folder's tree,
// and a CHANGES.md listing them and the files it deleted — ready to copy
// over the PC's copy of the export folder (e.g. Copilot's OneDrive). Pure.
import {pad2} from './naming';

// 2026-11-19 09:15 → '2026-11-19_0915'
export const packageName = (d: Date): string =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}_${pad2(
    d.getHours(),
  )}${pad2(d.getMinutes())}`;

// The path inside the export folder, or null when outside it.
export const relTo = (folder: string, path: string): string | null =>
  path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : null;

export type ChangeSet = {written: string[]; deleted: string[]};

// What one export changed, relative to the export folder: written = files
// newer than the start of the export (plus renamed ones, which keep their
// date); deleted = superseded or renamed-away files not written again.
export const changeSet = (
  folder: string,
  newer: readonly string[],
  superseded: readonly string[],
  renamed: ReadonlyArray<{from: string; to: string}>,
): ChangeSet => {
  const rel = (ps: readonly string[]): string[] =>
    ps.map(p => relTo(folder, p)).filter((x): x is string => x !== null);
  const written = [...new Set(rel([...newer, ...renamed.map(r => r.to)]))].sort(
    (a, b) => a.localeCompare(b),
  );
  const w = new Set(written);
  const deleted = [
    ...new Set(rel([...superseded, ...renamed.map(r => r.from)])),
  ]
    .filter(p => !w.has(p))
    .sort((a, b) => a.localeCompare(b));
  return {written, deleted};
};

export const changesMd = (o: {
  when: Date;
  folder: string; // shown as is (e.g. EXPORT)
  what: string; // e.g. "Batch · 4 notes"
  set: ChangeSet;
}): string => {
  const {written, deleted} = o.set;
  const d = o.when;
  const stamp = `${packageName(d).slice(0, 10)} ${pad2(d.getHours())}:${pad2(
    d.getMinutes(),
  )}`;
  return [
    `# Changes of ${stamp}`,
    '',
    `Export: ${o.what}. Export folder on the tablet: ${o.folder}.`,
    '',
    'To apply them to a copy of the export folder (e.g. the OneDrive folder Copilot reads):',
    '',
    '1. Copy everything in this folder except this CHANGES.md over the copy, replacing the files that exist.',
    '2. Delete from the copy the files listed under "Deleted".',
    '',
    `## Added or updated (${written.length})`,
    '',
    ...(written.length > 0 ? written.map(p => `- ${p}`) : ['(none)']),
    '',
    `## Deleted (${deleted.length})`,
    '',
    ...(deleted.length > 0 ? deleted.map(p => `- ${p}`) : ['(none)']),
    '',
  ].join('\n');
};

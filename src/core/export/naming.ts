// Pure: page selection and file names (spec §1, §2).

// 7 → '07' (dates, times).
export const pad2 = (n: number): string => String(n).padStart(2, '0');
export const ymd = (d: Date): string =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
export const hm = (d: Date): string =>
  `${pad2(d.getHours())}${pad2(d.getMinutes())}`;

const basenameOf = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
export const noteName = (path: string): string =>
  basenameOf(path).replace(/\.note$/i, '');

// SuperExport's file name templates, still needed to recognize the dated
// files it wrote (the clean-up). SuperIndex names files after the note.
// A template without {pages} got one, right after {note} (else at the end).
export const effectiveTemplate = (template: string): string =>
  template.includes('{pages}')
    ? template
    : template.includes('{note}')
    ? template.replace('{note}', '{note}_{pages}')
    : `${template}_{pages}`;

// An empty {pages} takes one separator with it (never touch the note's own
// name: "A - B" stays "A - B").
export const allPagesTemplate = (template: string): string =>
  template.replace(/[_\- ]?\{pages\}/g, '').replace(/^\{pages\}[_\- ]?/, '');

// A part of a PDF split by size: "<stem>_part2_p38-90" (note pages, 1-based).
export const partStem = (
  stem: string,
  part: number,
  pages0: readonly number[],
): string => {
  const a = Math.min(...pages0) + 1;
  const b = Math.max(...pages0) + 1;
  return `${stem}_part${part}_p${a === b ? a : `${a}-${b}`}`;
};

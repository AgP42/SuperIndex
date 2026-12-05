// Document paths: the one place that knows which extensions are notes, which
// are PDF-like, and how to split a path. Review 2026-09-27 F13–F15: these
// were re-declared or inlined in ~25 places (with two different dirname
// idioms, one of which dropped the last character of a slash-less input).
export const isNoteName = (name: string): boolean => /\.note$/i.test(name);
export const isPdfName = (name: string): boolean => /\.(pdf|epub)$/i.test(name);
export const isDocName = (name: string): boolean =>
  isNoteName(name) || isPdfName(name);

// "Pelican.note" → "Pelican"; other extensions are kept.
export const stripDocExt = (name: string): string =>
  name.replace(/\.(note|pdf|epub)$/i, '');

// "/a/b/c.note" → "c.note"; "c.note" → "c.note".
export const basename = (path: string): string => {
  const i = path.lastIndexOf('/');
  return i === -1 ? path : path.slice(i + 1);
};

// "/a/b/c.note" → "/a/b"; "c.note" → "" (never a truncated name).
export const dirname = (path: string): string => {
  const i = path.lastIndexOf('/');
  return i === -1 ? '' : path.slice(0, i);
};

// 1.12.3: the path of `to` from the folder `fromDir` ("../B/b.md").
export const relPath = (fromDir: string, to: string): string => {
  const a = fromDir.split('/').filter(Boolean);
  const b = to.split('/').filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) {
    i++;
  }
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/');
};

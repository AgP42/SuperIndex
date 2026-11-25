// Pure: the user's exclusions (v0.5.0) — one list of folders and notes, by
// absolute path. A folder excludes everything under it. Used by Batch export
// (not ticked by default) and by "Export new & modified" (never exported).
export const isExcluded = (
  path: string,
  excluded: readonly string[],
): boolean => excluded.some(e => path === e || path.startsWith(`${e}/`));

// Add or remove one path. Adding a folder drops the entries it now covers;
// removing a path also removes the exclusions inside it.
export const toggleExclusion = (
  path: string,
  excluded: readonly string[],
): string[] =>
  excluded.includes(path)
    ? excluded.filter(e => e !== path)
    : isExcluded(path, excluded)
    ? [...excluded] // already covered by a parent: change the parent instead
    : [...excluded.filter(e => !e.startsWith(`${path}/`)), path].sort();

// The notes "Export new & modified" takes: not excluded, and new or changed.
export const newAndModified = <
  T extends {path: string; status: 'new' | 'changed' | 'same'},
>(
  notes: readonly T[],
  excluded: readonly string[],
): T[] =>
  notes.filter(n => n.status !== 'same' && !isExcluded(n.path, excluded));

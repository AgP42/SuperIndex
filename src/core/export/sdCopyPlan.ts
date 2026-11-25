// v0.10.0: which notes the SD-card copy must (re)copy. Pure, so it is tested.
// A note is skipped only when it has not changed since its last copy (same
// size and date as recorded then) AND the copy is still on the card with that
// size. Anything else is copied: new, modified, or missing/damaged on the card.

export type SdSource = {path: string; size: number; mtime: number};
export type SdCopied = Record<string, {size: number; mtime: number}>;

// '/storage/emulated/0/Note/A/b.note' → '<destRoot>/Note/A/b.note'
export const sdTarget = (
  src: string,
  internalRoot: string,
  destRoot: string,
): string => `${destRoot}${src.slice(internalRoot.length)}`;

export const planSdCopy = (
  sources: SdSource[],
  copied: SdCopied,
  onCard: (target: string) => number | undefined, // size on the card, if any
  target: (src: string) => string,
  // 1.2: a file never copied from this path but already there with its size
  // (the export moved to a new layout, its backup moved by hand) is adopted,
  // not copied again. Only for the paths this says (exports, transcripts).
  adopt: (src: string) => boolean = () => false,
): SdSource[] =>
  sources.filter(s => {
    const was = copied[s.path];
    if (was === undefined) {
      return !adopt(s.path) || onCard(target(s.path)) !== s.size;
    }
    if (was.size !== s.size || was.mtime !== s.mtime) {
      return true;
    }
    return onCard(target(s.path)) !== s.size;
  });

// The files a check found already in place: remembered as copied.
export const adopted = (
  sources: SdSource[],
  todo: SdSource[],
  copied: SdCopied,
): SdCopied => {
  const out: SdCopied = {};
  const left = new Set(todo.map(t => t.path));
  for (const s of sources) {
    if (copied[s.path] === undefined && !left.has(s.path)) {
      out[s.path] = {size: s.size, mtime: s.mtime};
    }
  }
  return out;
};

// v0.13.1: the normal run trusts what it remembers (no walk of the card or
// of kDrive): new or changed since the last copy, minus the files the tablet
// refused to let the plugin read (unless they changed since).
export const changedSince = (
  sources: SdSource[],
  copied: SdCopied,
  denied: SdCopied = {},
): SdSource[] =>
  sources.filter(s => {
    const same = (w?: {size: number; mtime: number}): boolean =>
      w !== undefined && w.size === s.size && w.mtime === s.mtime;
    return !same(copied[s.path]) && !same(denied[s.path]);
  });

// A file the system does not let the plugin read: skipped, not a failure.
export const isDenied = (message: string): boolean =>
  /SecurityException|not allowed to access/i.test(message);

// 1.3.19: what the memory of the copies remembers but is on neither side
// any more (gone from the tablet AND from the backup: moved by the 1.2
// layout, deleted, cleaned up). Only from a backup listed whole.
export const ghostsOf = (
  copied: SdCopied,
  here: ReadonlySet<string>,
  onBackup: (src: string) => boolean,
): string[] =>
  Object.keys(copied).filter(src => !here.has(src) && !onBackup(src));

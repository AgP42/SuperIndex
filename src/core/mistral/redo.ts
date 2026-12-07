// SuperIndex 1.13: a note to read again by Mistral (Settings → Manage
// transcripts → Notes → Transcribe again). Kept in the note's own cache file,
// with its readings: one write saves both, so after a Stop only the pages not
// read yet are sent (never a page paid twice). Pages are known by their
// PAGEID: a re-save by the tablet moves "PAGEID@rev", not the PAGEID.

export type Redo = {
  at: number;
  // the PAGEIDs still to send; absent: every page the note has, settled at
  // the next export
  ids?: string[];
  // the pages corrected by hand are read again too (their correction goes)
  corrected?: boolean;
  // failed tries of a page (each may have been billed): given up after 2,
  // its reading before stays
  tries?: Record<string, number>;
};

export const REDO_TRIES = 2;

// 'P20261119091500123@4096' → 'P20261119091500123'
export const idOf = (key: string): string => {
  const at = key.lastIndexOf('@');
  return at < 0 ? key : key.slice(0, at);
};

// A page corrected by hand: its latest reading (under any of its keys, a
// re-save moves the key) is a correction. A correction written over since
// does not count.
export const corrected = (
  pages: Readonly<Record<string, {at: number; orig?: string}>>,
  id: string,
): boolean => {
  let last: {at: number; orig?: string} | undefined;
  for (const [k, v] of Object.entries(pages)) {
    if (k.startsWith(`${id}@`) && (last === undefined || v.at >= last.at)) {
      last = v;
    }
  }
  return last?.orig !== undefined;
};

// The pages to send, from the note's page keys now.
export const openRedo = (
  r: Redo,
  keys: readonly string[],
  pages: Readonly<Record<string, {md: string; at: number; orig?: string}>>,
): Redo => {
  const live = keys.filter(k => k !== '');
  const now = new Set(live.map(idOf));
  const ids =
    r.ids ??
    live
      .filter(k => r.corrected === true || !corrected(pages, idOf(k)))
      .map(idOf);
  // a page deleted since is not waited for
  return {...r, ids: [...new Set(ids)].filter(id => now.has(id))};
};

export const inRedo = (r: Redo | undefined, key: string): boolean =>
  r?.ids !== undefined && key !== '' && r.ids.includes(idOf(key));

// A page read (or blank, or given up): no longer waited for.
export const redoDone = (r: Redo | undefined, key: string): void => {
  if (r?.ids !== undefined && key !== '') {
    const id = idOf(key);
    r.ids = r.ids.filter(x => x !== id);
    if (r.tries !== undefined) {
      delete r.tries[id];
    }
  }
};

// A page that failed: tried again next time, given up after REDO_TRIES.
export const redoFailed = (r: Redo | undefined, key: string): void => {
  if (r === undefined || !inRedo(r, key)) {
    return;
  }
  const id = idOf(key);
  const n = (r.tries?.[id] ?? 0) + 1;
  if (n >= REDO_TRIES) {
    redoDone(r, key);
  } else {
    r.tries = {...r.tries, [id]: n};
  }
};

// Nothing left: the redo is over.
export const closeRedo = (r: Redo | undefined): Redo | undefined =>
  r === undefined || (r.ids !== undefined && r.ids.length === 0)
    ? undefined
    : r;

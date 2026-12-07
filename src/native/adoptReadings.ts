// SuperIndex 1.13.1: a note moved or renamed keeps what Mistral read of it.
// The readings are kept by the note's path (transcripts/<fnv(path)>.json):
// at its new place a note had none, and Do all paid every page again
// (Project_A, 133 pages, in 1.11). A page known by the very same key
// (PAGEID@rev: the same page with the same ink) in another note's readings
// is taken from there, before anything is sent. Nothing is deleted. A
// private note's readings are never used.
import {listDirNative, readTextFileUtf8} from './fs';
import {
  onTranscriptCacheWritten,
  readTranscriptCache,
  transcriptCacheDir,
  writeTranscriptCache,
  type NoteCache,
} from './mistralNative';
import {isExcluded} from '../core/export/exclude';

// page key (PAGEID@rev) → the notes whose readings hold it. Built once per
// run, then kept up to date by every write of the readings (a note and its
// copy read in the same run: the copy takes the note's).
type Index = {
  excluded: readonly string[];
  ex: string; // the exclusions it was built with
  where: Map<string, Set<string>>;
};
let index: Index | null = null;

const keyOf = (cacheKey: string): string => {
  const bar = cacheKey.lastIndexOf('|');
  return bar < 0 ? cacheKey : cacheKey.slice(0, bar);
};

const addNote = (ix: Index, c: NoteCache): void => {
  if (isExcluded(c.path, ix.excluded)) {
    return;
  }
  for (const k of Object.keys(c.pages)) {
    const pk = keyOf(k);
    const l = ix.where.get(pk);
    if (l === undefined) {
      ix.where.set(pk, new Set([c.path]));
    } else {
      l.add(c.path);
    }
  }
};

onTranscriptCacheWritten(c => {
  if (index !== null) {
    addNote(index, c);
  }
});

const buildIndex = async (excluded: readonly string[]): Promise<Index> => {
  const ix: Index = {excluded, ex: JSON.stringify(excluded), where: new Map()};
  const dir = await transcriptCacheDir();
  for (const e of dir === null ? [] : (await listDirNative(dir)) ?? []) {
    if (e.isDir || !e.name.endsWith('.json')) {
      continue;
    }
    try {
      const c = JSON.parse(
        (await readTextFileUtf8(`${dir}/${e.name}`)) ?? '',
      ) as NoteCache;
      if (
        typeof c?.path === 'string' &&
        c.pages !== null &&
        typeof c.pages === 'object'
      ) {
        addNote(ix, c);
      }
    } catch {
      // a damaged file: its readings are not offered
    }
  }
  return ix;
};

// A new run builds the index again.
export const forgetReadingsIndex = (): void => {
  index = null;
};

// The pages of this note with no reading of their own, taken from other
// notes' readings holding the very same key. Returns how many, and from
// which notes.
export const adoptReadings = async (
  path: string,
  keys: readonly string[],
  excluded: readonly string[],
): Promise<{pages: number; from: string[]}> => {
  const none = {pages: 0, from: []};
  if (isExcluded(path, excluded)) {
    return none;
  }
  const own = await readTranscriptCache(path);
  if (own.fresh === true) {
    return none; // its readings deleted by the user: read again for real
  }
  const have = new Set(Object.keys(own.pages).map(keyOf));
  const missing = new Set(keys.filter(k => k !== '' && !have.has(k)));
  if (missing.size === 0) {
    return none;
  }
  if (index === null || index.ex !== JSON.stringify(excluded)) {
    index = await buildIndex(excluded);
  }
  // every other note holding one of the keys, most keys first
  const holders = new Map<string, number>();
  for (const k of missing) {
    for (const n of index.where.get(k) ?? []) {
      if (n !== path && !isExcluded(n, excluded)) {
        holders.set(n, (holders.get(n) ?? 0) + 1);
      }
    }
  }
  const from: string[] = [];
  let pages = 0;
  for (const [n] of [...holders].sort((a, b) => b[1] - a[1])) {
    if (missing.size === 0) {
      break;
    }
    const c = await readTranscriptCache(n).catch(() => null);
    if (c === null) {
      continue;
    }
    const got = new Set<string>();
    for (const [k, v] of Object.entries(c.pages)) {
      const pk = keyOf(k);
      if (missing.has(pk) && own.pages[k] === undefined) {
        // as it was read (or corrected); a page read by two models: both
        const at = keys.indexOf(pk);
        // its page in this note (search shows it)
        own.pages[k] = at >= 0 ? {...v, p: at} : {...v};
        got.add(pk);
      }
    }
    for (const [k, v] of Object.entries(c.cut ?? {})) {
      if (got.has(keyOf(k)) && own.cut?.[k] === undefined) {
        own.cut = {...own.cut, [k]: v};
      }
    }
    if (got.size > 0) {
      got.forEach(k => missing.delete(k));
      pages += got.size;
      from.push(n);
    }
  }
  if (pages > 0 && !(await writeTranscriptCache(own))) {
    return none; // not kept: the export goes on as before
  }
  return {pages, from};
};

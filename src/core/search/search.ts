// Search over what the export already holds (v0.6): the Mistral transcripts
// of each page, and the names of every folder and file under Note and
// Document. Pure: the native side loads the data, this module matches it.
import {pageKeyTime, recordingTime, stampOf} from '../util/pageDate';
import {findAlt, isWordChar, matchesTerms, type Query} from './query';

// fold() for texts, keeping ONE character per character so a match index in
// the folded text is the same index in the original (for the snippet).
// SuperIndex 1.1.4: ASCII runs are lowercased at once and every other
// character is folded once and remembered: ~9× faster than per character
// (5 000 pages took tens of seconds on the tablet when Search opened).
const foldMemo = new Map<string, string>();
const foldOne = (c: string): string => {
  let f = foldMemo.get(c);
  if (f === undefined) {
    const g = c
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    // keep the UTF-16 length of c
    f = g.length === c.length ? g : c.length === 1 ? g[0] ?? ' ' : c;
    foldMemo.set(c, f);
  }
  return f;
};
export const foldKeep = (s: string): string => {
  const out: string[] = [];
  const n = s.length;
  let i = 0;
  while (i < n) {
    let j = i;
    while (j < n && s.charCodeAt(j) < 128) {
      j++;
    }
    if (j > i) {
      out.push(s.slice(i, j).toLowerCase());
      i = j;
      continue;
    }
    const k = s.charCodeAt(i);
    const len = k >= 0xd800 && k <= 0xdbff && i + 1 < n ? 2 : 1;
    out.push(foldOne(s.slice(i, i + len)));
    i += len;
  }
  return out.join('');
};

export type TextPage = {
  key: string; // "PAGEID@rev": which page, and which version of it
  p: number | null; // 0-based page index when it was transcribed, if known
  text: string; // plain text
  folded: string; // foldKeep(text)
  local?: boolean; // the tablet's own reading (SuperIndex 1.0), not Mistral's
  mod?: number; // 1.12: when the plugin saw its ink change
};
// private: a note kept out of the export, read on the tablet only
// audio: a recording's transcript (path = its .md, p = seconds)
export type TextDoc = {
  path: string;
  pages: TextPage[];
  private?: boolean;
  audio?: boolean;
  doc?: 'pdf' | 'epub'; // 1.2: a document (path = the PDF or EPUB, p = page or chapter)
};

export type NameEntry = {path: string; dir: boolean};

export type Segment = {s: string; hit: boolean};

export type TextHit = {
  key: string;
  p: number | null;
  snippet: Segment[];
  local?: boolean;
};
export type TextGroup = {
  path: string;
  hits: TextHit[];
  private?: boolean;
  audio?: boolean;
  doc?: 'pdf' | 'epub';
};

export const MAX_RESULTS = 150;

// The documents by name, sorted once per list (not at every search).
const sortMemo = new WeakMap<readonly TextDoc[], TextDoc[]>();
const sortedDocs = (docs: readonly TextDoc[]): TextDoc[] => {
  let s = sortMemo.get(docs);
  if (s === undefined) {
    s = [...docs].sort((a, b) =>
      baseName(a.path).localeCompare(baseName(b.path)),
    );
    sortMemo.set(docs, s);
  }
  return s;
};

const baseName = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
const dirName = (p: string): string =>
  p.slice(0, Math.max(0, p.lastIndexOf('/')));
const stripExt = (n: string): string => n.replace(/\.[^.]+$/, '');

// 1.3.12: names and paths are folded once, not at every search (each query
// folded every name three times). Bounded: emptied when it grows too big.
const nameFold = new Map<string, string>();
const foldName = (s: string): string => {
  let f = nameFold.get(s);
  if (f === undefined) {
    if (nameFold.size > 60_000) {
      nameFold.clear();
    }
    f = foldKeep(s);
    nameFold.set(s, f);
  }
  return f;
};

// n: and f: filters on a document path.
export const pathOk = (q: Query, path: string, dir: boolean): boolean => {
  if (q.note.length === 0 && q.folder.length === 0) {
    return true;
  }
  const name = foldName(dir ? '' : stripExt(baseName(path)));
  const folder = foldName(dir ? path : dirName(path));
  return (
    q.note.every(n => name.includes(n)) &&
    q.folder.every(f => folder.includes(f))
  );
};

// Names: every term in the path (relative to the storage root), n:/f: too.
// A folder never matches an n: filter.
export const searchNames = (
  q: Query,
  names: readonly NameEntry[],
  rel: (path: string) => string,
): NameEntry[] => {
  // a d: search is about pages: names have no date
  if (
    q.dates.length > 0 ||
    (q.terms.length === 0 && q.note.length === 0 && q.folder.length === 0)
  ) {
    return [];
  }
  if (q.terms.length === 0 && q.note.length === 0) {
    // f: alone lists the folder's files, not every folder on the way
    return names.filter(n => !n.dir && pathOk(q, n.path, false));
  }
  return names.filter(n => {
    if (n.dir && q.note.length > 0) {
      return false;
    }
    const target = foldName(n.dir ? rel(n.path) : stripExt(rel(n.path)));
    // the name itself must hold a positive term, not only its folders
    const own = foldName(n.dir ? baseName(n.path) : stripExt(baseName(n.path)));
    const ownHit =
      q.terms.length === 0 ||
      q.terms.some(
        t => !t.neg && t.alts.some(a => findAlt(own, a, t.whole) >= 0),
      );
    return ownHit && matchesTerms(q.terms, target) && pathOk(q, n.path, n.dir);
  });
};

// The first positive match of the query in folded text, or null.
const firstHit = (
  q: Query,
  folded: string,
): {at: number; len: number} | null => {
  let best: {at: number; len: number} | null = null;
  for (const t of q.terms) {
    if (t.neg) {
      continue;
    }
    for (const a of t.alts) {
      const i = findAlt(folded, a, t.whole);
      if (i >= 0 && (best === null || i < best.at)) {
        best = {at: i, len: a.length};
      }
    }
  }
  return best;
};

// ~`width` characters around the first match, every positive match marked.
export const snippet = (
  q: Query,
  text: string,
  folded: string,
  width = 120,
): Segment[] => {
  const flat = text.replace(/\s+/g, ' ');
  const ff = folded.replace(/\s+/g, ' ');
  const first = firstHit(q, ff);
  let from = 0;
  if (first !== null && first.at > width / 3) {
    from = first.at - Math.floor(width / 3);
    const sp = flat.indexOf(' ', from);
    from = sp >= 0 && sp < first.at ? sp + 1 : from;
  }
  let to = Math.min(flat.length, from + width);
  if (to < flat.length) {
    const sp = flat.lastIndexOf(' ', to);
    to = sp > from + width / 2 ? sp : to;
  }
  // marks inside [from, to)
  const marks: Array<[number, number]> = [];
  for (const t of q.terms) {
    if (t.neg) {
      continue;
    }
    for (const a of t.alts) {
      let i = from;
      for (;;) {
        const k = ff.indexOf(a, i);
        if (k < 0 || k + a.length > to) {
          break;
        }
        if (
          !t.whole ||
          (!isWordChar(ff[k - 1]) && !isWordChar(ff[k + a.length]))
        ) {
          marks.push([k, k + a.length]);
        }
        i = k + 1;
      }
    }
  }
  marks.sort((x, y) => x[0] - y[0]);
  const out: Segment[] = [];
  let cur = from;
  for (const [a, b] of marks) {
    if (a < cur) {
      continue; // overlapping mark
    }
    if (a > cur) {
      out.push({s: flat.slice(cur, a), hit: false});
    }
    out.push({s: flat.slice(a, b), hit: true});
    cur = b;
  }
  if (cur < to) {
    out.push({s: flat.slice(cur, to), hit: false});
  }
  if (from > 0) {
    out.unshift({s: '… ', hit: false});
  }
  if (to < flat.length) {
    out.push({s: ' …', hit: false});
  }
  return out;
};

// Text: pages holding every term, grouped by note (notes by name, pages in
// order), at most `max` pages in all.
export const searchText = (
  q: Query,
  docs: readonly TextDoc[],
  max = MAX_RESULTS,
): {groups: TextGroup[]; total: number; truncated: boolean} => {
  const groups: TextGroup[] = [];
  let total = 0;
  const dated = q.dates.length > 0;
  if (!q.terms.some(t => !t.neg) && !dated) {
    return {groups, total, truncated: false};
  }
  // 1.11: a page's creation time (its id), a recording's start; 1.12: or
  // the day the page was changed
  const inDates = (t: number | null | undefined): boolean =>
    typeof t === 'number' && q.dates.every(r => t >= r.from && t < r.to);
  const when = (d: TextDoc, p: TextPage): {t: number; why: string} | null => {
    if (d.audio) {
      const t = recordingTime(d.path);
      return t !== null && inDates(t) ? {t, why: ''} : null;
    }
    if (d.doc) {
      return null;
    }
    const c = pageKeyTime(p.key);
    if (inDates(c)) {
      return {t: c as number, why: 'Created'};
    }
    return inDates(p.mod) ? {t: p.mod as number, why: 'Last modified'} : null;
  };
  for (const d of sortedDocs(docs)) {
    if (!pathOk(q, d.path, false)) {
      continue;
    }
    const pages = d.pages
      .filter(p => matchesTerms(q.terms, p.folded))
      .filter(p => !dated || when(d, p) !== null)
      .sort((a, b) => (a.p ?? 1e9) - (b.p ?? 1e9));
    if (pages.length === 0) {
      continue;
    }
    total += pages.length;
    const room = max - groups.reduce((n, g) => n + g.hits.length, 0);
    if (room > 0) {
      groups.push({
        path: d.path,
        ...(d.private ? {private: true} : {}),
        ...(d.audio ? {audio: true} : {}),
        ...(d.doc ? {doc: d.doc} : {}),
        hits: pages.slice(0, room).map(p => {
          const t = dated ? when(d, p) : null;
          const sn = snippet(q, p.text, p.folded);
          return {
            key: p.key,
            p: p.p,
            // searched by date: the date shown first
            snippet:
              t !== null
                ? [
                    {
                      s: `${t.why !== '' ? `${t.why} ` : ''}${stampOf(t.t)} · `,
                      hit: true,
                    },
                    ...sn,
                  ]
                : sn,
            ...(p.local ? {local: true} : {}),
          };
        }),
      });
    }
  }
  return {groups, total, truncated: total > max};
};

// The whole text, every positive match of the query marked (the reader).
export const markAll = (q: Query, text: string): Segment[] => {
  const ff = foldKeep(text);
  const marks: Array<[number, number]> = [];
  for (const t of q.terms) {
    if (t.neg) {
      continue;
    }
    for (const a of t.alts) {
      if (a === '') {
        continue;
      }
      for (let i = ff.indexOf(a); i >= 0; i = ff.indexOf(a, i + 1)) {
        if (
          !t.whole ||
          (!isWordChar(ff[i - 1]) && !isWordChar(ff[i + a.length]))
        ) {
          marks.push([i, i + a.length]);
        }
      }
    }
  }
  marks.sort((x, y) => x[0] - y[0]);
  const out: Segment[] = [];
  let cur = 0;
  for (const [a, b] of marks) {
    if (a < cur) {
      continue;
    }
    if (a > cur) {
      out.push({s: text.slice(cur, a), hit: false});
    }
    out.push({s: text.slice(a, b), hit: true});
    cur = b;
  }
  if (cur < text.length) {
    out.push({s: text.slice(cur), hit: false});
  }
  return out;
};

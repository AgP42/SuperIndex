// Search grammar (v0.6, spec SPEC-v0.6-search §4): a small subset of
// SuperSearch's smartQuery. Terms are separated by spaces and all ANDed:
//
//   mot          contains the word (anywhere: "ori" finds "Orion")
//   "a phrase"   contains the exact phrase
//   =mot         contains the WHOLE word (=SAP: SAP yes, ASAP no)
//   a|b|c        contains at least one
//   !mot         does NOT contain (works with =, "…" and |)
//   n:X          the note (file) name contains X
//   f:X          the folder path contains X
//   d:X          1.11: the page was created that day, month, year or range
//                (d:2026-11-21, d:21/11, d:2026-11, d:2026-11-01..2026-11-15,
//                d:today, d:yesterday, d:week, d:month); alone, it lists them
//
// Matching ignores case and accents ("reunion" finds "Réunion").

import {parseDateFilter} from '../util/pageDate';

export type Term = {
  alts: string[]; // folded; one of them must match
  whole: boolean; // whole-word match
  neg: boolean;
};

export type Query = {
  terms: Term[]; // matched against the text (or the name, for names)
  note: string[]; // folded n: filters
  folder: string[]; // folded f: filters
  dates: Array<{from: number; to: number}>; // 1.11: d: filters (ms)
};

// Lower case, no accents: é → e, ß stays.
export const fold = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

// Split on spaces, keeping "quoted phrases" (with an optional ! or = before
// the opening quote, and n:/f: prefixes) as one token.
const tokens = (q: string): string[] => {
  const out: string[] = [];
  // one alternative: "a quoted phrase" or a bare run; alternatives join with |
  const re =
    /[!=]*(?:[nfd]:|note:|folder:|date:)?(?:"[^"]*"?|[^\s"|]+)(?:\|(?:"[^"]*"?|[^\s"|]+))*|\S+/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q)) !== null) {
    out.push(m[0]);
  }
  return out;
};

const unquote = (s: string): string => s.replace(/^"/, '').replace(/"$/, '');

// a|"b c"|d → ['a', 'b c', 'd']: | inside quotes stays text.
const splitAlts = (t: string): string[] => {
  const out: string[] = [];
  const re = /"([^"]*)"?|([^|"]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t)) !== null) {
    out.push(m[1] ?? m[2] ?? '');
  }
  return out;
};

export const parseQuery = (q: string): Query => {
  const out: Query = {terms: [], note: [], folder: [], dates: []};
  for (let t of tokens(q)) {
    const dp = /^(d|date):/i.exec(t);
    if (dp !== null) {
      const r = parseDateFilter(unquote(t.slice(dp[0].length)));
      if (r !== null) {
        out.dates.push(r);
        continue;
      }
    }
    const pre = /^(n|note|f|folder):/i.exec(t);
    if (pre !== null) {
      const v = fold(unquote(t.slice(pre[0].length))).trim();
      if (v !== '') {
        (pre[1].toLowerCase().startsWith('n') ? out.note : out.folder).push(v);
      }
      continue;
    }
    let neg = false;
    let whole = false;
    while (t.startsWith('!') || t.startsWith('=')) {
      if (t[0] === '!') {
        neg = true;
      } else {
        whole = true;
      }
      t = t.slice(1);
    }
    const alts = splitAlts(t)
      .map(a => fold(a).replace(/\s+/g, ' ').trim())
      .filter(a => a !== '');
    if (alts.length > 0) {
      out.terms.push({alts, whole, neg});
    }
  }
  return out;
};

// A query worth running: at least one positive term or filter of 2+ chars.
export const isActive = (q: Query): boolean =>
  q.dates.length > 0 ||
  q.terms.some(t => !t.neg && t.alts.some(a => a.length >= 2)) ||
  q.note.some(n => n.length >= 2) ||
  q.folder.some(f => f.length >= 2);

// Letters (any alphabet), digits and _ — without \p{L}, which the engine may lack.
export const isWordChar = (c: string | undefined): boolean =>
  c !== undefined &&
  (/[0-9A-Za-z_]/.test(c) || c.toLowerCase() !== c.toUpperCase());

// Index of the first match of `alt` in folded text `t`, or -1.
export const findAlt = (t: string, alt: string, whole: boolean): number => {
  let from = 0;
  for (;;) {
    const i = t.indexOf(alt, from);
    if (i < 0 || !whole) {
      return i;
    }
    if (!isWordChar(t[i - 1]) && !isWordChar(t[i + alt.length])) {
      return i;
    }
    from = i + 1;
  }
};

// Every term holds for folded text `t`.
export const matchesTerms = (terms: readonly Term[], t: string): boolean =>
  terms.every(
    term => term.alts.some(a => findAlt(t, a, term.whole) >= 0) !== term.neg,
  );

// Pure (1.5): linking a recording to the handwritten note taken at the same
// time. The note's first page carries a datetime stamp (SuperTemplate, "iso"
// format "2026-11-25 14:32"); the recording's start comes from its DJI name
// (recordedAt). Only the stamped page is used later, as context for the
// topics call: the user writes there the meeting's title, participants and
// agenda.

export type Stamp = {ms: number};

const at = (
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
): Stamp | null => {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) {
    return null;
  }
  const dt = new Date(y, mo - 1, d, h, mi);
  return Number.isNaN(dt.getTime()) ? null : {ms: dt.getTime()};
};

// "2026-11-25 14:32" (a "T" separator too), then the French "25/11/2026 14:32".
export const parseStamp = (text: string): Stamp | null => {
  let m = /(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/.exec(text);
  if (m !== null) {
    return at(+m[1], +m[2], +m[3], +m[4], +m[5]);
  }
  m = /(\d{2})\/(\d{2})\/(\d{4})[ T](\d{1,2}):(\d{2})/.exec(text);
  if (m !== null) {
    return at(+m[3], +m[2], +m[1], +m[4], +m[5]);
  }
  return null;
};

export type NoteCandidate = {
  path: string;
  page: number; // 0-based, the stamped page
  pageId?: string; // its PAGEID, when known (the tablet's reading)
  stampMs: number;
  deltaMin: number; // |stamp - audio start|
};

// The notes whose stamped page is within `windowMin` of the recording's
// start, best first. One candidate per note: its closest stamp.
export const matchCandidates = (
  audioStartMs: number | null,
  notes: ReadonlyArray<{
    path: string;
    pages: ReadonlyArray<{p: number; text: string; id?: string}>;
  }>,
  windowMin = 15,
  // 1.12.2: the recording's length: a stamp written during it counts too
  // (a page stamped 18 min into a 51-min meeting)
  durationMs = 0,
): NoteCandidate[] => {
  if (audioStartMs === null) {
    return [];
  }
  // a stamp near the start wins: one written later in a long recording
  // (a second meeting) is only looked at when there is none
  const nearStart = notes.some(n =>
    n.pages.some(pg => {
      const st = parseStamp(pg.text);
      return st !== null && Math.abs(st.ms - audioStartMs) / 60000 <= windowMin;
    }),
  );
  const out: NoteCandidate[] = [];
  for (const n of notes) {
    let best: NoteCandidate | null = null;
    for (const pg of n.pages) {
      const st = parseStamp(pg.text);
      if (st === null) {
        continue;
      }
      const deltaMin = Math.abs(st.ms - audioStartMs) / 60000;
      const during =
        st.ms >= audioStartMs && st.ms <= audioStartMs + durationMs;
      if (
        (deltaMin <= windowMin || (during && !nearStart)) &&
        (best === null || deltaMin < best.deltaMin)
      ) {
        best = {
          path: n.path,
          page: pg.p,
          ...(pg.id !== undefined ? {pageId: pg.id} : {}),
          stampMs: st.ms,
          deltaMin,
        };
      }
    }
    if (best !== null) {
      out.push(best);
    }
  }
  return out.sort((a, b) => a.deltaMin - b.deltaMin);
};

export const clipWords = (text: string, maxWords: number): string => {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) {
    return words.join(' ');
  }
  return `${words.slice(0, maxWords).join(' ')} …`;
};

// One page of a transcript .md: from its "## Page N" heading (page0 is
// 0-based, so "## Page page0+1") to the next "## " heading, clipped.
export const mdPageText = (
  md: string,
  page0: number,
  maxWords = 1500,
): string => {
  md = md
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(
      /^(!\[\[[^\]\n]+\]\]|!\[[^\]\n]*\]\(<[^>\n]+>\)|<img src="[^"\n]+"[^>\n]*>)( \^p\d+)?\s*$/gm,
      '',
    ) // the page's image
    .replace(
      /^> (Page created |⭐ Starred page|Keywords: |Last modified |Links: ).*$/gm,
      '',
    ) // the .note's marks
    .replace(/^(\^p\d+|<a id="p\d+"><\/a>)\s*$/gm, '');
  const m = new RegExp(`^## Page ${page0 + 1}\\b`, 'm').exec(md);
  if (m === null) {
    return clipWords(md, maxWords); // no page structure: all of it
  }
  const rest = md.slice(m.index + m[0].length);
  const next = /^## /m.exec(rest);
  return clipWords(next !== null ? rest.slice(0, next.index) : rest, maxWords);
};

// 1.13.3: a note chosen by hand. The tablet names each page by its creation
// time (PAGEID "P20261207083512…"): with no stamp near the recording, the
// pages written the same day, closest to it first, are offered too.
export type NotePageIds = {
  path: string;
  ids: ReadonlyArray<{p: number; id: string}>;
  last?: number; // its last page known (from its transcript), no PAGEID
};

const sameDay = (a: number, b: number): boolean => {
  const x = new Date(a);
  const y = new Date(b);
  return (
    x.getFullYear() === y.getFullYear() &&
    x.getMonth() === y.getMonth() &&
    x.getDate() === y.getDate()
  );
};

// A page's distance to the recording: 0 while it plays, else minutes away.
const distMin = (t: number, startMs: number, durationMs: number): number =>
  t < startMs
    ? (startMs - t) / 60000
    : t > startMs + durationMs
    ? (t - startMs - durationMs) / 60000
    : 0;

// One per note (its page closest to the recording), the same calendar day.
export const writtenCandidates = (
  audioStartMs: number | null,
  durationMs: number,
  notes: readonly NotePageIds[],
  pageIdTime: (id: string) => number | null,
): NoteCandidate[] => {
  if (audioStartMs === null) {
    return [];
  }
  const out: NoteCandidate[] = [];
  for (const n of notes) {
    let best: NoteCandidate | null = null;
    for (const x of n.ids) {
      const t = pageIdTime(x.id);
      if (t === null || !sameDay(t, audioStartMs)) {
        continue;
      }
      const deltaMin = distMin(t, audioStartMs, durationMs);
      if (best === null || deltaMin < best.deltaMin) {
        best = {path: n.path, page: x.p, pageId: x.id, stampMs: t, deltaMin};
      }
    }
    if (best !== null) {
      out.push(best);
    }
  }
  return out.sort((a, b) => a.deltaMin - b.deltaMin);
};

// A note picked by its name: its page created closest to the recording,
// else its last page.
export const pickedPage = (
  audioStartMs: number | null,
  durationMs: number,
  n: NotePageIds,
  pageIdTime: (id: string) => number | null,
): NoteCandidate => {
  let best: NoteCandidate | null = null;
  for (const x of n.ids) {
    const t = pageIdTime(x.id);
    if (t === null || audioStartMs === null) {
      continue;
    }
    const deltaMin = distMin(t, audioStartMs, durationMs);
    if (best === null || deltaMin < best.deltaMin) {
      best = {path: n.path, page: x.p, pageId: x.id, stampMs: t, deltaMin};
    }
  }
  if (best !== null) {
    return best;
  }
  const last = [...n.ids].sort((a, b) => b.p - a.p)[0];
  if (last === undefined && n.last !== undefined) {
    return {path: n.path, page: n.last, stampMs: 0, deltaMin: Infinity};
  }
  return {
    path: n.path,
    page: last?.p ?? 0,
    ...(last !== undefined ? {pageId: last.id} : {}),
    stampMs: 0,
    deltaMin: Infinity,
  };
};

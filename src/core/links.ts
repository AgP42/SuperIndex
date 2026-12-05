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

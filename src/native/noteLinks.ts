// 1.5: the handwritten note linked to a recording. Candidates come from the
// datetime stamp on a note's page (SuperTemplate, "iso" format) within 15 min
// of the recording's start (its DJI name, or the file's date). Only notes
// that are NOT excluded are ever read (rule: a private note is never read).
// The linked note's stamped page alone is used as context for the topics
// call (title, participants, agenda written there by the user).
// 1.6: Do all links a recording by itself when one stamped page only is
// near it, and follows the page by its PAGEID when it moves to another note.
import {listDirNative, readTextFileUtf8} from './fs';
import {readLocalText} from './localText';
import {readTranscriptCache} from './mistralNative';
import {readExportLog} from './exportLog';
import type {ExportLog} from '../core/export/batch';
import {NOTE_ROOTS, type Settings} from './settings';
import {isExcluded} from '../core/export/exclude';
import {transcriptFile} from './reader';
import {
  readAudioState,
  updateAudioState,
  type AudioCheck,
  type AudioLink,
} from './audioStore';
import {journal} from './journal';
import {
  clipWords,
  matchCandidates,
  mdPageText,
  pickedPage,
  writtenCandidates,
  type NoteCandidate,
  type NotePageIds,
} from '../core/links';
import {pageIdTime} from '../core/util/pageDate';
import {noteName} from '../core/export/naming';

const MAX_DEPTH = 8; // same as the names walk (searchSource)
const WINDOW_MIN = 15;
const MAX_WORDS = 1500; // one stamped page, clipped (never flood the request)

const walkNotes = async (
  dir: string,
  depth: number,
  out: string[],
): Promise<void> => {
  if (depth > MAX_DEPTH) {
    return;
  }
  const l = await listDirNative(dir);
  if (l === null) {
    return;
  }
  for (const e of l) {
    if (e.name.startsWith('.')) {
      continue;
    }
    const p = `${dir}/${e.name}`;
    if (e.isDir) {
      await walkNotes(p, depth + 1, out);
    } else if (/\.note$/i.test(e.name)) {
      out.push(p);
    }
  }
};

type NotePages = {
  path: string;
  pages: Array<{p: number; text: string; id?: string}>;
  ids: Array<{p: number; id: string}>; // its pages now, by PAGEID (1.13.3)
};

// Do all reads every note's pages once for all its recordings (a walk and a
// few hundred small reads each time): kept while `notePagesOnce` runs.
let once: Promise<{walked: number; notes: NotePages[]}> | null = null;
let onceDepth = 0;
export const notePagesOnce = async <T>(fn: () => Promise<T>): Promise<T> => {
  onceDepth++;
  try {
    return await fn();
  } finally {
    onceDepth--;
    if (onceDepth === 0) {
      once = null;
    }
  }
};
const readNotePages = (
  s: Settings,
): Promise<{walked: number; notes: NotePages[]}> => {
  if (onceDepth === 0) {
    return readNotePagesNow(s);
  }
  once ??= readNotePagesNow(s);
  return once;
};

// The text of every page of every note that is NOT private: the tablet's
// reading (with each page's PAGEID), else the note's transcript .md cut at
// its "## Page N" headings.
const readNotePagesNow = async (
  s: Settings,
): Promise<{walked: number; notes: NotePages[]; open?: string[]}> => {
  const paths: string[] = [];
  for (const r of NOTE_ROOTS) {
    await walkNotes(r, 0, paths);
  }
  const notes: NotePages[] = [];
  const exported = await readExportLog().catch(() => ({} as ExportLog));
  for (const p of paths) {
    if (isExcluded(p, s.excluded)) {
      continue; // never read a private note, not even its stored text listing
    }
    const lt = await readLocalText(p);
    let pages: NotePages['pages'] = Object.entries(lt.pages).map(([k, x]) => ({
      p: x.p,
      text: x.text,
      id: k.slice(0, k.lastIndexOf('@')) || undefined,
    }));
    // 1.12.2: Mistral's reading of each page too (it reads the stamps well,
    // and the tablet's text of a page changed since can be its older one)
    // Only the pages the note has now (the tablet's list, pruned to them):
    // the cache keeps pages deleted or moved to another note
    // (and the pages of its last export, in order: a page Mistral read but
    // the tablet never did)
    const live = new Map<string, number>(); // PAGEID → its page now
    (exported[p]?.png?.pages ?? []).forEach((x, i) => {
      const id = x.key.slice(0, x.key.lastIndexOf('@'));
      if (id !== '') {
        live.set(id, i);
      }
    });
    for (const [k, x] of Object.entries(lt.pages)) {
      const id = k.slice(0, k.lastIndexOf('@'));
      if (id !== '') {
        live.set(id, x.p);
      }
    }
    const mc =
      live.size > 0 ? await readTranscriptCache(p).catch(() => null) : null;
    const latest = new Map<string, {at: number; md: string}>();
    for (const [k, v] of Object.entries(mc?.pages ?? {})) {
      const key = k.slice(0, k.lastIndexOf('|'));
      const id = key.slice(0, key.lastIndexOf('@'));
      const cur = latest.get(id);
      if (live.has(id) && (cur === undefined || v.at > cur.at)) {
        latest.set(id, {at: v.at, md: v.md});
      }
    }
    latest.forEach((v, id) => {
      if (v.md.trim() !== '') {
        pages.push({p: live.get(id) as number, text: v.md, id});
      }
    });
    if (pages.length === 0) {
      const md = await readTextFileUtf8(transcriptFile(s, p)).catch(() => null);
      if (md !== null) {
        pages = [...md.matchAll(/^## Page (\d+)\b/gm)].map(m => {
          const rest = md.slice((m.index ?? 0) + m[0].length);
          const next = /^## /m.exec(rest);
          return {
            p: Number(m[1]) - 1,
            text: next !== null ? rest.slice(0, next.index) : rest,
          };
        });
      }
    }
    const ids = [...live].map(([id, at]) => ({p: at, id}));
    if (pages.length > 0 || ids.length > 0) {
      notes.push({path: p, pages, ids});
    }
  }
  return {
    walked: paths.length,
    notes,
    open: paths.filter(p => !isExcluded(p, s.excluded)),
  };
};

// The notes with a stamped page near the recording's start, best first.
export const findNoteCandidates = async (
  s: Settings,
  audioStartMs: number | null,
  seconds: number | null = null,
): Promise<NoteCandidate[]> => {
  const t0 = Date.now();
  const {walked, notes} = await readNotePages(s);
  const c = matchCandidates(
    audioStartMs,
    notes,
    WINDOW_MIN,
    (seconds ?? 0) * 1000,
  );
  await journal(
    `  link note: ${walked} note(s) walked, ${
      notes.filter(n => n.pages.length > 0).length
    } with text, ${
      c.length
    } candidate(s) within ${WINDOW_MIN} min or during it, in ${
      Date.now() - t0
    } ms`,
    true,
  ).catch(() => undefined);
  return c;
};

// 1.13.3: what a recording's sheet offers to link it by hand: the notes
// stamped near it, the pages written that day (by their PAGEID's time),
// and every note that is not private (picked by its name).
export const findNotePicks = async (
  s: Settings,
  audioStartMs: number | null,
  seconds: number | null = null,
): Promise<{
  stamped: NoteCandidate[];
  written: NoteCandidate[];
  notes: NotePageIds[];
}> => {
  // its own walk, never the one a running Do all shares (notePagesOnce):
  // a tap during an export must not give Do all an older snapshot
  const t0 = Date.now();
  const {walked, notes, open} = await readNotePagesNow(s);
  const dur = (seconds ?? 0) * 1000;
  const stamped = matchCandidates(audioStartMs, notes, WINDOW_MIN, dur);
  const near = new Set(stamped.map(c => c.path));
  const written = writtenCandidates(audioStartMs, dur, notes, pageIdTime)
    .filter(c => !near.has(c.path))
    .filter(c => c.deltaMin <= 12 * 60);
  await journal(
    `  link note by hand: ${walked} note(s) walked, ${
      stamped.length
    } stamped near it, ${written.length} written that day, in ${
      Date.now() - t0
    } ms`,
    true,
  ).catch(() => undefined);
  // every note that is not private, even one with nothing read yet
  const known = new Map(notes.map(n => [n.path, n]));
  return {
    stamped,
    written,
    notes: (open ?? [])
      .map(path => {
        const n = known.get(path);
        const last = Math.max(-1, ...(n?.pages ?? []).map(x => x.p));
        return {
          path,
          ids: n?.ids ?? [],
          ...(last >= 0 ? {last} : {}),
        };
      })
      .sort((a, b) => noteName(a.path).localeCompare(noteName(b.path))),
  };
};

// A note picked by its name: its page created closest to the recording.
export const pickNotePage = (
  audioStartMs: number | null,
  seconds: number | null,
  n: NotePageIds,
): NoteCandidate =>
  pickedPage(audioStartMs, (seconds ?? 0) * 1000, n, pageIdTime);

// The stamped page's text: the note's transcript .md when it exists (cut at
// its "## Page N"), else the tablet's stored reading of that page. Clipped.
export const notePageText = async (
  s: Settings,
  notePath: string,
  page0: number,
): Promise<string | null> => {
  // a note made private after the link is never read (rule 2)
  if (isExcluded(notePath, s.excluded)) {
    return null;
  }
  const md = await readTextFileUtf8(transcriptFile(s, notePath)).catch(
    () => null,
  );
  if (md !== null) {
    return mdPageText(md, page0, MAX_WORDS);
  }
  const lt = await readLocalText(notePath);
  const pg = Object.values(lt.pages).find(x => x.p === page0);
  return pg !== undefined ? clipWords(pg.text, MAX_WORDS) : null;
};

export const setAudioLink = async (
  stem: string,
  link: AudioLink | null,
): Promise<void> => {
  await updateAudioState(st => {
    const links = {...(st.links ?? {})};
    const checks = {...(st.checks ?? {})};
    const unlinked = {...(st.unlinked ?? {})};
    if (link === null) {
      delete links[stem];
      unlinked[stem] = true; // the user's choice: not linked by itself again
    } else {
      links[stem] = link;
      delete unlinked[stem];
    }
    st.unlinked = unlinked;
    // chosen by the user: nothing left to check about the note
    if (checks[stem] !== 'loop') {
      delete checks[stem];
    }
    st.links = links;
    st.checks = checks;
  });
};

export const setAudioCheck = async (
  stem: string,
  check: AudioCheck | null,
): Promise<void> => {
  // the same again (a retry at every Export all): nothing written
  const cur = (await readAudioState().catch(() => null))?.checks?.[stem];
  if ((cur ?? null) === check) {
    return;
  }
  await updateAudioState(st => {
    const checks = {...(st.checks ?? {})};
    if (check === null) {
      delete checks[stem];
    } else {
      checks[stem] = check;
    }
    st.checks = checks;
  });
};

export const audioLink = async (stem: string): Promise<AudioLink | null> => {
  const st = await readAudioState();
  return st.links?.[stem] ?? null;
};

// Do all (1.6), before a recording's topics: a recording with no link yet
// gets the only stamped page near its start; with several, or none, it
// waits in the recordings list ("to check").
export const linkByItself = async (
  s: Settings,
  stem: string,
  startMs: number | null,
  seconds: number | null = null,
): Promise<AudioLink | null> => {
  const had = await audioLink(stem);
  if (had !== null) {
    return had;
  }
  if ((await readAudioState().catch(() => null))?.unlinked?.[stem]) {
    return null; // unlinked by the user
  }
  const c = await findNoteCandidates(s, startMs, seconds);
  if (c.length !== 1) {
    await setAudioCheck(stem, c.length === 0 ? 'none' : 'several');
    return null;
  }
  const link: AudioLink = {
    note: c[0].path,
    notePage: c[0].page,
    ...(c[0].pageId !== undefined ? {pageId: c[0].pageId} : {}),
    auto: true,
  };
  await setAudioLink(stem, link);
  await journal(
    `  linked by itself to ${noteName(link.note)} p. ${link.notePage + 1}`,
    true,
  ).catch(() => undefined);
  return link;
};

// Do all (1.6), after the notes: each linked page is looked for by its
// PAGEID; a page moved (in its note, or to another one) takes its link
// along. A page found nowhere: the link stays, the recording is to check.
// Returns the recordings whose link moved.
export const followLinks = async (s: Settings): Promise<string[]> => {
  const st = await readAudioState();
  const tracked = Object.entries(st.links ?? {}).filter(
    ([, l]) => l.pageId !== undefined && !isExcluded(l.note, s.excluded),
  );
  if (tracked.length === 0) {
    return [];
  }
  // a PAGEID can be in two notes (a note duplicated): every place is kept
  const where = new Map<string, Array<{note: string; p: number}>>();
  for (const n of (await readNotePages(s)).notes) {
    for (const pg of n.pages) {
      if (pg.id !== undefined) {
        where.set(pg.id, [
          ...(where.get(pg.id) ?? []),
          {note: n.path, p: pg.p},
        ]);
      }
    }
  }
  const moved: string[] = [];
  const lost: string[] = [];
  const found: string[] = [];
  const next: Record<string, AudioLink> = {};
  for (const [stem, l] of tracked) {
    const all = where.get(l.pageId as string) ?? [];
    // the linked note first, when it still holds the page
    const w = all.find(x => x.note === l.note) ?? all[0];
    if (w === undefined) {
      lost.push(stem);
    } else {
      found.push(stem);
      if (w.note !== l.note || w.p !== l.notePage) {
        next[stem] = {...l, note: w.note, notePage: w.p};
        moved.push(stem);
        await journal(
          `  ${stem}: its page moved to ${noteName(w.note)} p. ${w.p + 1}`,
          true,
        ).catch(() => undefined);
      }
    }
  }
  if (moved.length + lost.length + found.length > 0) {
    await updateAudioState(a => {
      a.links = {...(a.links ?? {}), ...next};
      const checks = {...(a.checks ?? {})};
      lost.forEach(x => (checks[x] = 'lost'));
      found.filter(x => checks[x] === 'lost').forEach(x => delete checks[x]);
      a.checks = checks;
    });
  }
  return moved;
};

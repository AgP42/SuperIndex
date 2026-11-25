// 1.5: the handwritten note linked to a recording. Candidates come from the
// datetime stamp on a note's page (SuperTemplate, "iso" format) within 15 min
// of the recording's start (its DJI name, or the file's date). Only notes
// that are NOT excluded are ever read (rule: a private note is never read).
// The linked note's stamped page alone is used as context for the topics
// call (title, participants, agenda written there by the user).
import {listDirNative, readTextFileUtf8} from './fs';
import {readLocalText} from './localText';
import {NOTE_ROOTS, type Settings} from './settings';
import {isExcluded} from '../core/export/exclude';
import {transcriptFile} from './reader';
import {readAudioState, updateAudioState} from './audioStore';
import {journal} from './journal';
import {
  clipWords,
  matchCandidates,
  mdPageText,
  type NoteCandidate,
} from '../core/links';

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

// The notes with a stamped page near the recording's start, best first.
export const findNoteCandidates = async (
  s: Settings,
  audioStartMs: number | null,
): Promise<NoteCandidate[]> => {
  const t0 = Date.now();
  const paths: string[] = [];
  for (const r of NOTE_ROOTS) {
    await walkNotes(r, 0, paths);
  }
  const notes: {path: string; pages: {p: number; text: string}[]}[] = [];
  let withText = 0;
  for (const p of paths) {
    if (isExcluded(p, s.excluded)) {
      continue; // never read a private note, not even its stored text listing
    }
    const lt = await readLocalText(p);
    let pages = Object.values(lt.pages).map(x => ({p: x.p, text: x.text}));
    if (pages.length === 0) {
      // never read on the tablet: fall back to its transcript .md, cut at
      // its "## Page N" headings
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
    if (pages.length > 0) {
      withText++;
      notes.push({path: p, pages});
    }
  }
  const c = matchCandidates(audioStartMs, notes, WINDOW_MIN);
  await journal(
    `  link note: ${paths.length} note(s) walked, ${withText} with text, ${
      c.length
    } candidate(s) within ${WINDOW_MIN} min, in ${Date.now() - t0} ms`,
    true,
  ).catch(() => undefined);
  return c;
};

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
  link: {note: string; notePage: number} | null,
): Promise<void> => {
  await updateAudioState(st => {
    const links = {...(st.links ?? {})};
    if (link === null) {
      delete links[stem];
    } else {
      links[stem] = link;
    }
    st.links = links;
  });
};

export const audioLink = async (
  stem: string,
): Promise<{note: string; notePage: number} | null> => {
  const st = await readAudioState();
  return st.links?.[stem] ?? null;
};

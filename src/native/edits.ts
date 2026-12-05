// 1.7: a transcript corrected in the reader, the same everywhere: the
// plugin's memory, the .md on the tablet, its copy in the export, and (out
// of an export) the change package for the PC.
import {pageHeading} from '../core/notefile/pageInfo';
import {readTextFileUtf8, writeTextAtomic} from './fs';
import type {Settings} from './settings';
import {
  readAudioData,
  readAudioMarkdown,
  saveAudioData,
  stemOf,
  writeAudioMd,
} from './audioMd';
import {transcriptFile} from './reader';
import {fullPath} from './mdRules';
import {readTranscriptCache, writeTranscriptCache} from './mistralNative';
import {addToPackage} from './changePackage';
import {journal} from './journal';
import {renameSpeakerLabels, speakerName} from '../core/audio/voxtral';
import {replaceSection} from '../core/text/mdBlocks';
import {noteName} from '../core/export/naming';

// A recording's .md, corrected: kept as it is from now on.
export const saveAudioEdit = async (
  s: Settings,
  stem: string,
  md: string,
): Promise<void> => {
  const d = await readAudioData(stem);
  if (d === null) {
    throw new Error('this recording is not known');
  }
  const nd = {...d, edited: md};
  if (!(await saveAudioData(nd))) {
    throw new Error('could not save it (storage full?)');
  }
  await writeAudioMd(s, nd);
  await journal(`=== Audio · ${stem}: corrected by hand`).catch(
    () => undefined,
  );
};

// The speakers of a recording ("speaker_1" → shown name), as the reader
// lists them.
export const audioSpeakers = async (
  stem: string,
): Promise<Array<{id: string; name: string}>> => {
  const d = await readAudioData(stem);
  if (d === null) {
    return [];
  }
  const ids = [
    ...new Set(
      d.segments
        .map(sg => sg.sp)
        .filter((x): x is string => typeof x === 'string'),
    ),
  ].sort((a, b) => a.localeCompare(b, undefined, {numeric: true}));
  return ids.map(id => ({id, name: speakerName(id, d.speakers)}));
};

// Speakers renamed (id → new name): the names are the user's from now on
// (sent to Mistral as facts), and a corrected .md gets them too.
export const renameSpeakers = async (
  s: Settings,
  stem: string,
  names: Readonly<Record<string, string>>,
): Promise<void> => {
  const d = await readAudioData(stem);
  if (d === null) {
    throw new Error('this recording is not known');
  }
  const speakers = {...(d.speakers ?? {})};
  const swap: Record<string, string> = {};
  for (const [id, raw] of Object.entries(names)) {
    const name = raw.trim().slice(0, 60);
    if (name !== '') {
      swap[speakerName(id, d.speakers)] = name;
      speakers[id] = name;
    }
  }
  const nd = {
    ...d,
    speakers,
    speakersOk: true,
    ...(d.edited !== undefined
      ? {edited: renameSpeakerLabels(d.edited, swap)}
      : {}),
  };
  if (!(await saveAudioData(nd))) {
    throw new Error('could not save it (storage full?)');
  }
  await writeAudioMd(s, nd);
};

// One page of a note's transcript corrected ("## Page N"): in its .md, its
// full copy, and the Mistral page kept by the plugin, so the next export of
// the note keeps it (until the page's ink changes: Mistral reads it again).
export const saveNotePageEdit = async (
  s: Settings,
  notePath: string,
  page0: number,
  body: string,
): Promise<string> => {
  const mdPath = transcriptFile(s, notePath);
  const cur = await readTextFileUtf8(mdPath);
  // 1.12: the heading may hold the page's title ("Page 7 - To Do")
  const headOf = (md: string): string => {
    const m = new RegExp(`^## (Page ${page0 + 1}(?: - .*?)?)\\s*$`, 'm').exec(
      md,
    );
    return m !== null ? m[1] : `Page ${page0 + 1}`;
  };
  const title = cur === null ? `Page ${page0 + 1}` : headOf(cur);
  const pageTitle = pageHeading(title)?.title;
  const next = cur === null ? null : replaceSection(cur, title, 0, body);
  if (next === null) {
    throw new Error(`no "${title}" in this transcript`);
  }
  // the page kept by the plugin: its latest reading of that page
  const c = await readTranscriptCache(notePath);
  const keys = Object.entries(c.pages)
    .filter(([, v]) => v.p === page0)
    .sort(([, a], [, b]) => b.at - a.at);
  if (keys.length > 0) {
    const [k, v] = keys[0];
    // its headings were moved down two levels in the .md: back up
    let raw = body
      .split('\n')
      .map(l => l.replace(/^#{3,6}(?=\s)/, m => m.slice(2)))
      .join('\n');
    // the title the heading took from the page stays the page's own
    // (first, so the next export takes it again, not a heading of the text)
    if (pageTitle !== undefined) {
      raw = `# ${pageTitle}\n\n${raw}`;
    }
    c.pages[k] = {...v, md: raw, orig: v.orig ?? v.md};
    if (!(await writeTranscriptCache(c))) {
      throw new Error('could not save it (storage full?)');
    }
  }
  if (!(await writeTextAtomic(mdPath, next))) {
    throw new Error('could not write the transcript');
  }
  const full = await fullPath(mdPath);
  const fc =
    full === null ? null : await readTextFileUtf8(full).catch(() => null);
  const fn = fc === null ? null : replaceSection(fc, headOf(fc), 0, body);
  if (full !== null && fn !== null) {
    await writeTextAtomic(full, fn);
  }
  if (s.changes) {
    await addToPackage(s, 'Transcript corrected', [mdPath], []).catch(
      () => null,
    );
  }
  await journal(
    `=== ${noteName(notePath)} p. ${page0 + 1}: corrected by hand`,
  ).catch(() => undefined);
  return next;
};

// The reader's two calls for a recording (its .md in Note/Audio): a section
// corrected, the speakers renamed. Both give the new .md back.
export const editAudioSection = async (
  s: Settings,
  mdPath: string,
  title: string,
  nth: number,
  body: string,
): Promise<string> => {
  const cur = await readAudioMarkdown(s, mdPath); // 1.12.3: the export's .md
  const next = cur === null ? null : replaceSection(cur, title, nth, body);
  if (next === null) {
    throw new Error('this section is not in the transcript any more');
  }
  await saveAudioEdit(s, stemOf(mdPath), next);
  return next;
};
export const renameAudioSpeakers = async (
  s: Settings,
  mdPath: string,
  names: Readonly<Record<string, string>>,
): Promise<string> => {
  await renameSpeakers(s, stemOf(mdPath), names);
  return (await readAudioMarkdown(s, mdPath)) ?? '';
};

// A note's transcript: only a page ("## Page N") is corrected.
export const editNoteSection = (
  s: Settings,
  notePath: string,
  title: string,
  body: string,
): Promise<string> => {
  const m = /^Page (\d+)(?: - .*)?$/.exec(title.trim());
  if (m === null) {
    return Promise.reject(
      new Error('only a page ("Page N") can be corrected here'),
    );
  }
  return saveNotePageEdit(s, notePath, Number(m[1]) - 1, body);
};

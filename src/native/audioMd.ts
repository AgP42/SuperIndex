// SuperIndex 1.3: a recording's data (Voxtral's segments with their time,
// speaker and part, the topics Mistral found) kept in the plugin, so its .md
// can be built again with any rules (headings, line breaks) and nothing is
// sent twice. The search reads the same file (md, title, segments s/t).
import {isExcluded} from '../core/export/exclude';
import {pluginDir, readTextFileUtf8, writeTextAtomic} from './fs';
import {type Settings} from './settings';
import {
  ensureInternetPermission,
  getApiKey,
  nativeFileFetch,
} from './mistralNative';
import {buildMd} from './mdRules';
import {journal} from './journal';
import {audioLink, notePageText} from './noteLinks';
import {transcriptFile} from './reader';
import {readAudioState, updateAudioState, type AudioLink} from './audioStore';
import {addToPackage, inPackageRun, noteChanges} from './changePackage';
import {overlayModule} from './overlayModule';
import {dirname} from '../core/util/docPath';
import {mdToTabletText, tabletTextPath} from '../core/export/tabletText';
import {noteName} from '../core/export/naming';
import {exportDirOf} from '../core/export/layout';
import {upgradeData, type AudioData} from '../core/audio/audioData';
import {sendChat} from '../core/mistral/mistral';
import {
  TOPICS_EUR_PER_MTOK_IN,
  TOPICS_MODEL,
  parseTopics,
  topicsRequest,
  transcriptMd,
  type Transcription,
} from '../core/audio/voxtral';
import type {FetchFn} from '../core/mistral/types';

// 1.5.3: the audio prompt lives in the plugin's private dir (userTexts.ts).
import {getUserText, USER_TEXTS} from './userTexts';

export const audioTextDir = async (): Promise<string | null> => {
  const d = await pluginDir();
  return d === null ? null : `${d}/audiotext`;
};
// The export's copy of a recording's transcript. 1.7: linked to a page of a
// note (not private), it sits in that note's folder, next to its
// _Mistral.md ("Weekly team_2026-11-25_1430_Voxtral.md"), so it goes where
// the note goes (the PC copy of Notes/Pro); else in Notes/Audio/.
export const audioExportCopy = (
  s: Settings,
  md: string,
  link: AudioLink | null = null,
): string =>
  link !== null && !isExcluded(link.note, s.excluded)
    ? `${dirname(transcriptFile(s, link.note))}/${noteName(link.note)}_${stemOf(
        md,
      )}_Voxtral.md`
    : `${exportDirOf(s.folder, md)}/${md.slice(md.lastIndexOf('/') + 1)}`;

// Where the export's copy is now (its link read).
export const audioExportCopyOf = async (
  s: Settings,
  md: string,
): Promise<string> =>
  audioExportCopy(s, md, await audioLink(stemOf(md)).catch(() => null));

export type {AudioData};

export const audioDataPath = async (stem: string): Promise<string | null> => {
  const d = await audioTextDir();
  return d === null ? null : `${d}/${stem}.json`;
};
export const stemOf = (md: string): string =>
  md.slice(md.lastIndexOf('/') + 1).replace(/_Voxtral\.md$/, '');

export const readAudioData = async (
  stem: string,
): Promise<AudioData | null> => {
  const p = await audioDataPath(stem);
  try {
    const o = JSON.parse(
      (p !== null ? await readTextFileUtf8(p) : null) ?? 'null',
    ) as AudioData | null;
    return o !== null && typeof o.md === 'string' && Array.isArray(o.segments)
      ? o
      : null;
  } catch {
    return null;
  }
};

export const saveAudioData = async (data: AudioData): Promise<boolean> => {
  const p = await audioDataPath(stemOf(data.md));
  if (p === null) {
    return false;
  }
  return writeTextAtomic(p, JSON.stringify(data));
};

export const dataOf = (
  md: string,
  title: string,
  tr: Transcription,
  doc: NonNullable<AudioData['doc']>,
): AudioData => ({
  md,
  title,
  // no usable segments (Voxtral sent the text alone): the text as one
  segments: (tr.segments.length > 0
    ? tr.segments
    : [{start: 0, end: tr.seconds ?? 0, text: tr.text, speaker: null}]
  ).map(x => ({
    s: Math.round(x.start),
    t: x.text.trim(),
    e: Math.round(x.end),
    sp: x.speaker,
    ...(x.part !== undefined ? {pt: x.part} : {}),
  })),
  doc,
});

const trOf = (d: AudioData): Transcription => ({
  text: d.segments.map(x => x.t).join(' '),
  language: d.doc?.language ?? null,
  seconds: d.doc?.seconds ?? null,
  segments: d.segments.map((x, i) => ({
    start: x.s,
    end: x.e ?? d.segments[i + 1]?.s ?? x.s,
    text: x.t,
    speaker: x.sp ?? null,
    ...(x.pt !== undefined ? {part: x.pt} : {}),
  })),
});

// The .md of a recording, from its data, as the settings want it.
// The front matter's `note:` line set to `note` (or taken out).
const withNoteLine = (md: string, note: string | undefined): string => {
  const lines = md.split('\n');
  const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  if (end < 0) {
    return md;
  }
  const head = lines.slice(1, end).filter(l => !/^note:/.test(l));
  if (note !== undefined) {
    const at = head.findIndex(l => /^recorded:/.test(l));
    head.splice(
      at >= 0 ? at + 1 : head.length,
      0,
      `note: "${note.replace(/"/g, "'")}"`,
    );
  }
  return ['---', ...head, ...lines.slice(end)].join('\n');
};

// 1.6: the linked page, for the .md's header ("Weekly team · p. 3"); never
// a private note's name.
const linkedNote = async (
  s: Settings,
  d: AudioData,
): Promise<string | undefined> => {
  const l = await audioLink(stemOf(d.md)).catch(() => null);
  return l === null || isExcluded(l.note, s.excluded)
    ? undefined
    : `${noteName(l.note)} · p. ${l.notePage + 1}`;
};

export const audioMdText = async (
  s: Settings,
  d: AudioData,
  keep = true, // false: an example, nothing written
): Promise<string> => {
  if (d.edited !== undefined) {
    // corrected by hand: never built again; only its header follows the
    // link (another note, none, a note made private)
    return withNoteLine(d.edited, await linkedNote(s, d));
  }
  const doc = d.doc;
  const full = transcriptMd({
    name: d.title,
    sources: doc?.sources ?? [],
    model: doc?.model ?? '',
    tr: trOf(d),
    recorded: doc?.recorded != null ? new Date(doc.recorded) : null,
    durationS: doc?.durationS ?? null,
    audioFile: doc?.audioFile,
    exportedAt: doc?.exportedAt,
    sectionS: (s.audioSectionMin || 5) * 60,
    headings: s.audioHeadings,
    topics: d.topics,
    overview: d.overview,
    // 1.6: Mistral's names are shown as they are (no confirmation)
    speakers: d.speakers,
    note: await linkedNote(s, d),
  });
  return buildMd(s, 'audio', d.md, full, keep);
};

// Written in Note/Audio and in the export.
export const writeAudioMd = async (
  s: Settings,
  d0: AudioData,
): Promise<string> => {
  // 1.12.3: data from before 1.3: brought up from its .md first (speakers,
  // parts, date), before that .md is replaced
  let d = d0;
  if (d.doc === undefined) {
    const old = await readAudioMarkdown(s, d.md, false);
    if (old !== null) {
      d = upgradeData(d, old);
      await saveAudioData(d);
    }
  }
  const text = await audioMdText(s, d);
  const stem = stemOf(d.md);
  const copy = await audioExportCopyOf(s, d.md);
  // where it was: recorded since 1.7; before, in Notes/Audio (if there);
  // a new recording: nowhere yet
  const old = audioExportCopy(s, d.md);
  const known = (await readAudioState().catch(() => null))?.copies?.[stem];
  const prev =
    known ??
    ((
      await overlayModule()
        ?.fileExists?.(old)
        .catch(() => null)
    )?.exists === true
      ? old
      : copy);
  // 1.12.3: on the tablet, a .txt (it cannot open a .md); the .md written
  // there before goes. The export keeps the .md.
  const txt = tabletTextPath(d.md);
  if (!(await writeTextAtomic(txt, mdToTabletText(text)))) {
    throw new Error(`could not write ${txt}`);
  }
  if (!(await writeTextAtomic(copy, text))) {
    throw new Error(`could not write ${copy}`);
  }
  // the export's .md written: the tablet's old .md can go
  await overlayModule()
    ?.deleteFile?.(d.md)
    .catch(() => null);
  // 1.7: moved (linked to another note, or no more): the old copy goes,
  // here and, through the change package, on the PC
  const moved = prev !== copy;
  if (moved) {
    await overlayModule()
      ?.deleteFile?.(prev)
      .catch(() => null);
  }
  if (inPackageRun()) {
    noteChanges(moved ? [prev] : [], []);
  } else if (s.changes) {
    await addToPackage(s, 'Recording updated', [copy], moved ? [prev] : []);
  }
  await updateAudioState(a => {
    a.copies = {...(a.copies ?? {}), [stem]: copy};
  });
  return text;
};

// Mistral's topics (and what the user's prompt asks, e.g. an overview).
// The native POST, with no file to stream (no placeholder in the body).
const fetchJson: FetchFn = nativeFileFetch('', 180_000);

export const askTopics = async (
  s: Settings,
  d: AudioData,
): Promise<{data: AudioData; eur: number}> => {
  const key = await getApiKey();
  if (key === null) {
    throw new Error('no Mistral key');
  }
  if (!(await ensureInternetPermission())) {
    throw new Error('internet access refused');
  }
  const prompt = await getUserText(USER_TEXTS.audioPrompt);
  // 1.5: the linked note's stamped page as context (title, participants,
  // agenda, the speakers' real names)
  const link = await audioLink(stemOf(d.md));
  let noteCtx: string | undefined;
  if (link !== null && isExcluded(link.note, s.excluded)) {
    // a private note: not read, and its name stays out of the log
    await journal(
      '  topics: the linked note is private, sent without it',
      true,
    ).catch(() => undefined);
  } else if (link !== null) {
    noteCtx = (await notePageText(s, link.note, link.notePage)) ?? undefined;
    await journal(
      `  topics with the note ${noteName(link.note)} p. ${link.notePage + 1}${
        noteCtx !== undefined
          ? ` (${noteCtx.split(/\s+/).length} words)`
          : ' (unreadable: sent without it)'
      }`,
      true,
    ).catch(() => undefined);
  }
  // only names the user confirmed are given as facts (1.5.4)
  const req = topicsRequest(
    trOf(d),
    prompt,
    noteCtx,
    d.speakersOk === true ? d.speakers : undefined,
  );
  const r = await sendChat(
    fetchJson,
    {
      apiKey: key.key,
      model: TOPICS_MODEL,
      maxTokens: 8000,
      extra: {response_format: {type: 'json_object'}},
    },
    {
      system: req.system,
      turns: [{role: 'user', text: req.text}],
      maxTokens: 8000,
    },
  );
  if (!r.ok) {
    throw new Error(r.reason);
  }
  if (r.truncated === true) {
    throw new Error(
      'the answer was cut (too long): ask for less in your instructions',
    );
  }
  const got = parseTopics(r.text);
  if (got === null) {
    throw new Error('Mistral sent no topics');
  }
  const eur =
    ((r.usage.inputTokens + 5 * r.usage.outputTokens) *
      TOPICS_EUR_PER_MTOK_IN) /
    1e6;
  await journal(
    `  topics: ${got.topics.length}${got.overview ? ' + overview' : ''}${
      got.speakers !== undefined
        ? ` + ${Object.keys(got.speakers).length} speaker name(s)`
        : ''
    } · ≈ ${eur.toFixed(3)} €`,
  ).catch(() => undefined);
  const data = {
    ...d,
    topics: got.topics,
    overview: got.overview,
    // names the user gave (renamed in the reader) are never replaced
    ...(got.speakers !== undefined && d.speakersOk !== true
      ? // Mistral's guess: shown in the .md, never sent back as a fact
        {speakers: got.speakers, speakersOk: false}
      : {}),
  };
  await saveAudioData(data);
  return {data, eur};
};

// 1.12.3: a recording's transcript as Markdown (the reader, Rebuild): its
// copy in the export (the tablet has a .txt), else the .md of before.
export const readAudioMarkdown = async (
  s: Settings,
  md: string,
  build = true, // none found: made from its data (nothing written)
): Promise<string | null> => {
  const stem = stemOf(md);
  const copy =
    (await readAudioState().catch(() => null))?.copies?.[stem] ??
    audioExportCopy(s, md);
  const found =
    (await readTextFileUtf8(copy).catch(() => null)) ??
    (await readTextFileUtf8(md).catch(() => null));
  if (found !== null || !build) {
    return found;
  }
  const d = await readAudioData(stem).catch(() => null);
  return d === null ? null : audioMdText(s, d, false).catch(() => null);
};

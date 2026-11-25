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
import {noteName} from '../core/export/naming';
import {exportDirOf} from '../core/export/layout';
import type {AudioData} from '../core/audio/audioData';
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
// The export's copy of a recording's transcript.
export const audioExportCopy = (s: Settings, md: string): string =>
  `${exportDirOf(s.folder, md)}/${md.slice(md.lastIndexOf('/') + 1)}`;

export type {AudioData};

const dataPath = async (stem: string): Promise<string | null> => {
  const d = await audioTextDir();
  return d === null ? null : `${d}/${stem}.json`;
};
const stemOf = (md: string): string =>
  md.slice(md.lastIndexOf('/') + 1).replace(/_Voxtral\.md$/, '');

export const readAudioData = async (
  stem: string,
): Promise<AudioData | null> => {
  const p = await dataPath(stem);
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
  const p = await dataPath(stemOf(data.md));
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
export const audioMdText = async (
  s: Settings,
  d: AudioData,
  keep = true, // false: an example, nothing written
): Promise<string> => {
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
    speakers: d.speakersOk === true ? d.speakers : undefined,
  });
  return buildMd(s, 'audio', d.md, full, keep);
};

// Written in Note/Audio and in the export.
export const writeAudioMd = async (
  s: Settings,
  d: AudioData,
): Promise<string> => {
  const text = await audioMdText(s, d);
  const copy = audioExportCopy(s, d.md);
  if (!(await writeTextAtomic(d.md, text))) {
    throw new Error(`could not write ${d.md}`);
  }
  if (!(await writeTextAtomic(copy, text))) {
    throw new Error(`could not write ${copy}`);
  }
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
    ...(got.speakers !== undefined
      ? {speakers: got.speakers, speakersOk: false} // the user confirms in the list
      : {}),
  };
  await saveAudioData(data);
  return {data, eur};
};

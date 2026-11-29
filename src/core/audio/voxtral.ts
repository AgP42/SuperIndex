// v0.16.0: audio transcripts with Mistral Voxtral (beta). A recording (e.g.
// a DJI Mic .wav) is compressed to AAC on the tablet, sent to
// /v1/audio/transcriptions, and written as <name>_Voxtral.md in the export
// folder, like a notebook's transcript. Pure: no I/O here.
import {pad2} from '../export/naming';

export type AudioModelChoice = 'small' | 'mini' | 'custom';

// Benched 2026-11-21 on a 22 s French test and a 30 min English workshop:
// Small was the most faithful (2 errors / 62 words), Mini a little behind.
export const AUDIO_MODELS: Record<
  Exclude<AudioModelChoice, 'custom'>,
  {id: string; label: string; usdPerMin: number}
> = {
  small: {
    id: 'voxtral-small-transcribe-3-0',
    label: 'Voxtral Small',
    usdPerMin: 0.004,
  },
  mini: {
    id: 'voxtral-mini-transcribe-3-0',
    label: 'Voxtral Mini',
    usdPerMin: 0.0035,
  },
};

export const audioModelId = (
  choice: AudioModelChoice,
  custom: string,
): string => (choice === 'custom' ? custom.trim() : AUDIO_MODELS[choice].id);

export const MAX_TERMS = 100;

// The names and terms of the handwriting glossary, for Voxtral's
// context_bias. Rules written for handwriting ("qd → quand") are left out:
// they mean nothing to the ear. "Term = meaning" or "Term: meaning" keeps
// the term; a line listing several terms ("Alice, Bob") gives each.
export const glossaryTerms = (text: string): string[] => {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    let l = raw.trim().replace(/^[-*•·]\s+/, '');
    if (l === '' || l.startsWith('#') || /→|->|=>|⇒/.test(l)) {
      continue;
    }
    if (/^glossary\b/i.test(l)) {
      continue;
    }
    l = l.split(/\s+[=:–—]\s+|\s*:\s+|\s+-\s+|\s*\(/)[0] ?? '';
    for (const part of l.split(/[,;|]/)) {
      const t = part.trim().replace(/[.:]$/, '');
      if (t.length >= 2 && t.length <= 60 && !seen.has(t.toLowerCase())) {
        seen.add(t.toLowerCase());
        out.push(t);
      }
    }
  }
  return out.slice(0, MAX_TERMS);
};

export type AudioOptions = {
  model: string;
  language: string; // '' = detect
  diarize: boolean;
  terms: readonly string[];
};

// The multipart fields of one request (the file goes apart). Timestamps
// are always asked for: the transcript is split by time. Diarization needs
// them (the API refuses it otherwise).
export const transcriptionFields = (
  o: AudioOptions,
): Array<[string, string]> => {
  const f: Array<[string, string]> = [
    ['model', o.model],
    ['timestamp_granularities', 'segment'],
  ];
  if (o.diarize) {
    f.push(['diarize', 'true']);
  }
  if (o.language !== '') {
    f.push(['language', o.language]);
  } else {
    f.push(['return_language', 'true']);
  }
  for (const t of o.terms) {
    f.push(['context_bias', t]);
  }
  return f;
};

export type Segment = {
  start: number;
  end: number;
  text: string;
  speaker: string | null;
  part?: number; // 1-based, when the recording was sent in several parts
};
export type Transcription = {
  text: string;
  segments: Segment[];
  language: string | null;
  seconds: number | null; // billed audio seconds
};

// The answer of /v1/audio/transcriptions, or null when it is not one.
export const parseTranscription = (body: string): Transcription | null => {
  let d: unknown;
  try {
    d = JSON.parse(body);
  } catch {
    return null;
  }
  const o = d as {
    text?: unknown;
    segments?: unknown;
    language?: unknown;
    usage?: {prompt_audio_seconds?: unknown};
  };
  if (typeof o?.text !== 'string') {
    return null;
  }
  const segs = Array.isArray(o.segments) ? o.segments : [];
  return {
    text: o.text,
    segments: segs
      .map(
        s =>
          s as {
            start?: unknown;
            end?: unknown;
            text?: unknown;
            speaker_id?: unknown;
          },
      )
      .filter(s => typeof s.text === 'string' && typeof s.start === 'number')
      .map(s => ({
        start: s.start as number,
        end: typeof s.end === 'number' ? s.end : (s.start as number),
        text: s.text as string,
        speaker: typeof s.speaker_id === 'string' ? s.speaker_id : null,
      })),
    language: typeof o.language === 'string' ? o.language : null,
    seconds:
      typeof o.usage?.prompt_audio_seconds === 'number'
        ? o.usage.prompt_audio_seconds
        : null,
  };
};

// The reason of a failed answer, short enough for the screen.
export const errorText = (status: number, body: string): string => {
  let m = body;
  try {
    const d = JSON.parse(body) as {message?: unknown};
    m =
      typeof d.message === 'string'
        ? d.message
        : JSON.stringify(d.message ?? d);
  } catch {
    // not JSON: keep the text
  }
  if (status === 401) {
    return 'HTTP 401: API key rejected. Check your Mistral key.';
  }
  return `HTTP ${status}: ${m.slice(0, 200)}`;
};

// 75 → "01:15"; 3725 → "1:02:05"
export const clock = (sec: number): string => {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0
    ? `${h}:${pad2(m)}:${pad2(s % 60)}`
    : `${pad2(m)}:${pad2(s % 60)}`;
};

// DJI names carry the start: "TX01_MIC051_20261119_142701_edit" → 2026-11-19 14:27:01
export const recordedAt = (name: string): Date | null => {
  const m = /(20\d\d)(\d\d)(\d\d)_(\d\d)(\d\d)(\d\d)/.exec(name);
  if (m === null) {
    return null;
  }
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  return Number.isNaN(d.getTime()) ? null : d;
};

export const SECTION_S = 300; // one "## mm:ss" heading every 5 minutes

// Voxtral reads ~55 min at most per request (65 536 tokens; 30 min ≈ 33 000,
// cut seen at 60 min): longer recordings go in parts of at most 40 min, so a
// DJI file of 30.5 min goes whole. Glued back here.
export const PART_MAX_S = 40 * 60;

// The parts' answers as one, the minutes running on. Speakers are numbered
// again by Voxtral in each part: segments keep their part number.
// 1.6: Voxtral is priced in dollars; the window shows euros. A rough rate,
// for the estimates only (what Mistral bills is in the journal).
export const EUR_PER_USD = 0.86;

// 1.6: Voxtral sometimes loops: one short sentence again and again (19 Nov:
// 2,734 × "I'm not sure." from 20:08), with times past the audio's end. The
// first segment of such a run, or the first one starting after the end:
// its index, or null when the answer looks sound.
export const LOOP_RUN = 10;
export const findLoop = (
  segments: readonly Segment[],
  seconds: number, // the audio sent, in seconds
): number | null => {
  const norm = (x: string): string =>
    x
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  let runStart = 0;
  for (let i = 0; i < segments.length; i++) {
    if (seconds > 0 && segments[i].start > seconds + 5) {
      return i - runStart + 1 >= LOOP_RUN &&
        norm(segments[i].text) === norm(segments[runStart].text)
        ? runStart
        : i;
    }
    if (i > 0 && norm(segments[i].text) !== norm(segments[runStart].text)) {
      runStart = i;
    }
    if (i - runStart + 1 >= LOOP_RUN && norm(segments[i].text) !== '') {
      return runStart;
    }
  }
  return null;
};

// The answer cut before segment i (its text rebuilt from the segments kept).
export const cutTranscription = (
  tr: Transcription,
  i: number,
): Transcription => {
  const segments = tr.segments.slice(0, i);
  return {
    ...tr,
    segments,
    text: segments.map(sg => sg.text.trim()).join(' '),
  };
};

// A head, then the answer for the audio from `at` seconds on.
export const joinTail = (
  head: Transcription,
  tail: Transcription,
  at: number,
): Transcription => ({
  text: `${head.text.trim()} ${tail.text.trim()}`.trim(),
  segments: [
    ...head.segments,
    ...tail.segments.map(sg => ({
      ...sg,
      start: sg.start + at,
      end: sg.end + at,
    })),
  ],
  language: head.language ?? tail.language,
  seconds:
    head.seconds !== null && tail.seconds !== null
      ? head.seconds + tail.seconds
      : head.seconds,
});

export const stitchParts = (
  parts: ReadonlyArray<{tr: Transcription; offset: number}>,
): Transcription => {
  if (parts.length === 1) {
    return parts[0].tr;
  }
  const segments: Segment[] = [];
  parts.forEach(({tr, offset}, k) => {
    for (const sg of tr.segments) {
      segments.push({
        ...sg,
        start: sg.start + offset,
        end: sg.end + offset,
        part: k + 1,
      });
    }
  });
  const secs = parts.map(x => x.tr.seconds);
  return {
    text: parts.map(x => x.tr.text.trim()).join('\n\n'),
    segments,
    language: parts.find(x => x.tr.language !== null)?.tr.language ?? null,
    seconds: secs.every(x => x !== null)
      ? secs.reduce((a, b) => (a ?? 0) + (b ?? 0), 0)
      : null,
  };
};

// 1.5: the real names, when the linked note named the speakers (map key:
// the internal id "speaker_1").
export const speakerName = (
  id: string,
  speakers?: Record<string, string>,
): string => speakers?.[id] ?? id.replace(/^speaker_(\d+)$/, 'Speaker $1');

// The transcript file: front matter, then a "## mm:ss" heading every
// `sectionS` seconds (0: none); in each, one paragraph per speaker turn (or
// per pause when there is no speaker), starting with its time. A recording
// sent in parts says where each part starts: its speakers are numbered again.
export type AudioHeadings = 'time' | 'speaker' | 'topics' | 'none';
export type Topic = {at: number; title: string}; // seconds from the start

// 1.8.3: Mistral writes a heading with nothing under it ("### Decisions"
// when nothing was decided): it goes.
export const dropEmptyHeadings = (md: string): string => {
  const lines = md.trim().split('\n');
  const level = (l: string): number => /^(#{1,6})\s/.exec(l)?.[1].length ?? 0;
  const keep = lines.filter((l, i) => {
    const lv = level(l);
    if (lv === 0) {
      return true;
    }
    for (let j = i + 1; j < lines.length; j++) {
      const lj = level(lines[j]);
      if (lj > 0 && lj <= lv) {
        return false; // the next heading of its level: nothing under it
      }
      if (lj === 0 && lines[j].trim() !== '') {
        return true;
      }
      if (lj > lv) {
        return true; // a sub-heading: kept with it (dropped on its own if empty)
      }
    }
    return false;
  });
  return keep
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

export const transcriptMd = (o: {
  name: string; // the title
  sources: readonly string[]; // the recording's files
  model: string;
  tr: Transcription;
  recorded: Date | null;
  durationS: number | null;
  audioFile?: string; // the compressed audio kept (path shown)
  exportedAt?: string;
  sectionS?: number;
  // 1.3: where the headings go (default: every sectionS seconds)
  headings?: AudioHeadings;
  topics?: readonly Topic[]; // Mistral's topics (headings = 'topics')
  overview?: string; // what the user's prompt asked Mistral for, under the title
  speakers?: Record<string, string>; // 1.5: real names from the linked note
  note?: string; // 1.6: the linked handwritten page ("Weekly team · p. 3")
}): string => {
  const {tr} = o;
  const topics = [...(o.topics ?? [])].sort((a, b) => a.at - b.at);
  const mode: AudioHeadings =
    o.headings === 'topics' && topics.length === 0
      ? 'time' // no topics yet: by time
      : o.headings === 'speaker' && tr.segments.every(sg => sg.speaker === null)
      ? 'time' // speakers not told apart
      : o.headings ?? 'time';
  const sectionS = mode === 'time' ? o.sectionS ?? SECTION_S : 0;
  const topicOf = (at: number): number => {
    let k = 0;
    topics.forEach((tp, i) => {
      if (tp.at <= at + 0.5) {
        k = i;
      }
    });
    return k;
  };
  // Speakers are numbered again in each part: the most in one part.
  const perPart = new Map<number, Set<string>>();
  for (const sg of tr.segments) {
    if (sg.speaker !== null) {
      const k = sg.part ?? 1;
      perPart.set(k, (perPart.get(k) ?? new Set()).add(sg.speaker));
    }
  }
  const speakers = {
    size: Math.max(0, ...[...perPart.values()].map(x => x.size)),
  };
  const parts = new Set(tr.segments.map(sg => sg.part ?? 1)).size;
  const d = o.recorded;
  const q = (v: string): string => `"${v.replace(/"/g, "'")}"`;
  const front = [
    '---',
    `title: ${q(o.name)}`,
    'source: Audio',
    o.sources.length === 1
      ? `recording: ${q(o.sources[0])}`
      : `recording: [${o.sources.map(q).join(', ')}]`,
    ...(d
      ? [
          `recorded: ${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(
            d.getDate(),
          )} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`,
        ]
      : []),
    ...(o.note !== undefined ? [`note: ${q(o.note)}`] : []),
    ...(o.durationS !== null ? [`duration: "${clock(o.durationS)}"`] : []),
    ...(parts > 1 ? [`parts: ${parts}`] : []),
    `transcription_engine: ${o.model}`,
    ...(tr.language ? [`language: ${tr.language}`] : []),
    ...(speakers.size > 0 ? [`speakers: ${speakers.size}`] : []),
    ...(o.audioFile ? [`audio: ${q(o.audioFile)}`] : []),
    ...(o.exportedAt ? [`exported_at: ${o.exportedAt}`] : []),
    '---',
    '',
    `# ${o.name}`,
    '',
  ];
  if (tr.segments.length === 0) {
    return [...front, tr.text.trim(), ''].join('\n');
  }
  type Turn = {
    section: number;
    part: number;
    speaker: string | null;
    at: number;
    parts: string[];
  };
  const turns: Turn[] = [];
  let lastEnd = 0;
  for (const sg of tr.segments) {
    const section =
      mode === 'topics'
        ? topicOf(sg.start)
        : sectionS > 0
        ? Math.floor(sg.start / sectionS)
        : 0;
    const part = sg.part ?? 1;
    const cur = turns[turns.length - 1];
    if (
      cur === undefined ||
      cur.section !== section ||
      cur.part !== part ||
      cur.speaker !== sg.speaker ||
      (sg.speaker === null && sg.start - lastEnd >= 2)
    ) {
      turns.push({section, part, speaker: sg.speaker, at: sg.start, parts: []});
    }
    const t = sg.text.trim();
    if (t !== '') {
      turns[turns.length - 1].parts.push(t);
    }
    lastEnd = sg.end;
  }
  const body: string[] = [];
  const overview = dropEmptyHeadings(o.overview ?? '');
  if (overview !== '') {
    body.push('## Overview', '', overview, '');
    // no heading would follow: the transcript gets one of its own
    if (mode === 'none' || (mode === 'time' && sectionS <= 0)) {
      body.push('## Transcript', '');
    }
  }
  let section = -1;
  let part = 1;
  for (const t of turns) {
    if (mode === 'time' && sectionS > 0 && t.section !== section) {
      section = t.section;
      body.push(`## ${clock(section * sectionS)}`, '');
    } else if (mode === 'topics' && t.section !== section) {
      section = t.section;
      const tp = topics[section];
      body.push(`## ${clock(Math.min(tp.at, t.at))} · ${tp.title}`, '');
    } else if (mode === 'speaker' && t.parts.length > 0) {
      body.push(
        `## ${clock(t.at)} · ${
          t.speaker ? speakerName(t.speaker, o.speakers) : 'Speaker ?'
        }`,
        '',
      );
    }
    if (t.part !== part) {
      part = t.part;
      body.push(
        `*Part ${part} starts at ${clock(
          t.at,
        )}: its speakers are numbered again.*`,
        '',
      );
    }
    if (t.parts.length > 0) {
      // 1.3: one line per Voxtral segment (Build the .md decides how they show)
      if (mode === 'speaker') {
        body.push(t.parts.join('\n'), '');
      } else {
        const who = t.speaker
          ? `**${speakerName(t.speaker, o.speakers)}** `
          : '';
        body.push(`${who}(${clock(t.at)}): ${t.parts.join('\n')}`, '');
      }
    }
  }
  return [...front, ...body].join('\n');
};

// ---- 1.3: topics by Mistral --------------------------------------------------

export const TOPICS_MODEL = 'mistral-medium-latest';
// Medium, Nov 2026: 0.4 $ per million tokens in, 2 $ out (≈ € here)
export const TOPICS_EUR_PER_MTOK_IN = 0.4;

export const DEFAULT_TOPICS_PROMPT =
  'Find the topics of this recording, in order: a short title (at most 6 words, in the language spoken) and the time it starts.';

// The transcript as the model reads it: one line per speaker turn.
export const transcriptLines = (
  tr: Transcription,
  speakers?: Record<string, string>,
): string => {
  const out: string[] = [];
  let cur: {at: number; who: string; part: number; text: string[]} | null =
    null;
  const flush = (): void => {
    if (cur !== null) {
      out.push(
        `[${clock(cur.at)}]${cur.who ? ` ${cur.who}:` : ''} ${cur.text.join(
          ' ',
        )}`,
      );
    }
  };
  for (const sg of tr.segments) {
    const who = sg.speaker ? speakerName(sg.speaker, speakers) : '';
    const part = sg.part ?? 1;
    // a new line at each speaker or part, and at least every 30 s, so that
    // Mistral can time a topic even when one person speaks
    if (
      cur === null ||
      cur.who !== who ||
      cur.part !== part ||
      sg.start - cur.at >= 30
    ) {
      flush();
      cur = {at: sg.start, who, part, text: []};
    }
    cur.text.push(sg.text.trim());
  }
  flush();
  return out.join('\n');
};

// The request: the plugin's rules, then the user's own prompt (it may ask
// for an overview, decisions, action items…), which goes into "overview".
// 1.5: noteCtx is the stamped page of the linked handwritten note (title,
// participants, agenda) — its real names go into "speakers".
export const topicsRequest = (
  tr: Transcription,
  userPrompt: string,
  noteCtx?: string,
  speakers?: Record<string, string>,
): {system: string; text: string} => ({
  system: [
    'You structure the transcript of a recording (a meeting, a talk, a course).',
    'Each line starts with its time [mm:ss] or [h:mm:ss], then the speaker.',
    'Answer with JSON only: {"topics": [{"at": "mm:ss", "title": "..."}], "overview": "...", "speakers": {"Speaker 1": "real name"}}.',
    '"topics": in order, each "at" being the time of the line where the topic starts; the first topic starts at the first line. Between 2 and 20 topics, depending on the length.',
    '"overview": Markdown, only what the instructions below ask for (an overview, a summary, decisions, action items…); an empty string if they ask for nothing of the kind.',
    '"speakers": the real name of each speaker as named in the transcript lines, or "" when unknown. Omit the key entirely when there are no speakers.',
    'Write in the language spoken in the recording.',
    ...(noteCtx !== undefined && noteCtx.trim() !== ''
      ? [
          '',
          'A handwritten note was taken at the start of this recording (its first page: title, participants, agenda):',
          '--- NOTE ---',
          noteCtx.trim(),
          '--- END NOTE ---',
          "Take the speakers' real names from the note; do not invent any. Do not copy the note into the answer.",
        ]
      : []),
    '',
    'Instructions:',
    userPrompt.trim() || DEFAULT_TOPICS_PROMPT,
  ].join('\n'),
  text: transcriptLines(tr, speakers),
});

const seconds = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) {
    return v;
  }
  const m =
    typeof v === 'string'
      ? /^\s*\[?(?:(\d+):)?(\d{1,2}):(\d{2})\]?\s*$/.exec(v) // "[12:40]" too
      : null;
  return m === null
    ? null
    : Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
};

// "Speaker 1" / "speaker_1" / "1" → the internal id "speaker_1".
export const normSpeakerKey = (k: string): string | null => {
  const m = /^(?:speaker[ _]?)?(\d+)$/i.exec(k.trim());
  return m === null ? null : `speaker_${m[1]}`;
};

// The model's answer, or null when it is not one. 1.5: "speakers" too —
// the real names of the speakers, from the linked note when there is one.
export const parseTopics = (
  text: string,
): {
  topics: Topic[];
  overview: string;
  speakers?: Record<string, string>;
} | null => {
  const body = text
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/, '');
  let o: unknown;
  try {
    o = JSON.parse(body);
  } catch {
    return null;
  }
  const r = o as {topics?: unknown; overview?: unknown; speakers?: unknown};
  if (!Array.isArray(r?.topics)) {
    return null;
  }
  const topics = (r.topics as Array<{at?: unknown; title?: unknown}>)
    .map(x => ({
      at: seconds(x?.at),
      title: typeof x?.title === 'string' ? x.title.trim() : '',
    }))
    .filter((x): x is Topic => x.at !== null && x.title !== '')
    .map(x => ({at: x.at, title: x.title.replace(/\s+/g, ' ').slice(0, 80)}))
    .sort((a, b) => a.at - b.at);
  if (topics.length === 0) {
    return null;
  }
  let speakers: Record<string, string> | undefined;
  if (r.speakers !== null && typeof r.speakers === 'object') {
    const map: Record<string, string> = {};
    for (const [k, v] of Object.entries(
      r.speakers as Record<string, unknown>,
    )) {
      const key = normSpeakerKey(k);
      if (key !== null && typeof v === 'string' && v.trim() !== '') {
        map[key] = v.trim().slice(0, 60);
      }
    }
    if (Object.keys(map).length > 0) {
      speakers = map;
    }
  }
  return {
    topics,
    overview: typeof r.overview === 'string' ? r.overview.trim() : '',
    ...(speakers !== undefined ? {speakers} : {}),
  };
};

// 1.7: speakers renamed in a transcript corrected by hand: their labels
// ("**Alice** (00:12): …", "## 03:12 · Alice") change, names swapped at
// once (Alice ↔ Karim) included. `names`: old name → new name.
export const renameSpeakerLabels = (
  md: string,
  names: Readonly<Record<string, string>>,
): string => {
  const pairs = Object.entries(names).filter(([a, b]) => a !== b && a !== '');
  if (pairs.length === 0) {
    return md;
  }
  const esc = (x: string): string => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let out = md;
  // through placeholders, so a swap does not rename twice
  pairs.forEach(([a], i) => {
    out = out
      .replace(
        new RegExp(`\\*\\*${esc(a)}\\*\\* \\(`, 'g'),
        `**\u0000${i}\u0000** (`,
      )
      .replace(
        new RegExp(`^(## \\d+:\\d{2}(?::\\d{2})? · )${esc(a)}$`, 'gm'),
        `$1\u0000${i}\u0000`,
      );
  });
  pairs.forEach(([, b], i) => {
    out = out.split(`\u0000${i}\u0000`).join(b);
  });
  return out;
};

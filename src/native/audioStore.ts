// SuperIndex 1.1: what the plugin remembers of the recordings, in its
// private folder (audio.json). A source file is known by its path, size and
// date: ignored, prepared (its .aac ready) or transcribed. Never sent twice.
import {pluginDir, readStateJson, stateBackup, writeTextAtomic} from './fs';
import {makeWriteQueue} from '../core/util/writeQueue';

export type AudioSource = {
  path: string;
  name: string;
  size: number;
  mtime: number;
};

export type AudioRec = {
  id: string; // the first source's path
  stem: string; // "2026-11-19_1427"
  sources: AudioSource[];
  start: number | null; // ms, from the DJI name
  seconds: number | null;
  upload: string; // the file sent to Voxtral (.aac, or the source as it is)
  kept: string | null; // the audio kept on the SD card
  state: 'prepared' | 'done' | 'failed';
  preparedAt: number;
  md?: string; // the transcript written
  doneAt?: number;
  error?: string;
  usd?: number;
  // 1.5: link to the handwritten note taken at the same time (its stamped
  // page feeds the topics call: title, participants, agenda, speaker names)
  linkNote?: boolean;
  note?: string | null; // the chosen .note
  notePage?: number | null; // 0-based, the stamped page
};

export type AudioState = {
  ignored: Record<string, true>; // source key → ignored
  recs: Record<string, AudioRec>;
  // 1.5: by recording stem, the handwritten note to link (chosen in the
  // recordings list, before or after the preparation)
  links?: Record<string, {note: string; notePage: number}>;
};

export const sourceKey = (f: AudioSource): string =>
  `${f.path}|${f.size}|${Math.round(f.mtime / 1000)}`;

const file = async (): Promise<string | null> => {
  const d = await pluginDir();
  return d === null ? null : `${d}/audio.json`;
};

export const readAudioState = async (): Promise<AudioState> => {
  const f = await file();
  // unreadable: throws, so no recording is sent to Voxtral again
  const o = ((f === null
    ? null
    : await readStateJson(f, stateBackup('audio.json'))) ??
    {}) as Partial<AudioState>;
  return {ignored: o.ignored ?? {}, recs: o.recs ?? {}, links: o.links ?? {}};
};

const queue = makeWriteQueue();

// Read, change, write, one at a time.
export const updateAudioState = (
  fn: (st: AudioState) => void,
): Promise<AudioState> =>
  queue(async () => {
    const st = await readAudioState();
    fn(st);
    const f = await file();
    if (f !== null) {
      await writeTextAtomic(f, JSON.stringify(st));
    }
    return st;
  });

// Every source file already handled (prepared, transcribed or ignored).
export const knownKeys = (st: AudioState): Set<string> => {
  const out = new Set(Object.keys(st.ignored));
  for (const r of Object.values(st.recs)) {
    if (r.state !== 'failed' || r.upload !== '') {
      r.sources.forEach(sf => out.add(sourceKey(sf)));
    }
  }
  return out;
};

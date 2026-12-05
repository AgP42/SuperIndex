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
  deleted?: boolean; // 1.6: its transcript deleted by the user (never redone)
  silent?: boolean; // 1.6.1: Voxtral heard nothing (never sent again)
};

// 1.5: the handwritten page taken at the same time as a recording (its
// stamp within 15 min); it feeds the topics call (title, participants,
// agenda, the speakers' names). 1.6: found by Do all when it is the only
// one, and followed by its PAGEID when the page moves to another note.
export type AudioLink = {
  note: string; // the .note
  notePage: number; // 0-based
  pageId?: string; // the page's PAGEID (follows it from note to note)
  auto?: boolean; // linked by Do all, not chosen by the user
};

// 1.6: why a recording waits for the user in the recordings list.
// several: more than one stamped page near it; none: no stamped page;
// lost: its linked page was not found any more; loop: Voxtral repeated
// itself twice, some text is missing.
export type AudioCheck = 'several' | 'none' | 'lost' | 'loop';

export type AudioState = {
  ignored: Record<string, true>; // source key → ignored
  recs: Record<string, AudioRec>;
  // by recording stem
  links?: Record<string, AudioLink>;
  checks?: Record<string, AudioCheck>; // 1.6
  // 1.7: where each transcript's copy is in the export (it moves with its
  // linked note)
  copies?: Record<string, string>;
  // 1.12.3: the recordings made before the links by themselves were looked
  // at once
  relinked?: boolean;
  // 1.12.3: recordings the user unlinked by hand: never linked by itself
  unlinked?: Record<string, true>;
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
  // 1.12.4: every field kept (unlinked and relinked were lost at each write)
  return {
    ...o,
    ignored: o.ignored ?? {},
    recs: o.recs ?? {},
    links: o.links ?? {},
    checks: o.checks ?? {},
    copies: o.copies ?? {},
  };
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

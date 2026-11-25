// Pure: the parts of one meeting. The DJI Mic cuts a recording every 30
// minutes: each part's name carries its start, and the next part starts
// when the previous one ends. The parts may sit in different folders (the
// DJI Mic makes one per part): only the times and the transmitter count. Those parts (3 at most, 1 h 30) become one
// recording, compressed into one .aac and transcribed as one.
import {recordedAt} from './voxtral';

export type AudioFile = {
  path: string;
  name: string;
  size: number;
  mtime: number;
  seconds: number | null; // known for a .wav (its header)
};

export type AudioGroup = {
  id: string; // the first part's path
  files: AudioFile[];
  start: Date | null; // the first part's start, from its name
  seconds: number | null; // in all, when every part's length is known
};

export const MAX_PARTS = 3;
const GAP_S = 15; // the next part starts at most this long after the end

// "TX01" in "TX01_MIC051_20261119_142701.wav": the transmitter (a DJI Mic
// with two records two tracks of the same time, never one after the other).
const transmitter = (name: string): string =>
  /^(TX\d+)_/i.exec(name)?.[1] ?? '';

export const groupParts = (files: readonly AudioFile[]): AudioGroup[] => {
  const dated = files
    .map(f => ({f, start: recordedAt(f.name)}))
    .sort(
      (a, b) =>
        (a.start?.getTime() ?? a.f.mtime) - (b.start?.getTime() ?? b.f.mtime) ||
        a.f.name.localeCompare(b.f.name),
    );
  const out: AudioGroup[] = [];
  for (const {f, start} of dated) {
    const last = out[out.length - 1];
    const prev = last?.files[last.files.length - 1];
    const prevStart = prev ? recordedAt(prev.name) : null;
    const follows =
      last !== undefined &&
      prev !== undefined &&
      last.files.length < MAX_PARTS &&
      transmitter(prev.name) === transmitter(f.name) &&
      start !== null &&
      prevStart !== null &&
      prev.seconds !== null &&
      Math.abs((start.getTime() - prevStart.getTime()) / 1000 - prev.seconds) <=
        GAP_S;
    if (follows && last !== undefined) {
      last.files.push(f);
      last.seconds =
        last.seconds !== null && f.seconds !== null
          ? last.seconds + f.seconds
          : null;
    } else {
      out.push({id: f.path, files: [f], start, seconds: f.seconds});
    }
  }
  return out;
};

// "2026-11-19_1427": the name of the recording's files.
export const groupStem = (g: AudioGroup): string => {
  const d = g.start ?? new Date(g.files[0]?.mtime ?? 0);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(
    d.getHours(),
  )}${p(d.getMinutes())}`;
};

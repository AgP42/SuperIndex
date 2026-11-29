// Pure: a recording's data as the plugin keeps it (SuperIndex 1.3), and the
// upgrade of a recording transcribed before 1.3.
import {parseMdModel} from '../export/mdBuild';
import type {Topic} from './voxtral';

export type AudioData = {
  md: string;
  title: string;
  // s: start (s, rounded), t: text; e: end, sp: speaker, pt: part (1.3)
  segments: Array<{
    s: number;
    t: string;
    e?: number;
    sp?: string | null;
    pt?: number;
  }>;
  doc?: {
    sources: string[];
    model: string;
    recorded: number | null; // ms
    durationS: number | null;
    audioFile?: string;
    exportedAt: string;
    language: string | null;
    seconds: number | null;
  };
  topics?: Topic[];
  overview?: string;
  // 1.5: the speakers' real names (from the linked note), key "speaker_1";
  // speakersOk: the user confirmed them (shown in the .md as they are)
  speakers?: Record<string, string>;
  speakersOk?: boolean;
  // 1.7: the .md as the user corrected it in the reader: written as it is,
  // never built again (rebuild, topics, rules)
  edited?: string;
};

// A recording transcribed before 1.3: its header and its speakers taken
// from its .md (the turn "**Speaker 2** (03:12):" gives each segment from
// 03:12 on its speaker), its parts from the "*Part N starts at …*" lines.
export const upgradeData = (d: AudioData, mdText: string): AudioData => {
  const m = parseMdModel(mdText);
  const f = Object.fromEntries(
    m.front.map(([k, v]) => [k, v.replace(/^"(.*)"$/, '$1')]),
  );
  const t = (v: string): number => {
    const x = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(v.trim());
    return x === null
      ? 0
      : Number(x[1] ?? 0) * 3600 + Number(x[2]) * 60 + Number(x[3]);
  };
  const turns: Array<{at: number; sp: string | null}> = [];
  const parts: Array<{at: number; pt: number}> = [];
  for (const l of mdText.split('\n')) {
    const a = /^\*\*Speaker (\d+)\*\* \(([\d:]+)\):/.exec(l);
    if (a !== null) {
      turns.push({at: t(a[2]), sp: `speaker_${a[1]}`});
      continue;
    }
    const b = /^\(([\d:]+)\):/.exec(l);
    if (b !== null) {
      turns.push({at: t(b[1]), sp: null});
    }
    const c = /^\*Part (\d+) starts at ([\d:]*\d)/.exec(l);
    if (c !== null) {
      parts.push({at: t(c[2]), pt: Number(c[1])});
    }
  }
  const last = <T extends {at: number}>(xs: T[], at: number): T | undefined =>
    xs.filter(x => x.at <= at + 0.5).pop();
  const rec = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(
    f.recorded ?? '',
  );
  return {
    ...d,
    segments: d.segments.map(x => ({
      ...x,
      sp: x.sp !== undefined ? x.sp : last(turns, x.s)?.sp ?? null,
      ...(x.pt === undefined && parts.length > 0
        ? {pt: last(parts, x.s)?.pt ?? 1}
        : {}),
    })),
    doc: d.doc ?? {
      sources: (f.recording ?? '')
        .replace(/^\[|\]$/g, '')
        .split(/",\s*"/)
        .map(x => x.replace(/^"|"$/g, ''))
        .filter(Boolean),
      model: f.transcription_engine ?? '',
      recorded:
        rec === null
          ? null
          : new Date(+rec[1], +rec[2] - 1, +rec[3], +rec[4], +rec[5]).getTime(),
      durationS: f.duration ? t(f.duration) : null,
      ...(f.audio ? {audioFile: f.audio} : {}),
      exportedAt: f.exported_at ?? '',
      language: f.language ?? null,
      seconds: null,
    },
  };
};

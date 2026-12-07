// SuperIndex 1.13: Settings → Manage transcripts → Recordings. Every
// recording the plugin knows, with its audio kept (the .aac on the SD card,
// or the one in the plugin's folder) and what can be done with it:
// transcribe again from that audio, delete the audio only, delete it for
// good. Below, the audio files of the plugin's folders that no recording
// uses any more. Never an original from the mic.
import {listDirNative, pluginDir} from './fs';
import {overlayModule} from './overlayModule';
import {USER_DIR, type Settings} from './settings';
import {findSdCard} from './sdCopy';
import {journal} from './journal';
import {
  readAudioState,
  updateAudioState,
  type AudioCheck,
  type AudioRec,
} from './audioStore';
import {SD_AUDIO, deleteTranscript, forgetRecording} from './audio';
import {noteName} from '../core/export/naming';
import {isRunning} from './exportJob';
import {AUDIO_MODELS, EUR_PER_USD, audioModelId} from '../core/audio/voxtral';

const mod = overlayModule;

export type StoredState =
  | 'transcribed'
  | 'nothing heard'
  | 'failed'
  | 'to transcribe'
  | 'deleted';

export type StoredRec = {
  stem: string;
  seconds: number | null;
  state: StoredState;
  error?: string;
  note: string | null; // the linked note's name
  audio: string | null; // the audio kept by the plugin, when still there
  audioBytes: number;
  md: string | null;
  rec: AudioRec; // 1.13.2: the record itself (the recording's sheet)
  check: AudioCheck | null; // why it waits for the user, if it does
};

export type StrayAudio = {path: string; bytes: number};

export type StoredAudio = {
  recs: StoredRec[];
  stray: StrayAudio[]; // audio files of the plugin no recording uses
  bytes: number; // all the audio kept by the plugin
  sd: string | null;
};

const AUDIO_EXT = /\.(aac|m4a|mp3|wav|ogg|flac|opus|mp4)$/i;

const stateOf = (r: AudioRec): StoredState =>
  r.deleted === true
    ? 'deleted'
    : r.silent === true
    ? 'nothing heard'
    : r.state === 'done'
    ? 'transcribed'
    : r.state === 'failed'
    ? 'failed'
    : 'to transcribe';

// The audio files the plugin made: in SD card/SuperIndex-Audio/<month>/ and
// in its own audio folder (path → size).
const pluginAudio = async (
  sd: string | null,
  priv: string,
): Promise<Map<string, number>> => {
  const out = new Map<string, number>();
  const take = async (dir: string, depth: number): Promise<void> => {
    const l = await listDirNative(dir);
    for (const e of l ?? []) {
      const p = `${dir}/${e.name}`;
      if (e.isDir && depth > 0) {
        await take(p, depth - 1);
      } else if (!e.isDir && AUDIO_EXT.test(e.name)) {
        out.set(p, e.size ?? 0);
      }
    }
  };
  if (sd !== null) {
    await take(`${sd}/${SD_AUDIO}`, 1);
  }
  await take(`${priv}/audio`, 0);
  return out;
};

// The plugin's own copy of a recording's audio (never a source file).
const ownAudio = (r: AudioRec, priv: string): string[] =>
  [r.kept, r.upload].filter(
    (p, i, a): p is string =>
      p !== null &&
      p !== '' &&
      a.indexOf(p) === i &&
      (p.includes(`/${SD_AUDIO}/`) || p.startsWith(`${priv}/audio/`)) &&
      !r.sources.some(f => f.path === p),
  );

export const listStoredAudio = async (): Promise<StoredAudio> => {
  const st = await readAudioState();
  const priv = (await pluginDir()) ?? USER_DIR;
  const sd = await findSdCard().catch(() => null);
  const files = await pluginAudio(sd, priv);
  const used = new Set<string>();
  const names = new Set<string>(); // the mic files' names: never stray
  const recs: StoredRec[] = Object.values(st.recs)
    .sort((a, b) => (b.start ?? b.preparedAt) - (a.start ?? a.preparedAt))
    .map(r => {
      const own = ownAudio(r, priv);
      own.forEach(p => used.add(p));
      // "keep .aac and originals": the originals copied next to its .aac
      // (whatever is left of the record: they may be the last copy)
      r.sources.forEach(f => names.add(f.name));
      const audio = own.find(p => files.has(p)) ?? null;
      const l = st.links?.[r.stem];
      return {
        stem: r.stem,
        seconds: r.seconds,
        state: stateOf(r),
        ...(r.error !== undefined ? {error: r.error} : {}),
        note: l !== undefined ? noteName(l.note) : null,
        audio,
        audioBytes: audio !== null ? files.get(audio) ?? 0 : 0,
        md: r.md ?? null,
        rec: r,
        check: st.checks?.[r.stem] ?? null,
      };
    });
  const stray = [...files.entries()]
    .filter(
      ([p]) => !used.has(p) && !names.has(p.slice(p.lastIndexOf('/') + 1)),
    )
    .map(([path, bytes]) => ({path, bytes}))
    .sort((a, b) => a.path.localeCompare(b.path));
  let bytes = 0;
  files.forEach(n => (bytes += n));
  return {recs, stray, bytes, sd};
};

// What Voxtral costs for this length with the model chosen (€, or null).
export const audioCostEur = (
  s: Settings,
  seconds: number | null,
): number | null => {
  const id = audioModelId(s.audioModel, s.audioCustom);
  const spec = Object.values(AUDIO_MODELS).find(x => x.id === id);
  return spec === undefined || seconds === null
    ? null
    : (seconds / 60) * spec.usdPerMin * EUR_PER_USD;
};

// Do all writes the recordings' records and files while it runs.
const notRunning = (): void => {
  if (isRunning()) {
    throw new Error('an export is running: try again when it is over');
  }
};

const del = async (p: string): Promise<void> => {
  const r = await mod()
    ?.deleteFile?.(p)
    .catch(() => null);
  if (r?.success !== true) {
    throw new Error(`could not delete ${p.slice(p.lastIndexOf('/') + 1)}`);
  }
};

const recOf = async (stem: string): Promise<AudioRec> => {
  const r = Object.values((await readAudioState()).recs).find(
    x => x.stem === stem,
  );
  if (r === undefined) {
    throw new Error('this recording is not known');
  }
  return r;
};

// Its audio sent to Voxtral once more by the next Do all (paid): a
// transcript there is deleted first; a recording deleted, silent or failed
// is handed back to Do all. Its link to a note stays.
export const transcribeAgain = async (
  s: Settings,
  stem: string,
): Promise<void> => {
  notRunning();
  const r = await recOf(stem);
  const ex = await mod()
    ?.fileExists?.(r.upload)
    .catch(() => null);
  if (r.upload === '' || ex?.exists !== true) {
    throw new Error('its audio is gone: it cannot be transcribed again');
  }
  if (r.md !== undefined) {
    await deleteTranscript(s, stem, 'again');
    return;
  }
  await updateAudioState(a => {
    const cur = a.recs[r.id] ?? r;
    a.recs[r.id] = {
      ...cur,
      state: 'prepared',
      deleted: undefined,
      silent: undefined,
      error: undefined,
      doneAt: undefined,
    };
  });
  await journal(
    `=== Audio · ${stem}: transcribed again by the next Do all`,
    true,
  ).catch(() => undefined);
};

// 1.13.2: its audio kept by the plugin is on the device (the sheet of the
// floating window asks; Settings knows it from listStoredAudio).
export const hasOwnAudio = async (r: AudioRec): Promise<boolean> => {
  const priv = (await pluginDir()) ?? USER_DIR;
  for (const p of ownAudio(r, priv)) {
    const ex = await mod()
      ?.fileExists?.(p)
      .catch(() => null);
    if (ex?.exists === true) {
      return true;
    }
  }
  return false;
};

// Its audio kept by the plugin goes; its transcript stays. It can no longer
// be transcribed again.
export const deleteAudioOnly = async (stem: string): Promise<void> => {
  notRunning();
  const r = await recOf(stem);
  const priv = (await pluginDir()) ?? USER_DIR;
  const own = ownAudio(r, priv);
  // nothing of the plugin's to delete (sent as the mic's file, or gone):
  // nothing changes
  if (!(await hasOwnAudio(r))) {
    throw new Error('the plugin keeps no audio of it');
  }
  await updateAudioState(a => {
    const cur = a.recs[r.id] ?? r;
    // a recording waiting for Voxtral has nothing left to send: dropped
    a.recs[r.id] =
      cur.state === 'done'
        ? {...cur, kept: null}
        : {...cur, state: 'done', deleted: true, kept: null};
  });
  for (const p of own) {
    const ex = await mod()
      ?.fileExists?.(p)
      .catch(() => null);
    if (ex?.exists === true) {
      await del(p);
    }
  }
  await journal(`=== Audio · ${stem}: its audio deleted`, true).catch(
    () => undefined,
  );
};

export const forgetRecordingNow = async (
  s: Settings,
  stem: string,
): Promise<void> => {
  notRunning();
  await forgetRecording(s, stem);
};

// An audio file of the plugin's folders that no recording uses.
export const deleteStray = async (path: string): Promise<void> => {
  notRunning(); // a recording being prepared is not in the records yet
  const now = await listStoredAudio();
  if (!now.stray.some(x => x.path === path)) {
    throw new Error('this file is used by a recording');
  }
  await del(path);
  await journal(`=== Audio · unused audio deleted: ${path}`, true).catch(
    () => undefined,
  );
};

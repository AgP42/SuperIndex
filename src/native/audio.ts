// SuperIndex 1.1: the audio branch. Recordings found (folders, the DJI Mic
// on USB) → prepared (the parts of one meeting compressed into one .aac,
// kept on the SD card) → transcribed by Mistral Voxtral in parts of 40 min
// at most → <export folder>/Audio/<YYYY-MM>/<stem>_Voxtral.md. Each step is
// in the journal. Nothing is sent twice: audio.json remembers every file.
import {tabletTextPath} from '../core/export/tabletText';
import {listDirNative, pluginDir, readStateJson, writeTextAtomic} from './fs';
import {overlayModule} from './overlayModule';
import {USER_DIR, type Settings} from './settings';
import {
  ensureInternetPermission,
  getApiKey,
  readGlossary,
} from './mistralNative';
import {journal} from './journal';
import {StoppedError, findSdCard} from './sdCopy';
import {
  knownKeys,
  readAudioState,
  sourceKey,
  updateAudioState,
  type AudioRec,
  type AudioSource,
} from './audioStore';
import {linkByItself, setAudioCheck} from './noteLinks';
import {
  AUDIO_MODELS,
  PART_MAX_S,
  audioModelId,
  EUR_PER_USD,
  clock,
  cutTranscription,
  errorText,
  findLoop,
  glossaryTerms,
  joinTail,
  parseTranscription,
  stitchParts,
  transcriptionFields,
  type Transcription,
} from '../core/audio/voxtral';
import {groupParts, groupStem, type AudioGroup} from '../core/audio/group';
import {parseWavHeader} from '../core/audio/wav';
import {splitVolumes} from '../core/export/volumes';
import {AUDIO_NOTE_DIR} from '../core/export/layout';
import {pad2} from '../core/export/naming';
import {base64ToBytes} from '../core/util/base64';
import {MISTRAL_API} from '../core/mistral/http';
import {
  askTopics,
  audioDataPath,
  audioExportCopy,
  dataOf,
  saveAudioData,
  writeAudioMd,
} from './audioMd';
import {fullPath} from './mdRules';
import {packageDeleted} from './changePackage';
import {reloadAudioTexts} from './searchSource';

import {getUserText, USER_TEXTS} from './userTexts';
export const SD_AUDIO = 'SuperIndex-Audio';
const REQUEST_MS = 300_000; // 30 min of audio took 55 s; room for slow Wi-Fi
const AAC_RATE = 16000; // measured: same transcript, 30 min → 7.4 MB
const AAC_BPS = 32000;
// A file sent as it is (mp3, an m4a that is not plain AAC) cannot be cut:
// Voxtral reads ~55 min at most.
const AS_IS_MAX_S = 50 * 60;

const mod = () => overlayModule();
const mb = (b: number): string => `${(b / 1e6).toFixed(1)} MB`;
const secs = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
const ext = (n: string): string =>
  (/\.([^.]+)$/.exec(n)?.[1] ?? '').toLowerCase();
const month = (d: Date): string =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;

// Where to look: the chosen folders, and the USB drives.
export const audioSources = async (s: Settings): Promise<string[]> => {
  const out = [...s.audioFolders];
  if (s.audioUsb) {
    const r = await mod()
      ?.listStorageVolumes?.()
      .catch(() => null);
    if (r?.success === true) {
      out.push(
        ...splitVolumes(r.roots ?? [], r.appDirs ?? [], r.volumes ?? []).usb,
      );
    }
  }
  return out;
};

// A .wav's length from its header. The DJI Mic puts ~32 KB of metadata
// (bext, iXML, PAD) before the sound: read the first 64 KB.
const WAV_HEAD = 65536;
// 1.3.10: a .wav's length is read once (path, size, date): each look at the
// recordings read 64 KB of every .wav again
const wavLengths = new Map<string, number | null>();
const wavSeconds = async (
  path: string,
  size: number,
  mtime: number,
): Promise<number | null> => {
  const k = `${path}|${size}|${mtime}`;
  if (wavLengths.has(k)) {
    return wavLengths.get(k) ?? null;
  }
  const v = await wavSecondsNow(path, size);
  if (v !== null) {
    wavLengths.set(k, v);
  }
  return v;
};
const wavSecondsNow = async (
  path: string,
  size: number,
): Promise<number | null> => {
  const r = await mod()
    ?.readFileRange?.(path, 0, Math.min(WAV_HEAD, size))
    .catch(() => null);
  if (r?.success !== true || !r.bytesB64) {
    return null;
  }
  return parseWavHeader(base64ToBytes(r.bytesB64), size)?.seconds ?? null;
};

const walk = async (
  dir: string,
  depth: number,
  formats: ReadonlySet<string>,
  out: AudioSource[],
  skip: ReadonlySet<string>, // never the plugin's own audio nor the backups
): Promise<void> => {
  for (const e of (await listDirNative(dir)) ?? []) {
    if (
      e.name.startsWith('.') ||
      e.name === 'LOST.DIR' ||
      e.name === 'Android'
    ) {
      continue;
    }
    const p = `${dir}/${e.name}`;
    if (e.isDir) {
      // never our own .aac nor the backup copies on the SD card
      if (depth > 0 && !skip.has(e.name)) {
        await walk(p, depth - 1, formats, out, skip);
      }
    } else if (formats.has(ext(e.name))) {
      out.push({path: p, name: e.name, size: e.size ?? 0, mtime: e.mtime ?? 0});
    }
  }
};

export type Found = {
  sources: string[];
  groups: AudioGroup[]; // new recordings, the parts of one meeting together
  prepared: AudioRec[];
  // the transcribed ones too (to read them, to link another note)
  done: AudioRec[];
  ignored: number;
};

// The recordings not handled yet, and those prepared.
export const findRecordings = async (s: Settings): Promise<Found> => {
  const sources = await audioSources(s);
  const files: AudioSource[] = [];
  const formats = new Set<string>(s.audioFormats);
  // the backup folder on the card, whatever its name (1.3.10)
  const skip = new Set([SD_AUDIO, 'SuperExport-Backup', s.sdFolder]);
  for (const d of sources) {
    await walk(d, 3, formats, files, skip);
  }
  const st = await readAudioState();
  const known = knownKeys(st);
  const fresh = files.filter(f => !known.has(sourceKey(f)));
  const withLength = [];
  for (const f of fresh) {
    withLength.push({
      ...f,
      seconds:
        ext(f.name) === 'wav'
          ? await wavSeconds(f.path, f.size, f.mtime)
          : null,
    });
  }
  return {
    sources,
    groups: groupParts(withLength).sort(
      (a, b) =>
        (b.start?.getTime() ?? b.files[0].mtime) -
        (a.start?.getTime() ?? a.files[0].mtime),
    ),
    prepared: Object.values(st.recs)
      .filter(r => r.state !== 'done')
      .sort((a, b) => (b.start ?? b.preparedAt) - (a.start ?? a.preparedAt)),
    done: Object.values(st.recs)
      .filter(r => r.state === 'done' && r.deleted !== true && !r.silent)
      .sort((a, b) => (b.start ?? b.doneAt ?? 0) - (a.start ?? a.doneAt ?? 0)),
    ignored: Object.keys(st.ignored).length,
  };
};

export const ignoreGroup = (g: AudioGroup): Promise<unknown> =>
  updateAudioState(st => {
    g.files.forEach(f => (st.ignored[sourceKey(f)] = true));
  });

export const forgetIgnored = (): Promise<unknown> =>
  updateAudioState(st => {
    st.ignored = {};
  });

const mkdirs = async (d: string): Promise<void> => {
  await mod()
    ?.mkdirs?.(d)
    .catch(() => null);
};

// ---- Prepare -------------------------------------------------------------------

// The parts of one recording → the file Voxtral gets (one .aac for .wav
// parts and plain-AAC .m4a/.mp4; the source itself otherwise), kept on the
// SD card when asked.
export const prepareGroup = async (
  s: Settings,
  g: AudioGroup,
  say: (step: string) => void,
): Promise<AudioRec> => {
  const t0 = Date.now();
  const stem = groupStem(g);
  const when = g.start ?? new Date(g.files[0].mtime);
  const priv = (await pluginDir()) ?? USER_DIR;
  const work = `${priv}/audio`;
  await mkdirs(work);
  const sd = s.audioKeep !== 'none' ? await findSdCard() : null;
  if (s.audioKeep !== 'none' && sd === null) {
    throw new Error(
      'no SD card found to keep the audio: insert it, or choose "keep nothing"',
    );
  }
  const keepDir = sd !== null ? `${sd}/${SD_AUDIO}/${month(when)}` : null;
  if (keepDir !== null) {
    await mkdirs(keepDir);
  }
  const kinds = new Set(g.files.map(f => ext(f.name)));
  const target = `${keepDir ?? work}/${stem}.aac`;
  let upload = '';
  let seconds = g.seconds;
  let kept: string | null = null;
  await journal(
    `=== Audio · prepare ${stem} · ${g.files.length} file(s), ${mb(
      g.files.reduce((n, f) => n + f.size, 0),
    )}`,
    true,
  ).catch(() => undefined);
  if (kinds.size === 1 && kinds.has('wav')) {
    // Each part to .aac, then one file (ADTS parts stay one stream).
    const tmps: string[] = [];
    let total = 0;
    for (const [k, f] of g.files.entries()) {
      say(`Compressing part ${k + 1}/${g.files.length}…`);
      const tmp = `${work}/${stem}-p${k + 1}.aac`;
      const r = await mod()?.encodeAudioAac?.(
        f.path,
        tmp,
        AAC_RATE,
        AAC_BPS,
        '',
      );
      if (r?.success !== true) {
        throw new Error(`compression failed: ${r?.message ?? 'no answer'}`);
      }
      total += r.seconds ?? 0;
      tmps.push(tmp);
      await journal(
        `  ${f.name}: ${mb(f.size)} → ${mb(r.bytes ?? 0)} in ${secs(
          r.ms ?? 0,
        )}`,
      ).catch(() => undefined);
    }
    if (tmps.length === 1) {
      const c = await mod()?.copyFile?.(tmps[0], target);
      if (c?.success !== true) {
        throw new Error(`could not write ${target}`);
      }
    } else {
      say('Joining the parts…');
      const c = await mod()?.concatFiles?.(tmps, target);
      if (c?.success !== true) {
        throw new Error(`could not join the parts (${c?.message ?? ''})`);
      }
    }
    for (const t of tmps) {
      await mod()
        ?.deleteFile?.(t)
        .catch(() => null);
    }
    upload = target;
    seconds = total;
    kept = keepDir !== null ? target : null;
  } else if (g.files.length === 1 && (kinds.has('m4a') || kinds.has('mp4'))) {
    say('Taking the sound track…');
    const r = await mod()?.extractAdts?.(g.files[0].path, target);
    if (r?.success === true) {
      upload = target;
      seconds = r.seconds ?? null;
      kept = keepDir !== null ? target : null;
    } else if (r?.code === 'NOT_AAC' && kinds.has('m4a')) {
      upload = g.files[0].path; // sent as it is
      await journal(`  ${r.message}: sent as it is`).catch(() => undefined);
    } else {
      throw new Error(r?.message ?? 'could not read the sound track');
    }
  } else if (g.files.length === 1) {
    // .aac or .mp3: already compressed, sent as it is
    upload = g.files[0].path;
    if (keepDir !== null) {
      const to = `${keepDir}/${stem}.${ext(g.files[0].name)}`;
      const c = await mod()?.copyFile?.(g.files[0].path, to);
      if (c?.success === true) {
        upload = to;
        kept = to;
      }
    }
  } else {
    throw new Error('only .wav parts can be joined into one recording');
  }
  if (s.audioKeep === 'source' && keepDir !== null) {
    for (const f of g.files) {
      if (`${keepDir}/${f.name}` !== upload) {
        await mod()
          ?.copyFile?.(f.path, `${keepDir}/${f.name}`)
          .catch(() => null);
      }
    }
  }
  const rec: AudioRec = {
    id: g.id,
    stem,
    sources: g.files.map(f => ({
      path: f.path,
      name: f.name,
      size: f.size,
      mtime: f.mtime,
    })),
    start: g.start?.getTime() ?? null,
    seconds,
    upload,
    kept,
    state: 'prepared',
    preparedAt: Date.now(),
  };
  await updateAudioState(st => {
    st.recs[rec.id] = rec;
  });
  await journal(
    `  prepared in ${secs(Date.now() - t0)}: ${upload}${
      seconds !== null ? ` · ${Math.round(seconds / 60)} min` : ''
    }`,
    true,
  ).catch(() => undefined);
  return rec;
};

// ---- Transcribe ----------------------------------------------------------------

// The names sent to Voxtral: the audio glossary, then the notes' one.
export const audioTerms = async (s: Settings): Promise<string[]> => {
  if (!s.audioGlossary) {
    return [];
  }
  // 1.8.2: the audio glossary (one term per line) when there is one; the
  // notes' glossary is written for handwriting ("People: a, b…", "qd =
  // quand") and gave Voxtral its labels, not its names
  const a = glossaryTerms(await getUserText(USER_TEXTS.audioGlossary));
  return a.length > 0 ? a : glossaryTerms(await readGlossary());
};

const mimeOf = (path: string): string =>
  ({
    aac: 'audio/aac',
    m4a: 'audio/mp4',
    mp4: 'audio/mp4',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
  }[ext(path)] ?? 'application/octet-stream');

// 1.2: a recording's transcript is a source, like a note: Note/Audio/ on
// the tablet (not a setting), flat. The export keeps a copy in
// EXPORT_FULL/Notes/Audio/.
export const audioMdPath = (r: AudioRec): string =>
  `${AUDIO_NOTE_DIR}/${r.stem}_Voxtral.md`;
export {audioExportCopy} from './audioMd';

export type AudioDone = {
  md: string;
  seconds: number;
  usd: number | null;
  warn: string;
};

export const transcribeRec = async (
  s: Settings,
  rec: AudioRec,
  say: (step: string) => void,
  stop: () => boolean = () => false, // 1.3.5: Stop, seen between two parts
): Promise<AudioDone> => {
  const t0 = Date.now();
  const model = audioModelId(s.audioModel, s.audioCustom);
  if (model === '') {
    throw new Error('no Voxtral model id: type one in Settings → Recordings');
  }
  const key = await getApiKey();
  if (key === null) {
    throw new Error('no Mistral key: add it in Settings → Accounts');
  }
  if (
    !(await ensureInternetPermission(
      'SuperIndex sends your recordings to Mistral (EU) for their transcript. Nothing is sent otherwise.',
    ))
  ) {
    throw new Error('internet access refused');
  }
  await journal(
    `=== Audio · transcribe ${rec.stem} · ${model} · key "${key.source}"`,
    true,
  ).catch(() => undefined);
  const there = await mod()
    ?.fileExists?.(rec.upload)
    .catch(() => null);
  if (there?.exists !== true) {
    throw new Error(
      `its prepared audio is gone (${rec.upload.replace(
        /^.*\//,
        '',
      )}): tap "Copy it again" in Recordings`,
    );
  }
  // Parts of at most 30 min.
  const priv = (await pluginDir()) ?? USER_DIR;
  let parts: Array<{path: string; seconds: number}> = [];
  let temp: string[] = [];
  if (ext(rec.upload) === 'aac') {
    const r = await mod()?.splitAdts?.(
      rec.upload,
      `${priv}/audio/${rec.stem}`,
      PART_MAX_S,
    );
    if (r?.success !== true || !r.parts) {
      throw new Error(`could not cut the audio (${r?.message ?? ''})`);
    }
    parts = r.parts;
    temp = parts.map(x => x.path).filter(x => x !== rec.upload);
  } else {
    if ((rec.seconds ?? 0) > AS_IS_MAX_S) {
      throw new Error(
        'longer than 50 minutes in a format that cannot be cut yet (.mp3)',
      );
    }
    parts = [{path: rec.upload, seconds: rec.seconds ?? 0}];
  }
  const terms = await audioTerms(s);
  const fields = transcriptionFields({
    model,
    language: s.audioLanguage,
    diarize: s.audioDiarize,
    terms,
  });
  const answers: Array<{tr: Transcription; offset: number}> = [];
  const loops: string[] = []; // 1.6: where text is missing after a loop
  // One audio file sent to Voxtral, its answer.
  const hear = async (
    path: string,
    seconds: number,
    what: string,
  ): Promise<Transcription> => {
    const res = await mod()?.postMultipart?.(
      `${MISTRAL_API}/v1/audio/transcriptions`,
      key.key,
      fields,
      'file',
      path,
      mimeOf(path),
      REQUEST_MS,
    );
    if (res === undefined) {
      throw new Error('this plugin build cannot send audio');
    }
    if (res.success !== true) {
      throw new Error(`no answer from Mistral (${res.message ?? res.code})`);
    }
    const tr = res.status === 200 ? parseTranscription(res.body ?? '') : null;
    if (tr === null) {
      throw new Error(errorText(res.status ?? 0, res.body ?? ''));
    }
    await journal(
      `  ${what}: ${Math.round(seconds)} s sent, ${Math.round(
        tr.seconds ?? 0,
      )} s billed, answer in ${secs(res.ms ?? 0)} · ${tr.text.length} chars`,
    ).catch(() => undefined);
    return tr;
  };
  let offset = 0;
  // 1.3.5: each part's answer is kept until the recording is done, so a
  // retry (after a failure or a Stop) sends only the parts still missing
  type PartMemo = {
    key: string;
    // loops (1.6): where text is missing in that part after a loop
    parts: Record<string, {s: number; tr: Transcription; loops?: string[]}>;
  };
  const memoPath = `${priv}/audioparts/${rec.stem}.json`;
  // the request (model, speakers, language) and the audio sent
  const memoKey = JSON.stringify([
    fields.filter(([k]) => k !== 'context_bias'),
    rec.upload,
    rec.seconds,
  ]);
  const old = (await readStateJson(memoPath)) as PartMemo | null;
  const memo: PartMemo =
    old !== null && old.key === memoKey && typeof old.parts === 'object'
      ? old
      : {key: memoKey, parts: {}};
  try {
    for (const [k, part] of parts.entries()) {
      const kept = memo.parts[String(k)];
      if (kept !== undefined && Math.abs(kept.s - part.seconds) < 1) {
        await journal(`  part ${k + 1}: kept from the last try`).catch(
          () => undefined,
        );
        answers.push({tr: kept.tr, offset});
        loops.push(...(kept.loops ?? []));
        offset += part.seconds;
        continue;
      }
      if (stop()) {
        throw new StoppedError('stopped (the parts already heard are kept)');
      }
      say(
        parts.length > 1
          ? `Voxtral · part ${k + 1}/${parts.length}…`
          : 'Voxtral is listening…',
      );
      let tr = await hear(part.path, part.seconds, `part ${k + 1}`);
      const partLoops: string[] = [];
      const keep = async (): Promise<void> => {
        memo.parts[String(k)] = {s: part.seconds, tr, loops: partLoops};
        await writeTextAtomic(memoPath, JSON.stringify(memo)).catch(
          () => false,
        );
      };
      // 1.6: Voxtral looped: the text is cut there and the rest of the
      // audio heard once again
      const bad = findLoop(tr.segments, part.seconds);
      if (bad !== null) {
        const at = Math.max(0, Math.floor(tr.segments[bad].start));
        await journal(
          `  part ${k + 1}: Voxtral repeated itself from ${clock(
            offset + at,
          )} ("${tr.segments[bad].text.slice(0, 40)}"): heard again from there`,
          true,
        ).catch(() => undefined);
        // the cut answer is kept first: it is paid, never asked again
        tr = cutTranscription(tr, bad);
        partLoops.push(clock(offset + at));
        await keep();
        const tail = `${priv}/audio/${rec.stem}_tail.aac`;
        const cut =
          part.seconds - at >= 5 && ext(part.path) === 'aac'
            ? await mod()
                ?.cutAdts?.(part.path, tail, at)
                .catch(() => null)
            : null;
        if (cut?.success === true) {
          temp.push(tail);
          // a failure here keeps the cut text, with its warning
          let again = await hear(
            tail,
            cut.seconds ?? 0,
            `part ${k + 1} end`,
          ).catch(async e => {
            await journal(
              `  part ${k + 1} end: not heard again (${(e as Error).message})`,
              true,
            ).catch(() => undefined);
            return null;
          });
          if (again !== null) {
            partLoops.length = 0; // heard again: nothing missing there…
            const bad2 = findLoop(again.segments, cut.seconds ?? 0);
            if (bad2 !== null) {
              // …unless it loops again
              partLoops.push(
                clock(offset + at + (again.segments[bad2]?.start ?? 0)),
              );
              again = cutTranscription(again, bad2);
            }
            tr = joinTail(tr, again, at);
          }
        } else if (part.seconds - at < 5) {
          partLoops.length = 0; // a loop in the last seconds: nothing lost
        }
      }
      await keep();
      loops.push(...partLoops);
      answers.push({tr, offset});
      offset += part.seconds;
    }
  } finally {
    for (const t of temp) {
      await mod()
        ?.deleteFile?.(t)
        .catch(() => null);
    }
  }
  const tr = stitchParts(answers);
  if (tr.text.trim() === '') {
    // 1.6.1: nothing heard (a silent or very short recording): never sent
    // again, so never paid again
    await updateAudioState(st => {
      st.recs[rec.id] = {
        ...rec,
        state: 'done',
        silent: true,
        doneAt: Date.now(),
      };
    });
    await mod()
      ?.deleteFile?.(memoPath)
      .catch(() => null);
    throw new SilentError();
  }
  // A part cut short by Voxtral bills less than it lasts.
  const real = parts.reduce((n, x) => n + x.seconds, 0);
  const warn =
    loops.length > 0
      ? `Voxtral repeated itself: text missing from ${loops.join(', ')}`
      : tr.seconds !== null && real > 0 && real - tr.seconds > 60
      ? `Voxtral billed ${Math.round(tr.seconds / 60)} min of ${Math.round(
          real / 60,
        )}: the end may be missing`
      : '';
  const md = audioMdPath(rec);
  const title = (() => {
    const d = new Date(rec.start ?? rec.preparedAt);
    return `Recording ${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(
      d.getDate(),
    )} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  })();
  let data = dataOf(md, title, tr, {
    sources: rec.sources.map(x => x.name),
    model,
    recorded: rec.start,
    durationS: real > 0 ? real : tr.seconds,
    audioFile:
      rec.kept?.replace(/^\/(storage|mnt\/media_rw)\/[^/]+\//, 'SD card/') ??
      undefined,
    exportedAt: (() => {
      const d = new Date();
      return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(
        d.getDate(),
      )}`;
    })(),
    language: tr.language,
    seconds: tr.seconds,
  });
  // 1.3: the data kept first (the search reads it; the .md is built from it)
  await saveAudioData(data);
  // 1.6: the only stamped page near its start is linked by itself
  const startMs = recStart(rec);
  // 1.5: the topics call also runs when a note is linked, whatever the
  // headings mode: the note feeds the overview and the speakers' names
  const linked =
    (await linkByItself(s, rec.stem, startMs, rec.seconds ?? tr.seconds).catch(
      () => null,
    )) !== null;
  if (s.audioHeadings === 'topics' || linked) {
    say(
      linked
        ? 'Mistral is finding the topics (with the linked note)…'
        : 'Mistral is finding the topics…',
    );
    try {
      data = (await askTopics(s, data)).data;
    } catch (e) {
      await journal(
        `  no topics (${
          (e as Error).message
        }): headings by time; ask again in Settings → Page layout (.md)`,
      ).catch(() => undefined);
    }
  }
  await writeAudioMd(s, data);
  const spec = Object.values(AUDIO_MODELS).find(x => x.id === model);
  const usd =
    spec !== undefined && tr.seconds !== null
      ? (tr.seconds / 60) * spec.usdPerMin
      : null;
  // The source goes only when its audio is safe on the SD card.
  let deleted = 0;
  if (s.audioDeleteSource && rec.kept !== null) {
    const ex = await mod()
      ?.fileExists?.(rec.kept)
      .catch(() => null);
    if (ex?.exists === true) {
      for (const f of rec.sources) {
        if (f.path !== rec.kept) {
          const d = await mod()
            ?.deleteFile?.(f.path)
            .catch(() => null);
          if (d?.success === true) {
            deleted++;
          } else {
            await journal(`  could not delete ${f.path}`).catch(
              () => undefined,
            );
          }
        }
      }
    }
  }
  if (s.audioKeep === 'none' && rec.upload.startsWith(`${priv}/`)) {
    await mod()
      ?.deleteFile?.(rec.upload)
      .catch(() => null);
  }
  await updateAudioState(st => {
    st.recs[rec.id] = {
      ...rec,
      state: 'done',
      md,
      doneAt: Date.now(),
      usd: usd ?? undefined,
    };
  });
  // the recording is done: its parts' answers are no longer needed
  await mod()
    ?.deleteFile?.(memoPath)
    .catch(() => null);
  await journal(
    `  done in ${secs(Date.now() - t0)} → ${md}${
      usd !== null ? ` · ≈ ${(usd * EUR_PER_USD).toFixed(3)} €` : ''
    }${deleted > 0 ? ` · ${deleted} source file(s) deleted` : ''}${
      warn ? ` · ⚠ ${warn}` : ''
    }`,
    true,
  ).catch(() => undefined);
  // a note to choose matters more than a loop (the report says both)
  if (
    loops.length > 0 &&
    (await readAudioState()).checks?.[rec.stem] === undefined
  ) {
    await setAudioCheck(rec.stem, 'loop').catch(() => undefined);
  }
  return {md, seconds: real, usd, warn};
};

// 1.6.1: Voxtral heard nothing in a recording (it is not sent again).
export class SilentError extends Error {
  constructor() {
    super('nothing heard');
  }
}

export const markFailed = (rec: AudioRec, error: string): Promise<unknown> =>
  updateAudioState(st => {
    st.recs[rec.id] = {...rec, state: 'failed', error};
  });

// Undo a preparation: its .aac goes (never an original), its files are new
// again (to be joined with another part, for example).
export const unprepare = async (rec: AudioRec): Promise<void> => {
  const priv = (await pluginDir()) ?? USER_DIR;
  const ours = (p: string | null): p is string =>
    p !== null &&
    (p.includes(`/${SD_AUDIO}/`) || p.startsWith(`${priv}/audio/`)) &&
    !rec.sources.some(f => f.path === p);
  // the state first (it can fail: the audio is then still there)
  await updateAudioState(st => {
    delete st.recs[rec.id];
    delete st.checks?.[rec.stem];
  });
  for (const p of new Set([
    rec.kept,
    rec.upload,
    `${priv}/audioparts/${rec.stem}.json`, // the parts already heard
  ])) {
    if (p !== null && (p.includes('/audioparts/') || ours(p))) {
      await mod()
        ?.deleteFile?.(p)
        .catch(() => null);
    }
  }
  await journal(`=== Audio · ${rec.stem}: preparation undone`).catch(
    () => undefined,
  );
};

// When a recording began: its DJI name, else its last file's date (when it
// was closed, at the END) minus its length.
export const recStart = (r: AudioRec): number | null => {
  const last = r.sources[r.sources.length - 1];
  return (
    r.start ??
    (last !== undefined && last.mtime > 0
      ? last.mtime - (r.seconds ?? 0) * 1000
      : null)
  );
};

// 1.6: a transcript deleted from the reader, everywhere: its .md in
// Note/Audio, its copy in the export, its full copy and its data in the
// plugin (so the search no longer finds it), its link. 'forever': the
// recording stays known, never sent again; its .aac on the SD card goes too
// when asked. 'again': its .aac is kept and the next Do all transcribes it.
export const deleteTranscript = async (
  s: Settings,
  stem: string,
  how: 'forever' | 'again',
  withAudio = false,
): Promise<void> => {
  const st = await readAudioState();
  const rec = Object.values(st.recs).find(r => r.stem === stem);
  if (rec === undefined || rec.md === undefined) {
    throw new Error('this recording is not known');
  }
  if (how === 'again') {
    const ex = await mod()
      ?.fileExists?.(rec.upload)
      .catch(() => null);
    if (ex?.exists !== true) {
      throw new Error('its audio is gone: it cannot be transcribed again');
    }
    withAudio = false;
  }
  const md = rec.md;
  // no place recorded: written before 1.7, in Notes/Audio
  const copy = st.copies?.[stem] ?? audioExportCopy(s, md);
  const files = [
    md,
    tabletTextPath(md), // 1.12.3: the tablet's .txt
    copy,
    await fullPath(md),
    await audioDataPath(stem),
    ...(withAudio && rec.kept !== null && rec.kept.includes(`/${SD_AUDIO}/`)
      ? [rec.kept]
      : []),
  ];
  // the state first: should a file stay, nothing points to it any more
  await updateAudioState(a => {
    a.recs[rec.id] =
      how === 'again'
        ? {...rec, state: 'prepared', md: undefined, doneAt: undefined}
        : {
            ...rec,
            md: undefined,
            deleted: true,
            ...(withAudio ? {kept: null} : {}),
          };
    delete a.links?.[stem];
    delete a.checks?.[stem];
    delete a.copies?.[stem];
  });
  for (const f of files) {
    if (f !== null) {
      await mod()
        ?.deleteFile?.(f)
        .catch(() => null);
    }
  }
  reloadAudioTexts();
  // the PC copy deletes it too (the change package)
  await packageDeleted(s, 'Transcript deleted', [copy]);
  await journal(
    `=== Audio · ${stem}: transcript deleted${
      how === 'again'
        ? ', transcribed again by the next Do all'
        : withAudio
        ? ' (and its .aac)'
        : ''
    }`,
    true,
  ).catch(() => undefined);
};

export const preparedRecs = async (): Promise<AudioRec[]> =>
  Object.values((await readAudioState()).recs).filter(r => r.state !== 'done');

// 1.12.4: a recording "to check" dropped from the recordings list: its
// transcript everywhere (as deleteTranscript 'forever'), and its audio made
// by the plugin (the .aac on the SD card, the one sent to Voxtral, the parts
// already heard). Never an original. It stays known (deleted), so neither
// the mic nor Do all bring it back.
export const forgetRecording = async (
  s: Settings,
  stem: string,
): Promise<void> => {
  const st = await readAudioState();
  const rec = Object.values(st.recs).find(r => r.stem === stem);
  if (rec === undefined) {
    throw new Error('this recording is not known');
  }
  if (rec.md !== undefined) {
    // its .md, .txt, export copy, data, link; the change package
    await deleteTranscript(s, stem, 'forever', true);
  }
  const priv = (await pluginDir()) ?? USER_DIR;
  const ours = (p: string | null): p is string =>
    p !== null &&
    (p.includes(`/${SD_AUDIO}/`) || p.startsWith(`${priv}/audio/`)) &&
    !rec.sources.some(f => f.path === p);
  // the state first: should a file stay, nothing points to it any more
  await updateAudioState(a => {
    const cur = a.recs[rec.id] ?? rec;
    a.recs[rec.id] = {
      ...cur,
      state: 'done',
      md: undefined,
      deleted: true,
      kept: null,
      error: undefined,
    };
    delete a.links?.[stem];
    delete a.checks?.[stem];
    delete a.copies?.[stem];
    delete a.unlinked?.[stem];
  });
  for (const p of new Set([
    rec.kept,
    rec.upload,
    `${priv}/audioparts/${stem}.json`,
  ])) {
    if (p !== null && (p.includes('/audioparts/') || ours(p))) {
      await mod()
        ?.deleteFile?.(p)
        .catch(() => null);
    }
  }
  await journal(`=== Audio · ${stem}: recording deleted for good`, true).catch(
    () => undefined,
  );
};

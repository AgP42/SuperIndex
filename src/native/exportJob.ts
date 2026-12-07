// The export itself (spec §3), run outside any screen: the panel may close
// and reopen, it only watches this state. One export at a time.
import {
  backupAfterExport,
  backupStepNames,
  type ReportLine,
} from './afterExport';
import {
  noteChanges,
  resetChanges,
  setPackageRun,
  writeChangePackage,
} from './changePackage';
import {PluginFileAPI, PluginNoteAPI} from 'sn-plugin-lib';
import {forgetGoneNotes, type GoneNotes} from './goneNotes';
import {notesLinkingTo, pageInfoOf} from './noteDetails';
import {withPageInfo} from '../core/notefile/pageInfo';
import {overlayModule} from './overlayModule';
import {
  listDirNative,
  pluginDir,
  readTextFileUtf8,
  writeTextAtomic,
} from './fs';
import {
  cacheKey,
  ensureInternetPermission,
  getApiKey,
  nativeFileFetch,
  readGlossary,
  readPromptFiles,
  readTranscriptCache,
  writeTranscriptCache,
} from './mistralNative';
import {sendChat} from '../core/mistral/mistral';
import {mistralRequest} from '../core/mistral/http';
import {
  cleanAnswer,
  composeMistralMd,
  sameTranscript,
  findCached,
  otherModelKeys,
  hadOtherInk,
  MODELS,
  modelSpec,
  ocrBody,
  ocrMarkdown,
  pageRequest,
  systemPrompt,
  type TranscriptPage,
} from '../core/mistral/transcribe';
import {
  closeRedo,
  inRedo,
  openRedo,
  redoDone,
  redoFailed,
} from '../core/mistral/redo';
import {clearRedoFlag} from './redoFlags';
import {adoptReadings, forgetReadingsIndex} from './adoptReadings';
import {
  PNG_SCALE,
  PNG_WHITE,
  readSettings,
  settingsBroken,
  settingsDamaged,
  USER_DIR,
  type Settings,
} from './settings';
import {markLocalRead, readLocalText, writeLocalText} from './localText';
import {
  findRecordings,
  markFailed,
  preparedRecs,
  prepareGroup,
  recStart,
  SilentError,
  transcribeRec,
} from './audio';
import {readAudioState, updateAudioState, type AudioRec} from './audioStore';
import {followLinks, linkByItself, notePagesOnce} from './noteLinks';
import {audioExportCopy, readAudioData, writeAudioMd} from './audioMd';
import {isExcluded} from '../core/export/exclude';
import {StoppedError, shareListing} from './sdCopy';
import {resultNumber} from './hostApi';
import {markJobEnd, ownWorkRunning} from './jobClock';
import {groupStem} from '../core/audio/group';
import {EUR_PER_USD} from '../core/audio/voxtral';
import {pageIdTime, stampOf} from '../core/util/pageDate';
import {currentFilePath} from './docText';
import {invalidateNoteCache, readNoteSnapshot} from './noteTranscripts';
import {refreshNames, reloadAudioTexts} from './searchSource';
import {pageInk, recognizePage} from './localOcr';
import {HostUnavailable, succeeded, withTimeout} from './hostApi';
import {journal, openJournal} from './journal';
import {writeExportIndex, writePcGuides} from './exportIndex';
import {heartbeatAcquire, heartbeatRelease} from './hybridSleep';
import {keepAwakeAcquire, keepAwakeRelease} from './keepAwake';
import {mergeTyped} from '../core/export/txt';
import {noteName, pad2, ymd} from '../core/export/naming';
import {exportDirOf} from '../core/export/layout';
import {buildMd} from './mdRules';
import {
  pagePngName,
  planPngs,
  previousImage,
  type PngManifest,
  type PngRec,
} from '../core/export/pngPlan';
import {exportUnits} from '../core/export/batch';
import {
  flushExportLog,
  noteSignatures,
  readExportLog,
  recordExport,
} from './exportLog';
import {pageKeys} from '../core/export/parts';
import {log, logAlways, warn} from '../core/util/log';
import {plural} from '../core/util/text';

const TAG = '[SuperIndex.job]';
const hmColon = (d: Date): string =>
  `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
const PAGES_DIR = 'pages'; // v0.8.0: "<Note>/pages/", the page images

export type JobRequest = {
  path: string;
  total: number;
  // A private note: only the tablet's reading of its pages, kept for the
  // search. Nothing is written to the export folder or sent.
  localOnly: boolean;
};

// The tablet's handwriting recognition takes ~15 s a page (measured in
// SuperSearch) on notes without real-time recognition. Each export gives it
// this much time; the pages left are read by the next exports.
const RECOGNIZE_BUDGET_MS = 5 * 60_000;
let recognizeLeftMs = RECOGNIZE_BUDGET_MS;
let recognizePending = 0; // pages left for a later export

export type NoteResult = {
  files: string[]; // written this time
  png?: PngManifest; // the note's page images now (incremental exports, v0.3.9)
  superseded: string[]; // old files replaced or deleted by this export (full paths)
  renamed: Array<{from: string; to: string}>; // PNG files renamed (full paths)
  mistralWritten: string[]; // Mistral .md/.txt files rewritten (full paths)
  mistralSummary: string; // '' when no Mistral transcript was asked
  mistral: {sent: number; failed: number; eur: number};
  texts: string[]; // whole-note export: its text files (full paths)
  textLeft: number; // pages the tablet did not read this time (time limit)
};

export type JobState = {
  phase: 'idle' | 'running' | 'done' | 'error' | 'stopped';
  note: string; // note name, for the panel title
  step: string; // what is being done now
  done: number; // work units done / total (a TXT page, a rendered page…)
  total: number;
  leftS: number | null; // estimated seconds left (at leftAt)
  leftAt: number; // ms: when leftS was estimated (the panel counts down)
  since: number; // ms: when the current stage began (notes, audio, documents…)
  message: string; // the final sentence
  batch: {rows: BatchRow[]} | null; // a batch export: its notes
  failed: string[]; // batch: notes not exported, with the reason
  retry: boolean; // v0.5.0: something failed or was cut short — retryJob() continues
  // 1.6: what Do all does after the notes, listed from the start: the
  // recordings, the change package, then the backups
  audio: BatchRow[];
  pkg: BatchRow[];
  backup: BatchRow[]; // v0.11.0: the backups after the export (cache, SD card)
  report: ReportLine[]; // 1.3.11: the end of a run, one line per subject
};

// One note of a batch, as the panel lists it.
export type BatchRow = {
  name: string;
  pages: number;
  state: 'waiting' | 'running' | 'done' | 'failed' | 'stopped';
  frac: number; // 0..1 while running
  secs: number | null; // time taken, once finished
  error: string; // why it failed
};

const IDLE: JobState = {
  phase: 'idle',
  note: '',
  step: '',
  done: 0,
  total: 0,
  leftS: null,
  leftAt: 0,
  since: 0,
  message: '',
  batch: null,
  failed: [],
  retry: false,
  report: [],
  audio: [],
  pkg: [],
  backup: [],
};
let state: JobState = IDLE;

const waitingRow = (name: string): BatchRow => ({
  name,
  pages: 0,
  state: 'waiting',
  frac: 0,
  secs: null,
  error: '',
});
// What "Retry" runs: the same export again (its unchanged parts, pages and
// transcripts are reused, so only what is missing is redone), or the notes
// of a batch that failed, were not reached, or lost Mistral pages.
let retryRun: (() => boolean) | null = null;

export const retryJob = (): boolean => {
  if (state.phase === 'running' || retryRun === null) {
    return false;
  }
  const run = retryRun;
  retryRun = null;
  return run();
};
const listeners = new Set<(s: JobState) => void>();
let stopAsked = false;

const set = (patch: Partial<JobState>): void => {
  state = {
    ...state,
    ...patch,
    ...('leftS' in patch ? {leftAt: Date.now()} : {}),
  };
  listeners.forEach(fn => {
    try {
      fn(state);
    } catch {
      // the listener's problem
    }
  });
};

// 1.3.11: a line of the end-of-run report
const report = (ok: boolean, text: string): void =>
  set({report: [...state.report, {ok, text}]});

export const jobState = (): JobState => state;
export const isRunning = (): boolean => state.phase === 'running';
export const subscribeJob = (fn: (s: JobState) => void): (() => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
// v0.13.1: while "New & modified" only looks for notes, nothing runs yet:
// Stop ends it at once (the search, when it returns, is then ignored).
let looking = 0; // the id of the search in progress, 0 = none
let lookingId = 0;
export const stopJob = (): void => {
  if (state.phase === 'running') {
    stopAsked = true;
    if (looking !== 0) {
      looking = 0;
      set({
        ...IDLE,
        phase: 'stopped',
        note: 'New & modified',
        message: '⚠️ Stopped — nothing exported',
        batch: {rows: []},
      });
      return;
    }
    set({step: 'Stopping…'});
  }
};
// The panel showed the final message: back to idle for the next export.
export const clearJob = (): void => {
  if (state.phase !== 'running') {
    state = IDLE;
  }
};

class Stopped extends Error {}
const checkStop = (): void => {
  if (stopAsked) {
    throw new Stopped('stopped');
  }
};

const native = overlayModule;
const exists = async (p: string): Promise<boolean> => {
  const r = await native()
    ?.fileExists?.(p)
    .catch(() => null);
  return r?.exists === true;
};

// The destination folder (the note's folders mirrored), created if needed.
const destDir = async (s: Settings, path: string): Promise<string> => {
  const dir = exportDirOf(s.folder, path);
  const r = await native()
    ?.mkdirs?.(dir)
    .catch(() => null);
  if (r?.success !== true && !(await exists(dir))) {
    throw new Error(`cannot create the folder ${dir}`);
  }
  return dir;
};

// Seconds left from the pace measured so far in a stage (null until some
// work is done). done/total are weights: work units, pages, audio seconds…
const makeEta = () => {
  const t0 = Date.now();
  return (done: number, total: number): number | null =>
    done > 0
      ? ((Date.now() - t0) / 1000 / done) * Math.max(0, total - done)
      : null;
};
// A new stage: its own clock, no estimate yet.
const stage = (step: string, extra?: Partial<JobState>): void =>
  set({phase: 'running', step, leftS: null, since: Date.now(), ...extra});

const fmtS = (ms: number): string =>
  ms < 60_000
    ? `${Math.round(ms / 1000)} s`
    : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;

// Progress shared by every note of a job.
type Ctx = {
  tick: (step: string, extra?: Partial<JobState>) => void;
  done: () => number; // work units done so far in the job
  unit: () => void; // one work unit done
  tmp: string[]; // scratch renders, deleted at the end of the job
};

class NoteFailed extends Error {
  constructor(
    message: string,
    readonly files: string[],
    readonly fatal = false, // the tablet stopped answering: stop the batch
  ) {
    super(message);
  }
}

const RENDER_TIMEOUT_MS = 120_000;
const MISTRAL_PARALLEL = 3;
const SAVE_EVERY = 10; // pages read by Mistral between two saves
const secs = (t0: number): string =>
  `${((Date.now() - t0) / 1000).toFixed(1)} s`;

const userMessage = (e: unknown): string =>
  e instanceof HostUnavailable
    ? 'the Supernote stopped answering (asleep?) — try again'
    : (e as Error).message;

// Save the note if it is the one open, then its signature (for the log).
const prepare = async (path: string): Promise<string> => {
  if ((await currentFilePath()) === path) {
    await (PluginNoteAPI as any).saveCurrentNote?.().catch(() => undefined);
  }
  return (await noteSignatures([path]))[path] ?? '';
};

// Export one note with the settings: the files written. Throws Stopped, or
// NoteFailed with the files already written.
const exportOne = async (
  req: JobRequest,
  s: Settings,
  ctx: Ctx,
  label: (step: string) => string,
  extra?: () => Partial<JobState>, // more state to publish with each step (the rows)
): Promise<NoteResult> => {
  const files: string[] = [];
  let superseded: string[] = [];
  let pngManifest: PngManifest | undefined;
  const renamed: Array<{from: string; to: string}> = [];
  const mistralWritten: string[] = [];
  const texts: string[] = []; // text files of this export (full paths)
  const mistralStats = {sent: 0, failed: 0, eur: 0};
  let textLeft = 0;
  const n = req.total;
  const pages0 = Array.from({length: n}, (_, k) => k);
  const stem = noteName(req.path);
  const tick = (step: string): void => ctx.tick(label(step), extra?.());
  const tNote = Date.now();
  // "Pass 1/3 · Text", "Pass 2/3 · PNG": the pages are read once per pass.
  const useMistral = s.mistralMd && !req.localOnly;
  const passes = [
    'Text',
    !req.localOnly && s.png && 'PNG',
    useMistral && 'Mistral',
  ].filter(Boolean) as string[];
  let mistralSummary = '';
  const pass = (nm: string): string =>
    passes.length > 1
      ? `Pass ${passes.indexOf(nm) + 1}/${passes.length} · ${nm}`
      : nm;
  try {
    // The tablet's text per page, the hint sent to Mistral with the image.
    const hints = new Map<number, string>();
    // a page's ink as read by the text pass, with the page's key then
    // 1.4.1: pages whose image did not change though their key did (the
    // note saved): page → its previous key
    const unchanged = new Map<number, {from: string; to: string}>();
    const inks = new Map<
      number,
      {key: string; typed: string[]; strokes: number}
    >();
    // 1.12.1: pages Mistral read in an older version, not read by the tablet
    // yet: often only saved again (same image), then never read at all
    const deferred = new Set<number>();
    // their older tablet reading, kept under its own key until the page is
    // read again (copied under the new key only when its image is the same)
    const keepOld = new Map<number, string>();
    let localStore: Awaited<ReturnType<typeof readLocalText>> | null = null;
    await journal(
      `note ${req.path} · ${n} page(s)${
        req.localOnly ? ' · private: read on the tablet only' : ''
      }`,
      true,
    );
    ctx.unit();
    tick('Preparing…');

    // 1. The tablet's reading of every page, kept in the plugin's memory. A
    // page read before with the same ink is not read again. Recognition
    // runs only for pages with no stored text, within this export's time.
    invalidateNoteCache(req.path);
    tick('Reading the stored text…');
    {
      const snap = await readNoteSnapshot(req.path);
      const keys = pageKeys(n, snap.ids, snap.revs);
      const local = await readLocalText(req.path);
      localStore = local;
      // 1.13.1: a note moved or renamed takes its pages' readings from
      // where they were (the same page, the same ink): not paid again
      if (useMistral) {
        const ad = await adoptReadings(req.path, keys, s.excluded).catch(
          () => null,
        );
        if (ad !== null && ad.pages > 0) {
          await journal(
            `  ${ad.pages} page reading(s) taken from ${ad.from
              .map(noteName)
              .join(', ')} (moved or renamed): not sent again`,
            true,
          ).catch(() => undefined);
        }
      }
      // An exported note's pages already read by Mistral need no hint.
      const mcache = useMistral ? await readTranscriptCache(req.path) : null;
      // 1.13: pages to read again: the tablet's text is their hint again
      const redo0 =
        mcache?.redo !== undefined
          ? openRedo(mcache.redo, keys, mcache.pages)
          : undefined;
      let recognized = 0;
      let reused = 0;
      let left = 0;
      for (const [i, p] of pages0.entries()) {
        checkStop();
        const key = keys[p] ?? '';
        const had = key !== '' ? local.pages[key] : undefined;
        let text: string | null = null;
        if (had !== undefined) {
          text = had.text;
          reused++;
        } else if (
          mcache !== null &&
          key !== '' &&
          !inRedo(redo0, key) &&
          findCached(mcache.pages, key, '') !== undefined
        ) {
          // Mistral read it already: nothing to read here (1.1.4: checked
          // first, reading a page's ink cost ~0.5 s for nothing).
          text = null;
        } else if (
          mcache !== null &&
          key !== '' &&
          !inRedo(redo0, key) &&
          hadOtherInk(mcache.pages, key)
        ) {
          // 1.12.1: read by Mistral in an older version: read here only if
          // its image changed (the Mistral pass knows; 200 s were spent on
          // a note the tablet had only saved again)
          deferred.add(p);
          text = null;
          // its older reading by the tablet stays its text until it is read
          // again (the same ink, most often)
          const id = key.slice(0, key.lastIndexOf('@') + 1);
          const older = Object.entries(local.pages)
            .filter(([k]) => k.startsWith(id))
            .sort(([, a], [, b]) => b.at - a.at)[0];
          if (older !== undefined) {
            keepOld.set(p, older[0]);
            local.pages[older[0]] = {...older[1], p}; // its page now
          }
        } else {
          const stored = snap.recogn.get(p) ?? '';
          const ink = await pageInk(req.path, p);
          inks.set(p, {key, ...ink}); // for the Mistral pass (~0.5 s a page)
          if (stored.trim().length > 0) {
            text = mergeTyped(ink.typed, stored);
          } else if (ink.strokes === 0 || snap.blank.includes(p)) {
            text = ink.typed.join('\n');
          } else if (recognizeLeftMs <= 0) {
            left++;
            if (ink.typed.length > 0) {
              hints.set(p, ink.typed.join('\n'));
            }
          } else {
            tick(`${pass('Text')} · recognizing page ${p + 1} · ${i + 1}/${n}`);
            const t0 = Date.now();
            const r = await recognizePage(req.path, p);
            recognizeLeftMs -= Date.now() - t0;
            if (r.ok) {
              text = r.blank ? '' : r.text;
              recognized++;
            } else {
              warn(TAG, `page ${p + 1}: recognition failed (${r.error})`);
              left++;
            }
          }
        }
        if (text !== null && key !== '') {
          local.pages[key] = {text, at: had?.at ?? Date.now(), p};
        }
        if (text !== null && text.trim().length > 0) {
          hints.set(p, text);
        }
        ctx.unit();
        tick(`${pass('Text')} · page ${p + 1} · ${i + 1}/${n}`);
      }
      checkStop();
      local.private = req.localOnly;
      await writeLocalText(
        local,
        new Set([...keys.filter(k => k !== ''), ...keepOld.values()]),
      );
      recognizePending += left;
      textLeft = left;
      journal(
        `  text: ${reused} known, ${recognized} recognized${
          left > 0 ? `, ${left} left for a later export` : ''
        } in ${secs(tNote)}`,
        true,
      );
    }
    if (req.localOnly) {
      return {
        files,
        superseded,
        renamed,
        mistralWritten,
        mistralSummary,
        mistral: mistralStats,
        texts,
        textLeft,
      };
    }

    // One folder per notebook, in the folders mirrored from the tablet:
    // "<Note>/" holds the transcript, "<Note>/pages/" the page images and
    // the PDF.
    const parent = await destDir(s, req.path);
    const dir = `${parent}/${stem}`;
    {
      const mk = await native()
        ?.mkdirs?.(dir)
        .catch(() => null);
      if (mk?.success !== true && !(await exists(dir))) {
        throw new Error(`cannot create the folder ${dir}`);
      }
    }
    const srcDir = `${dir}/${PAGES_DIR}`;
    if (s.png) {
      const mk = await native()
        ?.mkdirs?.(srcDir)
        .catch(() => null);
      if (mk?.success !== true && !(await exists(srcDir))) {
        throw new Error(`cannot create the folder ${srcDir}`);
      }
    }

    // 2. Renders → page images (PNG)
    if (s.png) {
      const priv = await pluginDir();
      if (priv === null) {
        throw new Error('no private folder for the page images');
      }
      const render = async (
        p: number,
        times: 1 | 2,
        white: boolean,
      ): Promise<string> => {
        const out = `${priv}/render-${Date.now()}-${p}.png`;
        ctx.tmp.push(out);
        const t0 = Date.now();
        const r = await withTimeout(
          (PluginFileAPI as any).generateNotePng({
            notePath: req.path,
            page: p,
            times,
            pngPath: out,
            type: white ? 1 : 0,
          }),
          RENDER_TIMEOUT_MS,
          `rendering page ${p + 1}`,
        );
        if (!succeeded(r)) {
          throw new Error(`page ${p + 1} could not be rendered`);
        }
        // The first page, then every 25th: a journal line with the memory
        // costs ~2 s on the tablet (journal 2026-11-13: 4 s a page while logged).
        const k = ctx.tmp.length;
        if (k === 1 || k % 25 === 0) {
          journal(`  render page ${p + 1} ×${times} in ${secs(t0)}`, true);
        }
        return out;
      };
      if (s.png) {
        // v0.3.9: the PNGs of a note go in their own folder. A whole-note
        // export names them after the note ("Réunion/Réunion_p012.png") and
        // only renders new or edited pages; a range or a custom name is a
        // plain export in a folder named like its files.
        const base = stem;
        const pngDir = srcDir;
        const mk = await native()
          ?.mkdirs?.(pngDir)
          .catch(() => null);
        if (mk?.success !== true && !(await exists(pngDir))) {
          throw new Error(`cannot create the folder ${pngDir}`);
        }
        const step = (p: number, i: number): void =>
          tick(`${pass('PNG')} · page ${p + 1} · ${i + 1}/${n}`);
        // false: the page's previous image is the same, byte for byte (the
        // page only moved in the file when the note was saved): kept
        const writePng = async (
          p: number,
          file: string,
          prev: string | null,
        ): Promise<boolean> => {
          const src = await render(p, PNG_SCALE, PNG_WHITE);
          if (prev !== null) {
            const same = await native()
              ?.sameFiles?.(src, `${pngDir}/${prev}`)
              .catch(() => null);
            if (same?.success === true && same.same === true) {
              return false;
            }
          }
          const r = await native()?.copyFile?.(src, `${pngDir}/${file}`);
          if (r?.success !== true) {
            throw new Error(`could not write ${file}`);
          }
          files.push(`${PAGES_DIR}/${file}`);
          return true;
        };
        {
          const snap = await readNoteSnapshot(req.path);
          const keys = pageKeys(req.total, snap.ids, snap.revs);
          const old = (await readExportLog())[req.path]?.png;
          const nowP = {dir: pngDir, scale: PNG_SCALE, white: PNG_WHITE};
          const listed = (await listDirNative(pngDir)) ?? [];
          const onDisk = new Set(listed.map(e => e.name));
          const fileTime = new Map(listed.map(e => [e.name, e.mtime]));
          const nm = (p: number): string => pagePngName(base, p, req.total);
          const plan = planPngs(old, keys, nowP, nm, onDisk);
          const oldAt = new Map(
            (old?.pages ?? []).map(r => [r.file, r.at] as [string, number]),
          );
          const recs: PngRec[] = [];
          const render2: number[] = [...plan.render];
          // Moves go through a temporary name: with a page inserted, file 2
          // becomes 3 while 3 becomes 4.
          const staged: Array<{page: number; from: string; to: string}> = [];
          for (const m of plan.moves) {
            const r = await native()?.renameFile?.(
              `${pngDir}/${m.from}`,
              `${pngDir}/${m.to}.mv`,
            );
            if (r?.success === true) {
              staged.push(m);
            } else {
              render2.push(m.page);
            }
          }
          for (const f of plan.remove) {
            await native()
              ?.deleteFile?.(`${pngDir}/${f}`)
              .catch(() => undefined);
            superseded.push(`${pngDir}/${f}`);
          }
          for (const m of staged) {
            const r = await native()?.renameFile?.(
              `${pngDir}/${m.to}.mv`,
              `${pngDir}/${m.to}`,
            );
            if (r?.success === true) {
              recs[m.page] = {
                file: m.to,
                key: keys[m.page] ?? '',
                at: oldAt.get(m.from) ?? Date.now(),
              };
              renamed.push({
                from: `${pngDir}/${m.from}`,
                to: `${pngDir}/${m.to}`,
              });
            } else {
              await native()
                ?.deleteFile?.(`${pngDir}/${m.to}.mv`)
                .catch(() => undefined);
              render2.push(m.page);
            }
          }
          for (const p of plan.keep) {
            recs[p] = {
              file: nm(p),
              key: keys[p] ?? '',
              at: oldAt.get(nm(p)) ?? Date.now(),
            };
          }
          render2.sort((x, y) => x - y);
          const toRender = new Set(render2);
          for (let k = 0; k < req.total - toRender.size; k++) {
            ctx.unit(); // kept or renamed: no render
          }
          for (const [i, p] of render2.entries()) {
            checkStop();
            step(p, i);
            const prev = onDisk.has(nm(p))
              ? previousImage(old, keys, p, nm, nowP, fileTime.get(nm(p)))
              : null;
            const wrote = await writePng(p, nm(p), prev?.file ?? null);
            if (!wrote && prev !== null) {
              // the same page, unchanged: its file and date stay, and its
              // transcript is taken from its previous place in the file
              unchanged.set(p, {from: prev.key, to: keys[p] ?? ''});
              recs[p] = {
                file: nm(p),
                key: keys[p] ?? '',
                at: oldAt.get(nm(p)) ?? Date.now(),
              };
            } else {
              recs[p] = {file: nm(p), key: keys[p] ?? '', at: Date.now()};
            }
            ctx.unit();
          }
          pngManifest = {
            ...nowP,
            pages: Array.from(
              {length: req.total},
              (_, p) => recs[p] ?? {file: nm(p), key: '', at: Date.now()},
            ),
          };
          journal(
            `  PNG: ${plan.keep.length} unchanged, ${renamed.length} renamed, ${render2.length} rendered, ${plan.remove.length} removed`,
            true,
          );
        }
      }
      // This note's renders are no longer needed: free the space now (a batch
      // may render hundreds of pages).
      for (const t of ctx.tmp.splice(0)) {
        await native()
          ?.deleteFile?.(t)
          .catch(() => undefined);
      }
    }
    // 3. Mistral transcript (v0.4.0): page image + the tablet's text as a
    // hint + the glossary → the chosen model. A page already transcribed
    // with the same ink and model comes from the cache: nothing is sent.
    if (useMistral) {
      const key = await getApiKey();
      if (key === null) {
        throw new Error('no Mistral API key — add one in Settings');
      }
      if (!(await ensureInternetPermission())) {
        throw new Error(
          'internet access refused — Mistral transcript not made',
        );
      }
      const priv = await pluginDir();
      if (priv === null) {
        throw new Error('no private folder for the page images');
      }
      const spec = modelSpec(s.mistralModel, s.mistralCustom);
      if (spec.id.length === 0) {
        throw new Error('no Mistral model id — type one in Settings');
      }
      const files0 = await readPromptFiles();
      const system = systemPrompt(files0.prompt ?? '', await readGlossary());
      invalidateNoteCache(req.path);
      const snap = await readNoteSnapshot(req.path);
      const keys = pageKeys(req.total, snap.ids, snap.revs);
      // 1.3.5: the note's pages could not be read: no key matches the
      // cache, so every page would be sent and paid again
      if (req.total > 0 && keys.every(k => k === '')) {
        throw new Error(
          "the tablet could not tell this note's pages apart, so Mistral would be paid again for every page: nothing sent. Open the note once, then export again",
        );
      }
      const cache = await readTranscriptCache(req.path);
      // 1.13: a note to read again: its pages settled now (see redo.ts)
      if (cache.redo !== undefined) {
        cache.redo = openRedo(cache.redo, keys, cache.pages);
      }
      const out = new Map<number, TranscriptPage>();
      const redoPages: number[] = []; // 1.13: pages sent to be read again
      let sent = 0;
      let fromCache = 0;
      let reKeyed = 0; // 1.4.1: same image, only saved at a new place
      let failed = 0;
      let gaveUp = 0; // cut twice before: not sent again
      let fellBack = 0;
      let eur = 0;
      const inFlight = new Set<Promise<void>>();
      let cacheSaved = true;
      // 1.13.1: saved every few pages read, not only at the end: a plugin
      // killed in the middle loses only these (paid again)
      let readSinceSave = 0;
      // One page read by one model. OCR 4 reads the image alone (no prompt,
      // glossary or hint); the chat models get all three.
      const callModel = async (
        sp: typeof spec,
        png: string,
        hint: string,
      ): Promise<
        | {ok: true; text: string; truncated?: boolean}
        | {ok: false; reason: string}
      > =>
        sp.kind === 'ocr'
          ? mistralRequest(nativeFileFetch(png), key.key, '/v1/ocr', {
              body: ocrBody(sp.id),
            }).then(x =>
              x.ok ? {ok: true as const, text: ocrMarkdown(x.data)} : x,
            )
          : sendChat(
              nativeFileFetch(png),
              {
                apiKey: key.key,
                model: sp.id,
                maxTokens: sp.maxTokens,
                extra: sp.extra,
              },
              pageRequest(system, hint, sp.maxTokens),
            );
      const ask = async (
        p: number,
        png: string,
        hint: string,
        mine = true, // false: the page image of the export, not deleted
      ): Promise<void> => {
        let used = spec;
        let r = await callModel(spec, png, hint);
        // v0.5.9: a page Ministral cannot finish (cut at its token limit — it
        // looped — or refused) is read once more by Medium.
        if ((!r.ok || r.truncated === true) && s.mistralModel === 'ministral') {
          used = MODELS.medium;
          r = await callModel(used, png, hint);
          fellBack++;
        }
        if (mine) {
          await native()
            ?.deleteFile?.(png)
            .catch(() => undefined);
        }
        if (r.ok && !r.truncated) {
          const md = cleanAnswer(r.text);
          out.set(
            p,
            md.length > 0
              ? {page0: p, kind: 'text', md, model: used.id}
              : {page0: p, kind: 'blank'},
          );
          if (keys[p] !== '') {
            // the same ink read again (↻, another model): its date stays
            const same = findCached(cache.pages, keys[p], '');
            // One entry per page: another model's older reading goes.
            for (const k of otherModelKeys(cache.pages, keys[p], used.id)) {
              delete cache.pages[k];
            }
            const mod =
              same !== undefined
                ? same.mod
                : hadOtherInk(cache.pages, keys[p])
                ? Date.now()
                : undefined;
            cache.pages[cacheKey(keys[p], used.id)] = {
              md,
              at: Date.now(),
              p,
              ...(mod !== undefined ? {mod} : {}),
            };
            redoDone(cache.redo, keys[p]); // saved with its reading
            if (++readSinceSave >= SAVE_EVERY) {
              readSinceSave = 0;
              await writeTranscriptCache(cache).catch(() => false);
            }
          }
          sent++;
        } else {
          const reason = r.ok ? 'answer cut at the token limit' : r.reason;
          out.set(p, {page0: p, kind: 'failed', reason, fallback: hint});
          failed++;
          if (r.ok && keys[p] !== '') {
            const ck = cacheKey(keys[p], spec.id);
            cache.cut = {...cache.cut, [ck]: (cache.cut?.[ck] ?? 0) + 1};
          }
          warn(TAG, `Mistral page ${p + 1}: ${reason}`);
        }
        ctx.unit();
      };
      try {
        for (const [i, p] of pages0.entries()) {
          checkStop();
          // A page already read keeps its text, whichever model read it.
          // 1.13: a page to read again is sent, whatever is cached
          const again = inRedo(cache.redo, keys[p]);
          if (again) {
            redoPages.push(p);
          }
          let hit = again
            ? undefined
            : findCached(cache.pages, keys[p], spec.id);
          // 1.4.1: the same page, only saved at a new place (its image is
          // identical): its transcript is kept under its new key, not paid
          // again
          const was = unchanged.get(p);
          if (
            hit === undefined &&
            !again &&
            was !== undefined &&
            keys[p] !== '' &&
            was.to === keys[p] // the very key whose image was compared
          ) {
            const before = findCached(cache.pages, was.from, spec.id);
            if (before !== undefined) {
              cache.pages[cacheKey(keys[p], before.model)] = {
                md: before.md,
                at: Date.now(),
                p,
                // only saved again: its change date stays
                ...(before.mod !== undefined ? {mod: before.mod} : {}),
                // 1.13: and its correction by hand stays one
                ...(before.orig !== undefined ? {orig: before.orig} : {}),
              };
              // (its previous place stays: after a Stop, the record of the
              // note still points at it, and the next run looks there)
              hit = before;
              reKeyed++;
              // the same image: its older tablet reading is this ink's
              const old = keepOld.get(p);
              if (localStore !== null && old !== undefined) {
                const e = localStore.pages[old];
                if (e !== undefined) {
                  localStore.pages[keys[p]] = {...e, p};
                  await writeLocalText(localStore).catch(() => false);
                }
              }
            }
          }
          if (hit !== undefined) {
            out.set(
              p,
              hit.md.length > 0
                ? {page0: p, kind: 'text', md: hit.md, model: hit.model}
                : {page0: p, kind: 'blank'},
            );
            fromCache++;
            ctx.unit();
            continue;
          }
          // the same page with the same ink as then (written on since, or a
          // page inserted before it: read again)
          const seen = inks.get(p);
          const ink =
            seen !== undefined && seen.key !== '' && seen.key === keys[p]
              ? seen
              : await pageInk(req.path, p);
          let hint =
            hints.get(p) ?? mergeTyped(ink.typed, snap.recogn.get(p) ?? '');
          // 1.12.1: a page held back by the text pass, really changed: the
          // tablet's reading now (the hint), within the export's time
          if (
            deferred.has(p) &&
            (snap.recogn.get(p) ?? '').trim() === '' &&
            ink.strokes > 0 &&
            !snap.blank.includes(p) &&
            recognizeLeftMs > 0
          ) {
            tick(`${pass('Text')} · recognizing page ${p + 1}`);
            const tr = Date.now();
            const r = await recognizePage(req.path, p);
            recognizeLeftMs -= Date.now() - tr;
            if (r.ok) {
              const text = r.blank ? '' : r.text;
              if (text.trim() !== '') {
                hint = mergeTyped(ink.typed, text);
              }
              // kept as the tablet's reading of this ink (search, links)
              if (localStore !== null && keys[p] !== '') {
                localStore.pages[keys[p]] = {text, at: Date.now(), p};
                await writeLocalText(localStore).catch(() => false);
              }
            }
          } else if (
            deferred.has(p) &&
            localStore !== null &&
            keys[p] !== '' &&
            (snap.recogn.get(p) ?? '').trim() !== ''
          ) {
            // 1.12.2: a changed page of a real-time recognition note: the
            // tablet's stored text of this ink replaces the older one kept
            // (a date stamp written on it is found by the recordings)
            localStore.pages[keys[p]] = {
              text: mergeTyped(ink.typed, snap.recogn.get(p) ?? ''),
              at: Date.now(),
              p,
            };
            await writeLocalText(localStore).catch(() => false);
          }
          if (ink.strokes === 0 && hint.trim().length === 0) {
            out.set(p, {page0: p, kind: 'blank'});
            if (keys[p] !== '') {
              cache.pages[cacheKey(keys[p], spec.id)] = {
                md: '',
                at: Date.now(),
                p,
                ...(findCached(cache.pages, keys[p], '') === undefined &&
                hadOtherInk(cache.pages, keys[p])
                  ? {mod: Date.now()}
                  : {}),
              };
              redoDone(cache.redo, keys[p]);
            }
            ctx.unit();
            continue;
          }
          // cut twice at the token limit with this ink and model: sent no
          // more (each try was billed, and the note stayed "modified")
          if (
            keys[p] !== '' &&
            (cache.cut?.[cacheKey(keys[p], spec.id)] ?? 0) >= 2
          ) {
            out.set(p, {
              page0: p,
              kind: 'failed',
              reason:
                'too long for the model twice: kept as the tablet read it (sent again when its ink changes)',
              fallback: hint,
            });
            gaveUp++;
            redoDone(cache.redo, keys[p]); // never paid a third time
            ctx.unit();
            continue;
          }
          tick(`${pass('Mistral')} · page ${p + 1} · ${i + 1}/${n}`);
          // 1.3.12: the page image this export just wrote (same ink, ×1 on
          // white, upright) is the one Mistral gets: the page was drawn a
          // second time for it
          const sideways = snap.landscape.includes(p);
          const rec = pngManifest?.pages[p];
          if (
            PNG_SCALE === 1 &&
            PNG_WHITE &&
            !sideways &&
            pngManifest !== undefined &&
            rec !== undefined &&
            rec.key !== '' &&
            rec.key === keys[p] &&
            (await exists(`${pngManifest.dir}/${rec.file}`))
          ) {
            const shared = `${pngManifest.dir}/${rec.file}`;
            const job = ask(p, shared, hint, false).catch(e => {
              out.set(p, {
                page0: p,
                kind: 'failed',
                reason: String((e as Error).message ?? e),
                fallback: hint,
              });
              failed++;
            });
            const tracked: Promise<void> = job.finally(() =>
              inFlight.delete(tracked),
            );
            inFlight.add(tracked);
            if (inFlight.size >= MISTRAL_PARALLEL) {
              await Promise.race(inFlight);
            }
            continue;
          }
          const png = `${priv}/mistral-${Date.now()}-${p}.png`;
          const rr = await withTimeout(
            (PluginFileAPI as any).generateNotePng({
              notePath: req.path,
              page: p,
              times: 1,
              pngPath: png,
              type: 1,
            }),
            RENDER_TIMEOUT_MS,
            `rendering page ${p + 1}`,
          );
          if (!succeeded(rr)) {
            out.set(p, {
              page0: p,
              kind: 'failed',
              reason: 'the page could not be rendered',
              fallback: hint,
            });
            failed++;
            ctx.unit();
            continue;
          }
          // v0.5.9: a page turned to landscape on the tablet is rendered on
          // a portrait canvas: turn it upright, and drop the tablet's hint
          // (it read the page sideways: noise).
          if (sideways) {
            await native()
              ?.rotatePng?.(png, 90)
              .catch(() => null);
          }
          const job = ask(p, png, sideways ? '' : hint).catch(e => {
            out.set(p, {
              page0: p,
              kind: 'failed',
              reason: String((e as Error).message ?? e),
              fallback: hint,
            });
            failed++;
          });
          const tracked: Promise<void> = job.finally(() =>
            inFlight.delete(tracked),
          );
          inFlight.add(tracked);
          if (inFlight.size >= MISTRAL_PARALLEL) {
            await Promise.race(inFlight);
          }
        }
      } finally {
        // Even on Stop: the pages already paid for are kept.
        await Promise.all(inFlight).catch(() => undefined);
        // 1.13: a page to read again that failed (or was given up) keeps
        // its reading before in the .md; tried twice at most (each try may
        // have been billed)
        for (const p of redoPages) {
          if (out.get(p)?.kind !== 'failed') {
            continue;
          }
          redoFailed(cache.redo, keys[p]);
          const before = findCached(cache.pages, keys[p], spec.id);
          if (before !== undefined) {
            out.set(
              p,
              before.md.length > 0
                ? {page0: p, kind: 'text', md: before.md, model: before.model}
                : {page0: p, kind: 'blank'},
            );
          }
        }
        cache.redo = closeRedo(cache.redo);
        if (cache.redo === undefined) {
          delete cache.redo;
        }
        // 1.13.2: read in full again after a Delete: back to normal
        if (cache.fresh === true && !stopAsked && failed === 0) {
          delete cache.fresh;
        }
        cacheSaved = await writeTranscriptCache(cache).catch(() => false);
        // the readings first, then the mark: in between, a free run at most
        if (cacheSaved && cache.redo === undefined) {
          await clearRedoFlag(req.path).catch(() => undefined);
        }
      }
      // 1.3.5: pages paid but not kept: say it, and keep the note "modified"
      // (not recorded as exported). After the finally, so a Stop stays a Stop.
      if (!cacheSaved && sent > 0) {
        throw new Error(
          'the Mistral pages could not be saved in the plugin (storage full?)',
        );
      }
      eur = spec.eurPer1000 !== undefined ? (sent * spec.eurPer1000) / 1000 : 0;
      const pages = pages0
        .map(p => out.get(p))
        .filter((x): x is TranscriptPage => x !== undefined);
      const base = stem;
      const writeIfChanged = async (
        name: string,
        content: string,
      ): Promise<void> => {
        const path = `${dir}/${name}`;
        texts.push(path);
        const cur = await readTextFileUtf8(path).catch(() => null);
        if (cur !== null && sameTranscript(cur, content)) {
          return; // unchanged (but its export date): keep the file and its date
        }
        if (!(await writeTextAtomic(path, content))) {
          throw new Error(`could not write ${name}`);
        }
        files.push(name);
        mistralWritten.push(path);
      };
      const pinfo = await pageInfoOf(s, req.path, snap, cache).catch(e => {
        warn(TAG, `page info: ${(e as Error).message}`);
        return null;
      });
      if (pinfo?.fileId !== undefined) {
        exportedIds.push(req.path);
      }
      const slash = req.path.lastIndexOf('/');
      const mtime = (
        (await listDirNative(req.path.slice(0, slash))) ?? []
      ).find(e => e.name === req.path.slice(slash + 1));
      await writeIfChanged(
        `${base}_Mistral.md`,
        await buildMd(
          s,
          'notes',
          `${dir}/${base}_Mistral.md`,
          // 1.12: titles, dates, links from the .note (not a private one)
          withPageInfo(
            composeMistralMd(noteName(req.path), spec.label, pages, n, {
              exportedAt: ymd(new Date()),
              modifiedAt:
                typeof mtime?.mtime === 'number' && mtime.mtime > 0
                  ? `${ymd(new Date(mtime.mtime))} ${hmColon(
                      new Date(mtime.mtime),
                    )}`
                  : undefined,
              notePath: req.path.replace(/^\/storage\/emulated\/0\//, ''),
              image: s.png ? p => pagePngName(base, p, n) : undefined,
              // 1.10: the tablet's stars and keywords
              stars: snap.stars,
              keywords: snap.kws,
              // 1.11: when the page was created (its id, kept by the tablet)
              created: p => {
                const t = pageIdTime(snap.ids.get(p));
                return t === null ? undefined : stampOf(t);
              },
            }),
            pinfo?.info ?? (() => null),
            s.mdStyle,
          ),
        ),
      );
      mistralStats.sent = sent;
      mistralStats.failed = failed;
      mistralStats.eur = eur;
      mistralSummary = `Mistral: ${sent} page${sent === 1 ? '' : 's'} sent${
        spec.eurPer1000 !== undefined && sent > 0
          ? ` (≈ ${eur < 0.01 ? '< 0.01' : eur.toFixed(2)} €)`
          : ''
      }, ${fromCache} unchanged${
        reKeyed > 0 ? ` (${reKeyed} only saved again by the tablet)` : ''
      }${fellBack > 0 ? `, ${fellBack} read again by Medium` : ''}${
        failed > 0 ? `, ${failed} failed (retried next time)` : ''
      }${
        gaveUp > 0
          ? `, ${gaveUp} too long for the model (tablet text kept)`
          : ''
      }`;
      journal(`  ${mistralSummary} · model ${spec.id}`, true);
    }
    logAlways(
      `${TAG} ${noteName(req.path)}: ${n} page(s) → ${files.join(
        ', ',
      )} in ${dir}`,
    );
    await journal(
      `  done in ${secs(tNote)}: ${files.length} file(s) written`,
      true,
    );
    return {
      files,
      png: pngManifest,
      superseded,
      renamed,
      mistralWritten,
      mistralSummary,
      mistral: mistralStats,
      texts,
      textLeft,
    };
  } catch (e) {
    if (e instanceof Stopped) {
      await journal(`  stopped after ${secs(tNote)}`);
      throw new NoteFailed('stopped', files);
    }
    await journal(
      `  FAILED after ${secs(tNote)}: ${(e as Error).message}`,
      true,
    );
    throw new NoteFailed(userMessage(e), files, e instanceof HostUnavailable);
  }
};

// Run a job: the shared setup and teardown around `work`.
// 1.11.2: the files of the notes gone from the tablet, for the index of
// this run (the batch takes them; otherwise runJob writes it)
let goneForIndex: string[] = [];
// 1.12: the notes exported by this run (the notes linking to them are
// rewritten after it: a page moved, a note renamed)
let exportedIds: string[] = [];

const runJob = async (
  work: (s: Settings, ctx: Ctx, t0: number) => Promise<void>,
  first: Partial<JobState>,
  units: (s: Settings) => number,
): Promise<void> => {
  // 1.3.19: never while Settings rebuilds the .md files (the same files)
  if (ownWorkRunning() !== '') {
    withAudio = false;
    retryRun = null;
    set({
      ...IDLE,
      ...first,
      phase: 'error',
      step: '',
      message: `⚠️ ${ownWorkRunning()} is running in Settings: export when it is done.`,
    });
    return;
  }
  // what this run was asked to do besides its work (a Retry asks the same)
  const wantAudio = withAudio;
  const t0 = Date.now();
  // 1.3.5: running from the tap on (before the first await), so a second
  // tap starts nothing and a Stop is not lost
  set({phase: 'running', step: 'Starting…', leftS: null, since: t0});
  // v0.6: every export refreshes the list of folder and file names the
  // search finds (a walk of Note and Document, in the background).
  const s = await readSettings(); // after the permission gate
  // 1.3.5: settings.json unreadable: the defaults have no exclusion, so a
  // private note would be sent to Mistral and written to the export
  if (settingsBroken()) {
    withAudio = false;
    set({
      ...IDLE,
      ...first,
      phase: 'error',
      step: '',
      message: settingsDamaged()
        ? '⚠️ The settings were restored from the backup or reset (a reinstall, or a damaged file): nothing is exported yet. Open Settings (⚙): check them, above all the private notes, then tap "They are right". After a reinstall, also import the backup (Export & backups → Plugin cache backup → Import backup), so nothing is paid twice.'
        : '⚠️ The settings could not be read (settings.json): nothing is exported. Close and reopen the plugin.',
    });
    return;
  }
  refreshNames().catch(() => undefined);
  const total = units(s);
  let done = 0;
  let eta = makeEta();
  const ctx: Ctx = {
    tick: (step, extra) =>
      set({...extra, step, done, total, leftS: eta(done, total)}),
    done: () => done,
    unit: () => {
      done++;
    },
    tmp: [],
  };
  retryRun = null;
  recognizeLeftMs = RECOGNIZE_BUDGET_MS;
  forgetReadingsIndex(); // 1.13.1: the readings as they are now
  recognizePending = 0;
  set({
    ...IDLE,
    phase: 'running',
    step: 'Saving the note…',
    total,
    since: Date.now(),
    ...first,
  });
  // 1.6: the steps after the work are listed from the start
  set({
    pkg: s.changes ? [waitingRow('Change package')] : [],
    backup: backupStepNames(s).map(([, name]) => waitingRow(name)),
  });
  await openJournal(USER_DIR).catch(() => undefined);
  const keyName = (await getApiKey().catch(() => null))?.source;
  await journal(
    `=== ${first.note ?? ''} · ${[
      keyName !== undefined && `key "${keyName}"`,
      s.mistralMd && `Mistral ${s.mistralModel}`,
      s.png && `PNG ×${PNG_SCALE}`,
    ]
      .filter(Boolean)
      .join(' + ')}`,
    true,
  );
  await heartbeatAcquire();
  await keepAwakeAcquire();
  let pkgFailed = false;
  try {
    resetChanges();
    setPackageRun(true); // what is written now goes in this run's package
    // "Do all" (1.6): the mic is copied FIRST, so it can be unplugged early;
    // then the notes; then the recordings are transcribed, so a recording
    // finds the stamped page of a note written in the same run.
    const audioRun = withAudio && !stopAsked;
    withAudio = false;
    let prepFailed: string[] = [];
    if (audioRun) {
      prepFailed = await prepareRecordings(s);
      // the notes' own clock: the time spent on the recordings is not theirs
      eta = makeEta();
      set({leftS: null, since: Date.now(), done: 0, total});
    }
    // 1.11.2: the notes no longer on the tablet (moved, renamed, deleted):
    // their export goes, here and on the PC (the change package)
    let gone: GoneNotes = {names: [], files: []};
    if (audioRun) {
      gone = await forgetGoneNotes(s).catch(e => {
        warn(TAG, `gone notes: ${(e as Error).message}`);
        return {names: [], files: []};
      });
      // (already in the change package: forgetGoneNotes put them there)
      goneForIndex = gone.files;
    }
    exportedIds = [];
    await work(s, ctx, t0);
    {
      const linked = stopAsked
        ? [] // stopped: they follow at the next run
        : await notesLinkingTo(exportedIds).catch(() => []);
      if (linked.length > 0) {
        const {refreshNotes} =
          require('./mdRebuild') as typeof import('./mdRebuild');
        const n = await refreshNotes(s, linked, () => stopAsked).catch(e => {
          warn(TAG, `links: ${(e as Error).message}`);
          return 0;
        });
        if (n > 0) {
          await journal(
            `  Links: ${n} note(s) linking to the notes exported rewritten`,
          ).catch(() => undefined);
        }
      }
    }
    if (goneForIndex.length > 0) {
      // the work wrote no index: the gone notes leave it now
      await writeExportIndex(t0, goneForIndex).catch(() => undefined);
    }
    goneForIndex = [];
    if (gone.names.length > 0) {
      report(
        true,
        `No longer on the tablet: ${gone.names.join(', ')} — export removed`,
      );
    }
    // the work's own line (the notes)
    {
      const head = state.message.split('\n')[0].replace(/^.*? — /, '');
      if (head !== '') {
        const again = retryRun as (() => boolean) | null;
        report(
          state.phase === 'done' && state.failed.length === 0 && again === null,
          /^\d+ of \d+ note|^Nothing new/.test(head) ? `Notes: ${head}` : head,
        );
      }
    }
    if (audioRun) {
      // its stages run the bar again: the work's end (done, error) is kept
      const end = {phase: state.phase};
      // the notes' pages are read once for every recording of the run
      const audio = await notePagesOnce(() =>
        transcribeRecordings(s, t0, prepFailed),
      );
      set({phase: end.phase, step: ''});
      if (audio.note !== '') {
        report(audio.failed.length === 0, audio.note);
        set({
          message: `${state.message}\n${audio.note}`,
          failed: [...state.failed, ...audio.failed],
        });
      }
    }
    // v0.15.0: the change package of this export (even a stopped one: what
    // it wrote is in the export folder), before the backups.
    if (s.changes) {
      const end = {phase: state.phase, message: state.message};
      const tp = Date.now();
      stage('Writing the change package…', {
        done: 0,
        total: 0,
        pkg: state.pkg.map(r => ({...r, state: 'running'})),
      });
      // null: nothing changed for the PC (no package), or it failed
      let threw = false;
      const pkg = await writeChangePackage(s, t0, first.note ?? '').catch(e => {
        warn(TAG, `change package: ${(e as Error).message}`);
        threw = true;
        return null;
      });
      pkgFailed = threw || (pkg !== null && pkg.failed > 0);
      // its README and index for the PC (the folder copied there)
      await writePcGuides(s).catch(() => undefined);
      // what is written from now on (a correction during the backups) goes
      // in a package of its own, not in this one, already written
      setPackageRun(false);
      set({
        pkg: state.pkg.map(r => ({
          ...r,
          state: pkgFailed ? 'failed' : 'done',
          secs: Math.round((Date.now() - tp) / 1000),
          error: threw
            ? 'could not be written'
            : pkg === null
            ? 'nothing new'
            : pkg.failed > 0
            ? `${pkg.failed} not copied`
            : plural(pkg.set.written.length, 'file'),
        })),
      });
      if (pkg !== null) {
        report(
          !pkgFailed,
          `Change package: ${pkg.set.written.length} file${
            pkg.set.written.length === 1 ? '' : 's'
          }, ${pkg.set.deleted.length} deleted${
            pkg.failed > 0 ? `, ${pkg.failed} NOT copied` : ''
          }`,
        );
      } else if (threw) {
        report(false, 'Change package: could not be written');
      }
      set({
        phase: end.phase,
        step: '',
        message:
          pkg === null
            ? end.message
            : `${end.message}\nChange package: ${pkg.dir.replace(
                /^\/storage\/emulated\/0\//,
                '',
              )} (${pkg.set.written.length} file${
                pkg.set.written.length === 1 ? '' : 's'
              }, ${pkg.set.deleted.length} deleted${
                pkg.failed > 0 ? `, ${pkg.failed} NOT copied` : ''
              })`,
      });
    }
    // v0.10.0: then the backups ticked in Settings → Export & backups (not after Stop).
    if (
      (s.autoCacheBackup || s.autoSdCopy || s.autoKDrive) &&
      state.phase !== 'stopped' &&
      !stopAsked
    ) {
      const end = {phase: state.phase, message: state.message};
      const keys = backupStepNames(s);
      const bkEta = makeEta();
      stage('Backing up…', {done: 0, total: 1000});
      // the SD card and kDrive copies share one listing of the storage
      shareListing(true);
      const said = await backupAfterExport(
        s,
        step => set({step}),
        (k, patch) => {
          const i = keys.findIndex(([key]) => key === k);
          if (i >= 0) {
            const backup = state.backup.map((r, j) =>
              j === i ? {...r, ...patch} : r,
            );
            // the backups' mean progress, for the bar and the time left
            const f =
              backup.reduce(
                (a, r) =>
                  a +
                  (r.state === 'waiting'
                    ? 0
                    : r.state === 'running'
                    ? r.frac
                    : 1),
                0,
              ) / Math.max(1, backup.length);
            set({
              backup,
              done: Math.round(f * 1000),
              leftS: f > 0.02 ? bkEta(f, 1) : null,
            });
          }
        },
        () => stopAsked,
      ).finally(() => shareListing(false));
      set({
        phase: end.phase,
        step: '',
        message:
          said.text === '' ? end.message : `${end.message}\n${said.text}`,
        report: [...state.report, ...said.lines],
      });
    }
  } catch (e) {
    warn(TAG, `unexpected: ${(e as Error).message}`);
    set({
      phase: 'error',
      leftS: null,
      message: `Export failed: ${userMessage(e)}`,
    });
    report(false, `Export failed: ${userMessage(e)}`);
  } finally {
    goneForIndex = []; // never into a later run
    exportedIds = [];
    setPackageRun(false);
    await flushExportLog().catch(() => false);
    markJobEnd(); // what the window shows of notes and documents is redone
    // 1.3.5: a Retry does what this run was asked to do besides its work
    // (retryRun is set by the work, which TypeScript cannot see)
    const again = retryRun as (() => boolean) | null;
    if (again !== null) {
      retryRun = () => {
        withAudio = wantAudio;
        return again();
      };
    }
    // 1.3.12: a Stop is a stop, whatever was running (the recordings of a
    // "Do all" with no note to export ended with ✅)
    if (stopAsked && state.phase === 'done') {
      set({phase: 'stopped'});
    }
    for (const t of ctx.tmp) {
      await native()
        ?.deleteFile?.(t)
        .catch(() => undefined);
    }
    await keepAwakeRelease();
    await heartbeatRelease();
    // 1.6: a step listed at the start but never reached (a Stop, an error)
    const settle = (rows: BatchRow[]): BatchRow[] =>
      rows.map(r =>
        r.state === 'waiting' || r.state === 'running'
          ? {...r, state: 'stopped'}
          : r,
      );
    set({
      audio: settle(state.audio),
      pkg: settle(state.pkg),
      backup: settle(state.backup),
    });
    // v0.15.1: say at a glance whether everything went well.
    const ok =
      state.phase === 'done' &&
      retryRun === null &&
      state.failed.length === 0 &&
      !pkgFailed &&
      state.backup.every(r => r.state === 'done');
    set({
      retry: retryRun !== null,
      message: `${ok ? '✅' : '⚠️'} ${state.message}`,
    });
    log(TAG, `job end: ${state.phase}`);
    await journal(
      `=== end: ${state.phase} in ${secs(t0)} — ${state.message}`,
      true,
    );
  }
};

// A private note is only read on the tablet (see JobRequest.localOnly).
export type BatchNote = {path: string; total: number; localOnly: boolean};

// Export several whole notes, one after the other, with the settings.
// Handwriting is recognized only when the setting is "Always" (~15 s a page
// would make a batch last hours). A failed note does not stop the batch.
export const startBatch = (notes: readonly BatchNote[]): boolean => {
  if (state.phase === 'running' || notes.length === 0) {
    return false;
  }
  stopAsked = false;
  const nn = notes.length;
  let rows: BatchRow[] = notes.map(nt => ({
    name: `${nt.localOnly ? '🔒 ' : ''}${noteName(nt.path)}`,
    pages: nt.total,
    state: 'waiting',
    frac: 0,
    secs: null,
    error: '',
  }));
  const row = (i: number, patch: Partial<BatchRow>): BatchRow[] => {
    rows = rows.map((r, k) => (k === i ? {...r, ...patch} : r));
    return rows;
  };
  runJob(
    async (s, ctx, t0) => {
      const files: string[] = [];
      const failed: string[] = [];
      // 1.11.2: the gone notes' files, in this export's index (already in
      // the change package: not in `superseded`, or they are listed twice)
      const goneFiles = goneForIndex;
      goneForIndex = [];
      const superseded: string[] = [];
      const renamedAll: Array<{from: string; to: string}> = [];
      const transcriptsAll: string[] = [];
      const mistralAll = {sent: 0, failed: 0, eur: 0, used: false};
      let anyPdf = false;
      let exported = 0;
      let readPrivate = 0;
      const nExport = notes.filter(
        x => !x.localOnly && !isExcluded(x.path, s.excluded),
      ).length;
      let leftOut = 0; // made private since the list was made
      let stopped = false;
      // Notes to export again on Retry (failed, not reached, Mistral pages lost).
      const again = new Set<number>();
      let reached = 0;
      for (const [i, nt] of notes.entries()) {
        if (stopAsked) {
          stopped = true;
          break;
        }
        reached = i + 1;
        const name = noteName(nt.path);
        // 1.3.5: made private since the list was made (a Retry): left out
        if (isExcluded(nt.path, s.excluded)) {
          leftOut++;
          set({
            batch: {
              rows: row(i, {state: 'stopped', error: 'private now: left out'}),
            },
          });
          continue;
        }
        set({
          batch: {rows: row(i, {state: 'running'})},
          step: `Note ${i + 1}/${nn} · ${name}`,
        });
        const start = ctx.done();
        const units = exportUnits(s, nt.total, nt.localOnly);
        const tNote = Date.now();
        const took = (): number => Math.round((Date.now() - tNote) / 1000);
        try {
          const sig = await prepare(nt.path);
          // 1.3.12: the pages as they are NOW (one written since the list
          // was made, while other notes exported, was never exported: the
          // note was recorded with its new signature and read "up to date")
          const now =
            resultNumber(
              await (PluginFileAPI as any)
                .getNoteTotalPageNum(nt.path)
                .catch(() => null),
            ) ?? 0;
          const total = now > 0 ? now : nt.total;
          if (total !== nt.total) {
            row(i, {pages: total});
          }
          const req: JobRequest = {
            path: nt.path,
            total,
            localOnly: nt.localOnly,
          };
          const r = await exportOne(
            req,
            s,
            ctx,
            step => `Note ${i + 1}/${nn} · ${step}`,
            () => ({
              batch: {
                rows: row(i, {frac: Math.min(1, (ctx.done() - start) / units)}),
              },
            }),
          );
          files.push(...r.files);
          if (
            r.png !== undefined ||
            r.mistralSummary !== '' ||
            r.texts.length > 0
          ) {
            anyPdf = true;
            superseded.push(...r.superseded);
            renamedAll.push(...r.renamed);
            transcriptsAll.push(...r.mistralWritten);
          }
          mistralAll.sent += r.mistral.sent;
          mistralAll.failed += r.mistral.failed;
          mistralAll.eur += r.mistral.eur;
          mistralAll.used = mistralAll.used || r.mistralSummary !== '';
          if (r.mistral.failed > 0) {
            again.add(i);
          }
          if (nt.localOnly) {
            if (r.textLeft === 0) {
              await markLocalRead(nt.path, sig);
            }
            readPrivate++;
          } else {
            // 1.3.5: Mistral pages failed: the note stays "modified" (its
            // parts are kept), so the next export tries those pages again
            await recordExport(
              nt.path,
              r.mistral.failed > 0 && sig !== '' ? `retry:${sig}` : sig,
              undefined, // (no PDF of the pages any more: the old one's record stays)
              r.png,
              r.texts,
            );
            exported++;
          }
          set({
            batch: {
              rows: row(i, {
                state: 'done',
                frac: 1,
                secs: took(),
                error:
                  r.mistral.failed > 0 ? `⚠ ${r.mistral.failed} Mistral` : '',
              }),
            },
          });
        } catch (e) {
          again.add(i);
          if (e instanceof NoteFailed) {
            files.push(...e.files);
            if (e.message === 'stopped') {
              set({
                batch: {
                  rows: row(i, {state: 'stopped', secs: took()}),
                },
              });
              stopped = true;
              break;
            }
          }
          const m = e instanceof NoteFailed ? e.message : userMessage(e);
          warn(TAG, `batch ${name}: ${m}`);
          failed.push(`${name}: ${m}`);
          set({
            batch: {
              rows: row(i, {state: 'failed', secs: took(), error: m}),
            },
          });
          if (e instanceof NoteFailed && e.fatal) {
            failed.push(
              'Batch stopped: the Supernote stopped answering (screen off?). Tap Retry to continue.',
            );
            stopped = true;
            break;
          }
        }
      }
      for (let k = reached; k < nn; k++) {
        again.add(k); // never reached
      }
      if (again.size > 0) {
        const list = notes.filter((_, k) => again.has(k));
        retryRun = () => startBatch(list);
      }
      const took = fmtS(Date.now() - t0);
      const head = stopped ? `Stopped after ${took}` : `Done in ${took}`;
      const msg = `${head} — ${exported} of ${nExport} note${
        nExport === 1 ? '' : 's'
      } exported (${files.length} file${files.length === 1 ? '' : 's'})${
        readPrivate > 0
          ? `, ${readPrivate} private note${readPrivate === 1 ? '' : 's'} read`
          : ''
      }${
        recognizePending > 0
          ? `, ${recognizePending} page${
              recognizePending === 1 ? '' : 's'
            } left for the tablet to read next time`
          : ''
      }${failed.length > 0 ? `, ${failed.length} failed` : ''}${
        leftOut > 0 ? `, ${leftOut} left out (private now)` : ''
      }${
        mistralAll.used
          ? `. Mistral: ${mistralAll.sent} page${
              mistralAll.sent === 1 ? '' : 's'
            } sent${
              mistralAll.eur > 0
                ? ` (≈ ${
                    mistralAll.eur < 0.01 ? '< 0.01' : mistralAll.eur.toFixed(2)
                  } €)`
                : ''
            }${
              mistralAll.failed > 0
                ? `, ${mistralAll.failed} failed (retried next time)`
                : ''
            }`
          : ''
      }`;
      logAlways(`${TAG} batch: ${msg}`);
      noteChanges(superseded, renamedAll);
      if (anyPdf || goneFiles.length > 0) {
        await writeExportIndex(
          t0,
          [...goneFiles, ...superseded],
          renamedAll,
          transcriptsAll,
        ).catch(() => undefined);
      }
      set({
        phase: stopped
          ? 'stopped'
          : failed.length > 0 && exported === 0
          ? 'error'
          : 'done',
        step: '',
        leftS: null,
        message: msg,
        failed,
      });
    },
    {
      note: `Batch · ${nn} note${nn === 1 ? '' : 's'}`,
      batch: {rows},
    },
    s => notes.reduce((t, nt) => t + exportUnits(s, nt.total, nt.localOnly), 0),
  ).catch(() => undefined);
  return true;
};

// "Do all": the panel shows the search, then the run (the recordings copied
// from the mic, the notes, the recordings transcribed, the change package,
// the backups), or says that everything is up to date.
export const startNewAndModified = (
  find: () => Promise<BatchNote[]>,
): boolean => {
  if (state.phase === 'running') {
    return false;
  }
  stopAsked = false;
  retryRun = null;
  // the recordings and documents steps are armed only when the run really
  // starts (below), never by a scan that fails or is stopped
  const arm = (): void => {
    withAudio = true;
  };
  withAudio = false;
  set({
    ...IDLE,
    phase: 'running',
    note: 'New & modified',
    step: 'Looking for new and modified notes…',
    batch: {rows: []},
  });
  const id = ++lookingId;
  looking = id;
  find()
    .then(list => {
      if (looking !== id) {
        return; // stopped while looking (or another run started)
      }
      looking = 0;
      if (stopAsked) {
        set({
          ...IDLE,
          phase: 'stopped',
          note: 'New & modified',
          message: '⚠️ Stopped — nothing exported',
          batch: {rows: []},
        });
        return;
      }
      if (list.length === 0) {
        // v0.13.1: nothing to export, but the ticked backups still run
        // (runJob does them after this empty work).
        state = {...state, phase: 'idle'};
        arm();
        runJob(
          async () => {
            set({
              phase: 'done',
              step: '',
              message: 'Nothing new or modified: every note is up to date.',
            });
          },
          {note: 'New & modified', batch: {rows: []}},
          () => 0,
        ).catch(() => undefined);
        return;
      }
      state = {...state, phase: 'idle'}; // let startBatch take over
      arm();
      startBatch(list);
    })
    .catch(e => {
      if (looking !== id) {
        return;
      }
      looking = 0;
      retryRun = () => startNewAndModified(find);
      set({
        ...IDLE,
        phase: 'error',
        note: 'New & modified',
        message: `⚠️ Could not look for notes: ${userMessage(e)}`,
        batch: {rows: []},
        retry: true,
      });
    });
  return true;
};

// ---- Audio (SuperIndex 1.1) -------------------------------------------------

// Set by "Do all" when its run starts: the recordings are copied first and
// transcribed after the notes.
let withAudio = false;

// Transcribes recordings one after the other; a failure does not stop the
// others (the recording stays prepared and is tried again next time).
const transcribeAll = async (
  s: Settings,
  recs: readonly AudioRec[],
): Promise<{
  done: number;
  failed: string[];
  usd: number;
  warns: string[];
  silent: number;
}> => {
  const out = {
    done: 0,
    failed: [] as string[],
    usd: 0,
    warns: [] as string[],
    silent: 0,
  };
  // after the rows already there (the copy from the mic)
  const head = state.audio.filter(r => !r.name.startsWith('🎙 Recording'));
  let rows: BatchRow[] = recs.map(r => waitingRow(`🎙 Recording ${r.stem}`));
  const row = (i: number, patch: Partial<BatchRow>): BatchRow[] => {
    rows = rows.map((r, k) => (k === i ? {...r, ...patch} : r));
    return [...head, ...rows];
  };
  set({audio: [...head, ...rows]});
  // the pace by audio seconds (an unknown length counted as 10 min); the
  // bar and the time left move when a recording is finished
  const weight = recs.map(r => Math.max(1, r.seconds ?? 600));
  const all = weight.reduce((a, w) => a + w, 0);
  let did = 0;
  const eta = makeEta();
  stage(state.step, {done: 0, total: all});
  for (const [i, r] of recs.entries()) {
    if (stopAsked) {
      break;
    }
    if (i > 0) {
      did += weight[i - 1];
      set({done: did, leftS: eta(did, all)});
    }
    const t = Date.now();
    set({
      audio: row(i, {state: 'running'}),
      step: `Recording ${i + 1}/${recs.length} · ${r.stem}`,
    });
    try {
      const d = await transcribeRec(
        s,
        r,
        step =>
          set({
            step: `Recording ${i + 1}/${recs.length} · ${r.stem} · ${step}`,
          }),
        () => stopAsked,
      );
      out.done++;
      out.usd += d.usd ?? 0;
      if (d.warn !== '') {
        out.warns.push(`${r.stem}: ${d.warn}`);
      }
      set({
        audio: row(i, {
          state: 'done',
          frac: 1,
          secs: Math.round((Date.now() - t) / 1000),
          error:
            d.warn === ''
              ? ''
              : d.warn.startsWith('Voxtral repeated')
              ? '⚠ some text missing'
              : '⚠ end may be missing',
        }),
      });
    } catch (e) {
      // 1.3.5: a Stop between two parts is a stop (the recording stays
      // prepared, its parts already heard kept), not a failure
      if (e instanceof StoppedError) {
        await journal(`  stopped ${r.stem}`, true).catch(() => undefined);
        set({
          audio: row(i, {
            state: 'stopped',
            secs: Math.round((Date.now() - t) / 1000),
          }),
        });
        break;
      }
      if (e instanceof SilentError) {
        out.silent++;
        await journal(
          `  ${r.stem}: nothing heard (not sent again)`,
          true,
        ).catch(() => undefined);
        set({
          audio: row(i, {
            state: 'done',
            secs: Math.round((Date.now() - t) / 1000),
            error: 'nothing heard',
          }),
        });
        continue;
      }
      const m = userMessage(e);
      out.failed.push(`${r.stem}: ${m}`);
      await markFailed(r, m).catch(() => undefined);
      await journal(`  FAILED ${r.stem}: ${m}`, true).catch(() => undefined);
      set({
        audio: row(i, {
          state: 'failed',
          secs: Math.round((Date.now() - t) / 1000),
          error: m,
        }),
      });
    }
  }
  set({done: stopAsked ? did : all, leftS: null});
  reloadAudioTexts();
  return out;
};

const audioSummary = (r: {
  done: number;
  failed: string[];
  usd: number;
  warns: string[];
  silent: number;
}): string =>
  `Audio: ${plural(r.done, 'recording')} transcribed${
    r.usd > 0
      ? ` (≈ ${
          r.usd * EUR_PER_USD < 0.01
            ? '< 0.01'
            : (r.usd * EUR_PER_USD).toFixed(2)
        } €)`
      : ''
  }${r.silent > 0 ? `, ${r.silent} with nothing heard (not sent again)` : ''}${
    r.failed.length > 0
      ? `, ${r.failed.length} failed (tried again next time)`
      : ''
  }${r.warns.length > 0 ? `\n⚠ ${r.warns.join('\n⚠ ')}` : ''}`;

// Do all, first step (1.6): every new recording copied from the mic and
// compressed (the parts of a meeting joined, the .aac kept on the SD card),
// so the mic can be unplugged. "Ignore" in the recordings' list keeps one
// out. Returns what could not be prepared.
const prepareRecordings = async (s: Settings): Promise<string[]> => {
  stage('Looking for recordings…', {done: 0, total: 0});
  const found = await findRecordings(s).catch(() => null);
  const prepFailed: string[] = [];
  const groups = found?.groups ?? [];
  const tm = Date.now();
  const mic = (patch: Partial<BatchRow>): BatchRow[] => [
    {
      ...waitingRow(
        `🎙 Copy ${plural(groups.length, 'recording')} from the mic`,
      ),
      ...patch,
    },
  ];
  if (groups.length > 0) {
    set({audio: mic({state: 'running'})});
  }
  for (const [i, g] of groups.entries()) {
    if (stopAsked) {
      break;
    }
    set({audio: mic({state: 'running', frac: i / groups.length})});
    try {
      await prepareGroup(s, g, step =>
        set({
          step: `Preparing ${i + 1}/${groups.length} · ${groupStem(
            g,
          )} · ${step}`,
        }),
      );
    } catch (e) {
      const m = userMessage(e);
      prepFailed.push(`${groupStem(g)}: ${m}`);
      await journal(`  FAILED to prepare ${groupStem(g)}: ${m}`, true).catch(
        () => undefined,
      );
    }
  }
  if (groups.length > 0) {
    set({
      step: 'Recordings copied: MIC unplug possible',
      audio: mic({
        state: stopAsked ? 'stopped' : 'done',
        secs: Math.round((Date.now() - tm) / 1000),
        error:
          prepFailed.length > 0
            ? `${prepFailed.length} failed`
            : 'MIC unplug possible',
      }),
    });
    await journal(
      '  recordings prepared: the mic can be unplugged',
      true,
    ).catch(() => undefined);
  }
  return prepFailed;
};

// Do all, after the notes (1.6): the prepared recordings transcribed.
const transcribeRecordings = async (
  s: Settings,
  t0: number,
  prepFailed: string[],
): Promise<{note: string; failed: string[]}> => {
  // 1.6: a linked page that moved (in its note, or to another one) takes
  // its recording's link along; the .md says the new place
  // 1.7: and each transcript's copy goes next to its linked note (a link
  // that moved, or made before 1.7)
  if (!stopAsked) {
    const moved = new Set(await followLinks(s).catch(() => [] as string[]));
    // 1.12.2: a recording that found no stamped page is looked at again
    // (the page may have been read since); no Mistral call
    {
      const st0 = await readAudioState().catch(() => null);
      // 1.12.3: once, the recordings never looked at (made before 1.6)
      const first = st0 !== null && st0.relinked !== true;
      let all = true;
      for (const r of Object.values(st0?.recs ?? {})) {
        if (stopAsked) {
          all = false;
          break;
        }
        // 1.12.3: a .md written in Note/Audio before: a .txt now
        if (
          r.state === 'done' &&
          r.md !== undefined &&
          (
            await overlayModule()
              ?.fileExists?.(r.md)
              .catch(() => null)
          )?.exists === true
        ) {
          moved.add(r.stem);
        }
        const check = st0?.checks?.[r.stem];
        if (
          r.state === 'done' &&
          r.md !== undefined &&
          r.deleted !== true &&
          st0?.links?.[r.stem] === undefined &&
          (check === 'none' || (first && check === undefined)) &&
          recStart(r) !== null
        ) {
          const l = await linkByItself(s, r.stem, recStart(r), r.seconds).catch(
            () => null,
          );
          if (l !== null) {
            moved.add(r.stem);
          }
        }
      }
      if (first && all) {
        await updateAudioState(a => {
          a.relinked = true;
        }).catch(() => undefined);
      }
    }
    let placed = 0;
    const st = await readAudioState().catch(() => null);
    for (const r of Object.values(st?.recs ?? {})) {
      if (stopAsked) {
        break; // the rest at the next run
      }
      if (r.state !== 'done' || r.md === undefined) {
        continue;
      }
      const at = st?.copies?.[r.stem] ?? audioExportCopy(s, r.md); // before 1.7
      const want = audioExportCopy(s, r.md, st?.links?.[r.stem] ?? null);
      if (moved.has(r.stem) || at !== want) {
        const d = await readAudioData(r.stem).catch(() => null);
        if (d !== null && (await writeAudioMd(s, d).catch(() => null))) {
          placed++;
        }
      }
    }
    // the index lists the copies where they are now
    if (placed > 0) {
      await writeExportIndex(t0, [], [], []).catch(() => undefined);
    }
  }
  // audio.json unreadable: the notes are still exported (1.3.5)
  const recs = stopAsked
    ? []
    : await preparedRecs().catch(e => {
        prepFailed.push(userMessage(e));
        return [] as AudioRec[];
      });
  if (recs.length === 0) {
    return {
      note: prepFailed.length > 0 ? `Audio: ${prepFailed.join('; ')}` : '',
      failed: prepFailed,
    };
  }
  stage('Transcribing the recordings…', {done: 0, total: 0});
  const r = await transcribeAll(s, recs);
  await writeExportIndex(t0, [], [], []).catch(() => undefined);
  return {
    note: audioSummary({...r, failed: [...prepFailed, ...r.failed]}),
    failed: [...prepFailed, ...r.failed],
  };
};

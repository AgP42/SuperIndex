// SuperIndex settings: a small JSON in the plugin's PRIVATE dir. Set once
// in the Settings screen; the floating window has one export button.
import {
  pluginDir,
  readTextFileUtf8,
  readTextFileUtf8Ex,
  writeTextAtomic,
} from './fs';
import {makeWriteQueue} from '../core/util/writeQueue';
import {warn} from '../core/util/log';
import {exportPaths} from '../core/export/layout';
import {
  DEFAULT_RULES,
  LINE_RULES,
  MD_FIELDS,
  type MdKind,
  type MdRules,
} from '../core/export/mdBuild';

export type AudioFormat = 'wav' | 'm4a' | 'mp3' | 'mp4' | 'aac';
export const AUDIO_FORMATS: readonly AudioFormat[] = [
  'wav',
  'm4a',
  'mp3',
  'mp4',
  'aac',
];

export type Settings = {
  // Sources: notes and folders kept private. Never sent to Mistral, never
  // written to the export folder; their text stays searchable on the tablet.
  excluded: string[];
  // Notes
  mistralMd: boolean; // <Note>_Mistral.md (needs a Mistral key)
  mistralModel: 'ministral' | 'large' | 'medium' | 'ocr4' | 'custom';
  mistralCustom: string; // the model id when mistralModel = 'custom'
  glossary: string; // names, acronyms, jargon (glossary.txt wins when present)
  png: boolean; // pages/<Note>_p001.png
  // 1.3: Build the .md, the same rules for the three kinds of files
  mdRules: Record<MdKind, MdRules>;
  // 1.12.3: the notes' .md: standard Markdown (any reader) or Obsidian's form
  mdStyle: 'standard' | 'obsidian';
  // Export
  folder: string; // absolute destination folder
  changes: boolean; // a change package after every export (in <folder>/EXPORT_CHANGES)
  // 1.7: the PC copy fed by the change package's APPLY_CHANGES.bat: the
  // folder copied (inside EXPORT_FULL, '' = all of it, e.g. 'Notes/Pro')
  // and where it is on the PC (a Windows path, '' = not set)
  pcRoot: string;
  pcFolder: string;
  // Backup after every export
  autoCacheBackup: boolean; // the plugin's memory to MyStyle
  autoSdCopy: boolean; // then the internal storage to the SD card
  sdExcluded: string[]; // folders NOT backed up (SD card and kDrive)
  autoKDrive: boolean; // then to kDrive
  // 1.3.16: after the SD card copy and the kDrive upload, what the tablet
  // no longer has goes to the backup's bin (emptied by hand only)
  autoClean: boolean;
  sdFolder: string; // the backup folder at the root of the SD card
  kdriveFolder: string; // the backup folder inside the kDrive
  // Audio (1.1): recordings → .aac → Mistral Voxtral → <folder>/Audio/
  audioFolders: string[]; // folders of recordings (an inbox on the SD card…)
  audioUsb: boolean; // also look on USB drives (the DJI Mic plugged in)
  audioFormats: AudioFormat[];
  audioModel: 'small' | 'mini' | 'custom';
  audioCustom: string; // the model id when audioModel = 'custom'
  audioLanguage: '' | 'fr' | 'en' | 'de'; // '' = detected
  audioDiarize: boolean; // tell the speakers apart
  audioGlossary: boolean; // send the glossary's names
  audioKeep: 'none' | 'aac' | 'source'; // kept on the SD card
  audioDeleteSource: boolean; // after a checked success
  audioSectionMin: 0 | 2 | 5 | 10; // a "## mm:ss" heading every… (0: none)
  // 1.3: where the recordings' "## " headings go: every audioSectionMin
  // minutes, at each speaker change, at the topics Mistral finds, or none
  audioHeadings: 'time' | 'speaker' | 'topics' | 'none';
  // Display, and what the windows remember
  textScale: number;
  searchHistory: string[]; // the last 5 searches, newest first
  searchSize?: {w: number; h: number}; // the full search window, in dp
  panel?: {x: number; y: number};
  // These settings were restored from the backup (a damaged settings.json,
  // a reinstall) or reset: nothing is exported or copied until the user
  // confirms them. Kept in the file, so a restart does not lift it.
  review?: true;
};

// Fixed since SuperIndex 1.0 (they were settings in SuperExport).
export const PNG_SCALE = 1;
export const PNG_WHITE = true;

// 1.2: one root: index and README, EXPORT_FULL/, EXPORT_CHANGES/ (layout.ts)
export const DEFAULT_FOLDER = '/storage/emulated/0/EXPORT/SuperIndex';
// The plugin's own visible folder: the journal, prompt.md, glossary.txt,
// the backup of its memory. Things the user may read or edit on a PC, kept
// out of the export folder that Copilot reads.
export const USER_DIR = '/storage/emulated/0/MyStyle/Plugins/SuperIndex';
// SuperExport's, which SuperIndex replaces: its backup is imported from there.
export const OLD_USER_DIR = '/storage/emulated/0/MyStyle/Plugins/SuperExport';
// Where the notes are looked for.
export const NOTE_ROOTS = [
  '/storage/emulated/0/Note',
  '/storage/emulated/0/Document',
];

export const DEFAULTS: Settings = {
  excluded: [],
  mistralMd: true,
  mistralModel: 'medium',
  mistralCustom: '',
  glossary: '',
  png: true,
  folder: DEFAULT_FOLDER,
  changes: true,
  pcRoot: '',
  pcFolder: '',
  autoCacheBackup: true, // 1.8: it keeps the pages paid for (reinstall)
  autoSdCopy: false,
  sdExcluded: [],
  autoKDrive: false,
  autoClean: true,
  // SuperExport's names, kept so the copies already made are used again
  sdFolder: 'SuperExport-Backup',
  kdriveFolder: 'Supernote-Backup',
  audioFolders: [],
  audioUsb: true,
  audioFormats: [...AUDIO_FORMATS],
  audioModel: 'small',
  audioCustom: '',
  audioLanguage: '',
  audioDiarize: true,
  audioGlossary: true,
  audioKeep: 'aac',
  audioDeleteSource: true,
  audioSectionMin: 5,
  audioHeadings: 'time',
  mdRules: {notes: DEFAULT_RULES, docs: DEFAULT_RULES, audio: DEFAULT_RULES},
  mdStyle: 'standard',
  textScale: 1,
  searchHistory: [],
};

const isNum = (x: unknown): x is number =>
  typeof x === 'number' && Number.isFinite(x);
const bool = (x: unknown, d: boolean): boolean =>
  typeof x === 'boolean' ? x : d;
const oneOf = <T extends string | number>(
  x: unknown,
  ok: readonly T[],
  d: T,
): T => (ok.includes(x as T) ? (x as T) : d);

const paths = (x: unknown): string[] =>
  Array.isArray(x)
    ? (x as unknown[])
        .filter(
          (v): v is string =>
            typeof v === 'string' && v.startsWith('/storage/'),
        )
        .slice(0, 500)
    : [];
const rulesOf = (x: unknown, kind: MdKind): MdRules => {
  const o = (x ?? {}) as Record<string, unknown>;
  return {
    off: Array.isArray(o.off)
      ? (o.off as unknown[]).filter(
          (k): k is string =>
            typeof k === 'string' && MD_FIELDS[kind].includes(k),
        )
      : [],
    intro: bool(o.intro, DEFAULT_RULES.intro),
    blank: bool(o.blank, DEFAULT_RULES.blank),
    images: bool(o.images, DEFAULT_RULES.images),
    lines: oneOf(o.lines, LINE_RULES, DEFAULT_RULES.lines),
  };
};
const folderOr = (x: unknown, d: string): string =>
  typeof x === 'string' && x.startsWith('/storage/')
    ? x.replace(/\/+$/, '')
    : d;

// One folder name, no path: letters, digits, spaces, . _ - only; a dot first is allowed.
// 1.4.2: a leading dot is allowed (".Supernote-Backup": the tablet's file
// browser hides it, so the backup's notes are never opened by mistake)
export const folderName = (x: unknown, d: string): string =>
  typeof x === 'string' &&
  /^\.?[\p{L}\p{N}][\p{L}\p{N} ._-]{0,63}$/u.test(x.trim())
    ? x.trim()
    : d;

// 1.7: a folder inside EXPORT_FULL, as "Notes/Pro" ('' when not one).
export const pcRootOf = (v: unknown): string => {
  if (typeof v !== 'string') {
    return '';
  }
  const parts = v
    .replace(/\\/g, '/')
    .split('/')
    .map(x => x.trim())
    .filter(Boolean);
  if (parts[0] === 'EXPORT_FULL') {
    parts.shift(); // typed with the folder it is in
  }
  return parts.some(x => x === '.' || x === '..')
    ? ''
    : parts.join('/').slice(0, 200);
};

// 1.7: a whole Windows path ("C:\…" or "\\server\share\…"), no quote, no
// trailing "\" ('' when not one): the .bat never works anywhere else.
export const pcFolderOf = (v: unknown): string => {
  if (typeof v !== 'string') {
    return '';
  }
  const p = v.trim().replace(/[\\/]+$/, '');
  return /^([A-Za-z]:\\[^"]+|\\\\[^\\"]+\\[^"]+)$/.test(p) && p.length <= 260
    ? p
    : '';
};

// Unknown fields are dropped: SuperExport's settings import as they are.
export const sanitizeSettings = (obj: unknown): Settings => {
  const o =
    obj !== null && typeof obj === 'object'
      ? (obj as Record<string, unknown>)
      : {};
  const s: Settings = {
    excluded: paths(o.excluded),
    mistralMd: bool(o.mistralMd, DEFAULTS.mistralMd),
    mistralModel: oneOf(
      o.mistralModel,
      ['ministral', 'large', 'medium', 'ocr4', 'custom'] as const,
      DEFAULTS.mistralModel,
    ),
    mistralCustom:
      typeof o.mistralCustom === 'string'
        ? o.mistralCustom.trim().slice(0, 100)
        : '',
    glossary: typeof o.glossary === 'string' ? o.glossary.slice(0, 8000) : '',
    png: bool(o.png, DEFAULTS.png),
    folder: folderOr(o.folder, DEFAULTS.folder),
    changes: bool(o.changes, DEFAULTS.changes),
    pcRoot: pcRootOf(o.pcRoot),
    pcFolder: pcFolderOf(o.pcFolder),
    autoCacheBackup: bool(o.autoCacheBackup, DEFAULTS.autoCacheBackup),
    autoSdCopy: bool(o.autoSdCopy, DEFAULTS.autoSdCopy),
    sdExcluded: paths(o.sdExcluded),
    autoKDrive: bool(o.autoKDrive, DEFAULTS.autoKDrive),
    autoClean: bool(o.autoClean, DEFAULTS.autoClean),
    sdFolder: folderName(o.sdFolder, DEFAULTS.sdFolder),
    kdriveFolder: folderName(o.kdriveFolder, DEFAULTS.kdriveFolder),
    audioFolders: paths(o.audioFolders).slice(0, 20),
    audioUsb: bool(o.audioUsb, DEFAULTS.audioUsb),
    audioFormats: Array.isArray(o.audioFormats)
      ? AUDIO_FORMATS.filter(f => (o.audioFormats as unknown[]).includes(f))
      : [...DEFAULTS.audioFormats],
    audioModel: oneOf(
      o.audioModel,
      ['small', 'mini', 'custom'] as const,
      DEFAULTS.audioModel,
    ),
    audioCustom:
      typeof o.audioCustom === 'string'
        ? o.audioCustom.trim().slice(0, 100)
        : '',
    audioLanguage: oneOf(
      o.audioLanguage,
      ['', 'fr', 'en', 'de'] as const,
      DEFAULTS.audioLanguage,
    ),
    audioDiarize: bool(o.audioDiarize, DEFAULTS.audioDiarize),
    audioGlossary: bool(o.audioGlossary, DEFAULTS.audioGlossary),
    audioKeep: oneOf(
      o.audioKeep,
      ['none', 'aac', 'source'] as const,
      DEFAULTS.audioKeep,
    ),
    audioDeleteSource: bool(o.audioDeleteSource, DEFAULTS.audioDeleteSource),
    // before 1.3, "no headings" was a 0-minute interval
    audioHeadings: oneOf(
      o.audioHeadings,
      ['time', 'speaker', 'topics', 'none'] as const,
      o.audioSectionMin === 0 ? 'none' : DEFAULTS.audioHeadings,
    ),
    audioSectionMin: oneOf(
      o.audioSectionMin,
      [0, 2, 5, 10] as const,
      DEFAULTS.audioSectionMin,
    ),
    mdStyle: oneOf(
      o.mdStyle,
      ['standard', 'obsidian'] as const,
      DEFAULTS.mdStyle,
    ),
    mdRules: {
      notes: rulesOf(
        (o.mdRules as Record<string, unknown> | undefined)?.notes,
        'notes',
      ),
      docs: rulesOf(
        (o.mdRules as Record<string, unknown> | undefined)?.docs,
        'docs',
      ),
      audio: rulesOf(
        (o.mdRules as Record<string, unknown> | undefined)?.audio,
        'audio',
      ),
    },
    textScale:
      isNum(o.textScale) && o.textScale > 0 ? o.textScale : DEFAULTS.textScale,
    searchHistory: Array.isArray(o.searchHistory)
      ? (o.searchHistory as unknown[])
          .filter((x): x is string => typeof x === 'string' && x.trim() !== '')
          .slice(0, 5)
      : [],
  };
  const z = o.searchSize as Record<string, unknown> | undefined;
  if (z != null && isNum(z.w) && isNum(z.h) && z.w >= 300 && z.h >= 300) {
    s.searchSize = {w: z.w, h: z.h};
  }
  const p = o.panel as Record<string, unknown> | undefined;
  if (p != null && isNum(p.x) && isNum(p.y)) {
    s.panel = {x: p.x, y: p.y};
  }
  if (o.review === true) {
    s.review = true;
  }
  return s;
};

const settingsPath = async (): Promise<string | null> => {
  const dir = await pluginDir();
  return dir === null ? null : `${dir}/settings.json`;
};

let cache: Settings | null = null;
let loadP: Promise<Settings> | null = null;
// The file exists but could not be read: keep settings in memory only, never
// overwrite the user's file from defaults.
let readOnly = false;
// 1.3.5: the settings in use are the defaults, not the user's (no exclusion):
// nothing may be exported or backed up with them.
export const settingsBroken = (): boolean => readOnly || cache?.review === true;
// settings.json was damaged (kept as settings.json.bad) or gone after a
// reinstall: the backup's copy (or the defaults) saved with `review`, until
// the user confirms them on the settings' first page
export const settingsDamaged = (): boolean => cache?.review === true;
const listeners = new Set<() => void>();
const queue = makeWriteQueue();

let gate: (() => Promise<unknown>) | null = null;
export const setSettingsGate = (g: () => Promise<unknown>): void => {
  gate = g;
};

export const readSettings = async (): Promise<Settings> => {
  if (cache !== null) {
    return cache;
  }
  if (loadP === null) {
    loadP = (async () => {
      if (gate !== null) {
        await gate().catch(() => undefined);
      }
      const path = await settingsPath();
      if (path === null) {
        cache = {...DEFAULTS};
        return cache;
      }
      const rd = await readTextFileUtf8Ex(path);
      if (rd.data === null && !rd.notFound) {
        readOnly = true;
        warn(
          '[SuperIndex]',
          'settings.json unreadable — settings kept in memory this session',
        );
        cache = {...DEFAULTS};
        return cache;
      }
      // 1.3.12: absent, but a cache backup is there: a reinstall. Its
      // settings come back (the private notes above all), to be checked
      // before anything is exported.
      if (rd.data === null) {
        try {
          const b = await readTextFileUtf8(`${USER_DIR}/backup/settings.json`);
          if (b) {
            cache = {...sanitizeSettings(JSON.parse(b)), review: true};
            await writeTextAtomic(path, JSON.stringify(cache)).catch(
              () => false,
            );
            return cache;
          }
        } catch {
          // no usable backup: a first launch
        }
      }
      // absent: a first launch; empty, not JSON or not an object: damaged
      const parsed = ((): object | undefined => {
        if (rd.data === null) {
          return {};
        }
        try {
          const o = JSON.parse(rd.data) as unknown;
          return o !== null && typeof o === 'object' && !Array.isArray(o)
            ? o
            : undefined;
        } catch {
          return undefined;
        }
      })();
      if (parsed !== undefined) {
        cache = sanitizeSettings(parsed);
      } else {
        // the damaged file kept first; if it cannot be, nothing is written
        if (
          !(await writeTextAtomic(`${path}.bad`, rd.data ?? '').catch(
            () => false,
          ))
        ) {
          readOnly = true;
          cache = {...DEFAULTS};
          return cache;
        }
        // the backup's copy (MyStyle/Plugins/SuperIndex/backup), else the
        // defaults, held until the user looks at them
        let restored: Settings | null = null;
        try {
          const b = await readTextFileUtf8(`${USER_DIR}/backup/settings.json`);
          restored = b ? sanitizeSettings(JSON.parse(b)) : null;
        } catch {
          restored = null;
        }
        cache = {...(restored ?? DEFAULTS), review: true};
        warn(
          '[SuperIndex]',
          `settings.json damaged (kept as settings.json.bad): ${
            restored ? 'restored from the backup' : 'defaults until checked'
          }`,
        );
        await writeTextAtomic(path, JSON.stringify(cache)).catch(() => false);
      }
      return cache;
    })();
  }
  return loadP;
};

// The user has checked the settings that were restored or reset.
export const confirmSettings = (): Promise<boolean> =>
  updateSettings({review: undefined});

export const subscribeSettings = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

// Merge a patch, save, tell every screen. false = could not be saved.
export const updateSettings = (patch: Partial<Settings>): Promise<boolean> =>
  queue(async () => {
    const cur = await readSettings();
    // `review` (settings restored or reset) is lifted only by the user, on
    // the settings' first page: confirmSettings()
    const next = sanitizeSettings({...cur, ...patch});
    cache = next;
    listeners.forEach(fn => {
      try {
        fn();
      } catch {
        // a listener's failure is its own
      }
    });
    if (readOnly) {
      return false;
    }
    const path = await settingsPath();
    return path === null ? false : writeTextAtomic(path, JSON.stringify(next));
  });

// v0.15.0: what the SD card copy and the kDrive upload leave out: the
// unticked folders, and the change packages (a transit folder, never kept).
export const backupExcluded = (s: Settings): string[] => [
  ...s.sdExcluded,
  exportPaths(s.folder).changes,
];

// 1.3.6: the settings that change what a screen finds or shows (not the
// window's place and size, nor the search history): a screen rescans only
// when this changes (moving the window rescanned everything).
export const workKey = (s: Settings): string => {
  return JSON.stringify({
    ...s,
    searchHistory: undefined,
    searchSize: undefined,
    panel: undefined,
  });
};

// The Mistral transcript's tablet side (v0.4.0): the API key, the prompt and
// glossary files, the cache of transcribed pages, the INTERNET permission
// and the native POST that streams the page image.
import type {Redo} from '../core/mistral/redo';
import {rateReset} from '../core/mistral/rateGovernor';
import {fnv} from '../core/util/hash';
import {PluginManager} from 'sn-plugin-lib';
import {overlayModule} from './overlayModule';
import {readSettings, updateSettings} from './settings';
import {
  pluginDir,
  readStateJson,
  readTextFileUtf8Ex,
  stateBackup,
  writeTextAtomic,
} from './fs';
import {makeWriteQueue} from '../core/util/writeQueue';
import {
  EMPTY_RING,
  activeKey,
  pickKey,
  putKey,
  readRing,
  removeKey,
  renameKey,
  viewOf,
  type KeyRing,
  type KeyView,
} from '../core/mistral/keyRing';
import type {FetchFn} from '../core/mistral/types';

// 1.5.3: the prompt and glossary files live in the plugin's PRIVATE dir (see
// userTexts.ts), read once into memory; the MyStyle copies are PC import/export.
import {getUserText, setUserText, USER_TEXTS} from './userTexts';
/* ---------------- API key ---------------- */

// v0.5.2 (user): the keys live ONLY in the plugin's private folder
// (getPluginDirPath: not visible over USB, not synced, never in a backup).
// 1.3.8: up to 3 keys, each named by the user, one in use
// (mistral-keys.json); the single key of before (mistral-key.txt) becomes
// the first, "Main".
let ringCache: KeyRing | null = null;

const keyPaths = async (): Promise<{ring: string; old: string} | null> => {
  const d = await pluginDir();
  return d === null
    ? null
    : {ring: `${d}/mistral-keys.json`, old: `${d}/mistral-key.txt`};
};

// Throws when the file is there but cannot be read (never taken for empty,
// so a save never wipes the other keys).
const readKeyRing = async (): Promise<KeyRing> => {
  if (ringCache !== null) {
    return ringCache;
  }
  const p = await keyPaths();
  if (p === null) {
    return EMPTY_RING;
  }
  // 1.3.19: a damaged keys file is never taken for "no key" (a key added
  // then would save a ring that lost the others): an error, until the
  // user starts again (resetKeys)
  const rd0 = await readTextFileUtf8Ex(p.ring);
  if (rd0.data === null && !rd0.notFound) {
    throw new Error('could not read the saved keys: try again');
  }
  let json: unknown = null;
  if (rd0.data !== null && rd0.data.trim() !== '') {
    try {
      json = JSON.parse(rd0.data) as unknown;
    } catch {
      throw new Error(
        'the saved keys are damaged: tap "Start again" and paste them again',
      );
    }
  }
  let old: string | null = null;
  if (json === null) {
    // the single key of before: a failed read is an error (an empty ring
    // saved later would empty that file)
    const rd = await readTextFileUtf8Ex(p.old);
    if (rd.data === null && !rd.notFound) {
      throw new Error('could not read the saved key: try again');
    }
    old = rd.data;
  }
  ringCache = readRing(json, old);
  return ringCache;
};

// The keys file was damaged: kept as mistral-keys.json.bad, and the ring
// starts again with no key (the user pastes them again).
// Only a file that reads but is not valid: a read that failed for a moment
// ("try again") or a good file is never replaced.
export const resetKeys = async (): Promise<'done' | 'not damaged'> => {
  const p = await keyPaths();
  if (p === null) {
    return 'not damaged';
  }
  const rd = await readTextFileUtf8Ex(p.ring);
  if (rd.data === null || rd.data.trim() === '') {
    return 'not damaged';
  }
  try {
    JSON.parse(rd.data);
    return 'not damaged';
  } catch {
    // damaged: kept aside, then a ring with no key
  }
  if (!(await writeTextAtomic(`${p.ring}.bad`, rd.data).catch(() => false))) {
    return 'not damaged'; // never replaced without its copy
  }
  ringCache = null;
  return (await saveKeyRing(EMPTY_RING)) ? 'done' : 'not damaged';
};

const saveKeyRing = async (r: KeyRing): Promise<boolean> => {
  const p = await keyPaths();
  if (p === null || !(await writeTextAtomic(p.ring, JSON.stringify(r)))) {
    return false;
  }
  const switched =
    ringCache !== null && activeKey(ringCache)?.key !== activeKey(r)?.key;
  ringCache = r;
  if (switched) {
    rateReset(); // another key: its own limits, not the pace of the last 429
  }
  keyListeners.forEach(fn => {
    try {
      fn();
    } catch {
      // a listener's failure is its own
    }
  });
  // the old single-key file is emptied: a removed key stays nowhere
  await writeTextAtomic(p.old, '').catch(() => false);
  return true;
};

// Every screen showing the keys follows a change (the window and Settings).
const keyListeners = new Set<() => void>();
export const subscribeKeys = (fn: () => void): (() => void) => {
  keyListeners.add(fn);
  return () => {
    keyListeners.delete(fn);
  };
};

// The key in use, with its name.
export const getApiKey = async (): Promise<{
  key: string;
  source: string;
} | null> => {
  const r = await readKeyRing().catch(() => null);
  const k = r !== null ? activeKey(r) : null;
  return k === null ? null : {key: k.key, source: k.name};
};

// Names and the last 4 characters only (a screen never gets a whole key).
export const listKeys = async (): Promise<KeyView | null> =>
  readKeyRing()
    .then(viewOf)
    .catch(() => null);

const changeRing = async (
  fn: (r: KeyRing) => KeyRing | null,
): Promise<boolean> => {
  const r = await readKeyRing().catch(() => null);
  const next = r === null ? null : fn(r);
  return next !== null && saveKeyRing(next);
};
// false: not a Mistral key (or the ring could not be read or saved)
export const saveKey = (i: number, name: string, raw: string) =>
  changeRing(r => putKey(r, i, name, raw));
export const renameKeySlot = (i: number, name: string) =>
  changeRing(r => renameKey(r, i, name));
export const removeKeySlot = (i: number) => changeRing(r => removeKey(r, i));
export const pickKeySlot = (i: number) => changeRing(r => pickKey(r, i));

/* ---------------- prompt and glossary files ---------------- */

export const readPromptFiles = async (): Promise<{
  prompt: string;
  glossary: string;
}> => ({
  prompt: await getUserText(USER_TEXTS.handwrittenPrompt),
  glossary: await getUserText(USER_TEXTS.handwrittenGlossary),
});

// 1.3: the glossary is its file, the only source. The old settings field is
// moved into it once (when the file is blank), then emptied: a glossary
// cleared in the plugin stays cleared.
export const readGlossary = async (): Promise<string> => {
  const f = await getUserText(USER_TEXTS.handwrittenGlossary);
  if (f.trim() !== '') {
    return f;
  }
  const old = (await readSettings()).glossary;
  if (old.trim() === '') {
    return f;
  }
  // the old field is emptied only once its text is safely in the file
  if (await setUserText(USER_TEXTS.handwrittenGlossary, old.trim())) {
    await updateSettings({glossary: ''});
  }
  return old.trim();
};

/* ---------------- permission ---------------- */

export const ensureInternetPermission = async (
  why = 'SuperIndex sends page images to Mistral (EU) for the transcript you enabled. Nothing is sent otherwise.',
): Promise<boolean> => {
  const pm = PluginManager as unknown as {
    hasPermission?: (p: string) => Promise<number>;
    requestPermission?: (p: string, d?: string) => Promise<number>;
  };
  const perm = 'plugin.permission.INTERNET';
  try {
    const has = await pm.hasPermission?.(perm);
    if (has === 1 || has === 2 || pm.hasPermission === undefined) {
      return true;
    }
    const r = await pm.requestPermission?.(perm, why);
    return r === 1 || r === 2;
  } catch (e) {
    // A legacy host without the permission API: nothing to grant.
    return /not a function|of null|of undefined|could not be found/i.test(
      String(e),
    );
  }
};

/* ---------------- native POST ---------------- */

// A FetchFn whose body carries the image placeholder; Kotlin fills it with the
// base64 of `filePath` while posting. The file is not deleted here (a retry
// must read it again).
export const nativeFileFetch =
  (filePath: string, timeoutMs = 180_000): FetchFn =>
  async (url, init) => {
    const post = overlayModule()?.postJsonWithFile;
    if (post === undefined) {
      throw new Error('native post unavailable');
    }
    const bearer = String(
      (init?.headers as Record<string, string> | undefined)?.Authorization ??
        '',
    ).replace(/^Bearer\s+/i, '');
    const r = await post(
      url,
      bearer,
      typeof init?.body === 'string' ? init.body : '',
      filePath,
      timeoutMs,
    );
    if (r?.success !== true || typeof r.status !== 'number') {
      throw new Error(r?.message ?? 'native post failed');
    }
    const text = typeof r.body === 'string' ? r.body : '';
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      json: async () => JSON.parse(text) as unknown,
      text: async () => text,
    };
  };

/* ---------------- cache of transcribed pages ---------------- */

// Per note: "PAGEID@rev|model" → the page's Markdown ('' = blank). A page is
// sent again only when its ink or the model changes.
// v0.6: p = the page's 0-based index when it was read (search shows it
// before resolving the page's current place).
export type NoteCache = {
  path: string;
  // orig (1.7): Mistral's own reading, kept when the user corrected the page
  // mod (1.12): when the plugin saw this page's ink change (an older ink of
  // the same page was read before); a re-save keeps the earlier one
  pages: Record<
    string,
    {md: string; at: number; p?: number; orig?: string; mod?: number}
  >;
  // 1.3.12: pages (ink + model) whose answer was cut at the token limit,
  // and how many times: after 2, the page is not sent (and billed) again
  cut?: Record<string, number>;
  // 1.13: the pages to read again (Manage transcripts), saved with them
  redo?: Redo;
  // 1.13.2: its readings deleted by the user: read again by Mistral, never
  // taken from another note's (until the note is read again in full)
  fresh?: true;
};

// v0.6: the search keeps the transcripts in memory and follows every write.
const cacheListeners = new Set<(c: NoteCache) => void>();
export const onTranscriptCacheWritten = (
  fn: (c: NoteCache) => void,
): (() => void) => {
  cacheListeners.add(fn);
  return () => {
    cacheListeners.delete(fn);
  };
};
export const transcriptCacheDir = async (): Promise<string | null> => {
  const d = await pluginDir();
  return d === null ? null : `${d}/transcripts`;
};

// 1.13.2: the file of a note's readings (to delete them)
export const transcriptCacheFile = (notePath: string): Promise<string | null> =>
  cachePath(notePath);

const cachePath = async (notePath: string): Promise<string | null> => {
  const d = await pluginDir();
  return d === null ? null : `${d}/transcripts/${fnv(notePath)}.json`;
};

const cacheQueue = makeWriteQueue();

export const readTranscriptCache = async (
  notePath: string,
): Promise<NoteCache> => {
  const p = await cachePath(notePath);
  const empty: NoteCache = {path: notePath, pages: {}};
  if (p === null) {
    return empty;
  }
  // unreadable: throws, so no page is sent (and paid) again
  const o = (await readStateJson(
    p,
    stateBackup(`transcripts/${p.slice(p.lastIndexOf('/') + 1)}`),
  )) as NoteCache | null;
  return o !== null &&
    typeof o === 'object' &&
    o.path === notePath &&
    o.pages !== null &&
    typeof o.pages === 'object'
    ? o
    : empty;
};

export const writeTranscriptCache = (c: NoteCache): Promise<boolean> =>
  cacheQueue(async () => {
    const p = await cachePath(c.path);
    const ok = p === null ? false : await writeTextAtomic(p, JSON.stringify(c));
    if (ok) {
      cacheListeners.forEach(fn => {
        try {
          fn(c);
        } catch {}
      });
    }
    return ok;
  });

export const cacheKey = (pageKey: string, model: string): string =>
  `${pageKey}|${model}`;

// The search's data (v0.6, spec SPEC-v0.6-search): the Mistral transcripts
// the export cached (private transcripts/*.json), the names of every folder
// and file under Note and Document (private names.json, refreshed by each
// export), and — only for Deep search — the tablet's own recognition stored
// in the .note files. Nothing here calls Mistral or runs a recognition.
import {pageKeyTime, stampOf} from '../core/util/pageDate';
import {fnv} from '../core/util/hash';
import {journal} from './journal';
import {
  listDirNative,
  pluginDir,
  readTextFileUtf8,
  writeTextAtomic,
} from './fs';
import {
  onTranscriptCacheWritten,
  transcriptCacheDir,
  type NoteCache,
} from './mistralNative';
import {
  readFooterRevs,
  readNoteSnapshot,
  readNoteStamps,
} from './noteTranscripts';
import {overlayModule} from './overlayModule';
import {NOTE_ROOTS} from './settings';
import {audioTextDir} from './audioMd';
import {docTextDir} from './docs';
import {
  isLocalText,
  localTextDir,
  onLocalTextWritten,
  type LocalText,
} from './localText';
import {mdToPlain} from '../core/text/markdown';
import {matchesTerms, type Query} from '../core/search/query';
import {
  MAX_RESULTS,
  foldKeep,
  pathOk,
  snippet,
  type NameEntry,
  type TextDoc,
  type TextGroup,
  type TextPage,
} from '../core/search/search';
import {log, warn} from '../core/util/log';

const TAG = '[SuperIndex.search]';
const STORAGE = '/storage/emulated/0/';
const MAX_DEPTH = 8;

// "Note/Pro/a.note" for display and name matching.
export const relPath = (p: string): string =>
  p.startsWith(STORAGE) ? p.slice(STORAGE.length) : p;

// ---- Transcripts ----------------------------------------------------------

// One page per PAGEID@rev (whichever model read it), blank pages left out.
// One line of plain text: composed accents, every run of spaces and line
// breaks as one space (a phrase may wrap on the page).
export const searchable = (s: string): {text: string; folded: string} => {
  const text = s.normalize('NFC').replace(/\s+/g, ' ').trim();
  return {text, folded: foldKeep(text)};
};

// One page per PAGEID: its latest reading (an edited page leaves its older
// version in the cache, which must not be found any more).
const toDoc = (c: NoteCache): TextDoc => {
  const byId = new Map<string, {at: number; page: TextPage | null}>();
  for (const [k, v] of Object.entries(c.pages ?? {})) {
    if (v === null || typeof v !== 'object' || typeof v.md !== 'string') {
      continue;
    }
    const bar = k.lastIndexOf('|');
    const key = bar >= 0 ? k.slice(0, bar) : k;
    const id = key.slice(0, Math.max(0, key.lastIndexOf('@')));
    const at = typeof v.at === 'number' ? v.at : 0;
    const prev = byId.get(id);
    if (prev !== undefined && prev.at >= at) {
      continue;
    }
    const page =
      v.md.trim() === ''
        ? null // read as blank: nothing to find
        : {
            key,
            p: typeof v.p === 'number' ? v.p : null,
            ...searchable(mdToPlain(v.md)),
            ...(typeof v.mod === 'number' ? {mod: v.mod} : {}),
          };
    byId.set(id, {at, page});
  }
  const pages: TextPage[] = [];
  byId.forEach(e => e.page !== null && pages.push(e.page));
  return {path: c.path, pages};
};

let docs: Map<string, TextDoc> | null = null;
let loadingDocs: Promise<Map<string, TextDoc>> | null = null;
// Writes that land while the cache is being read: applied after the read.
const lateWrites = new Map<string, NoteCache>();
// SuperIndex 1.0: the tablet's own reading of each page (every note, the
// private ones included). Used for the pages Mistral has not read.
let locals: Map<string, LocalText> | null = null;
const lateLocals = new Map<string, LocalText>();

// 1.13.2: a note's readings deleted (Manage transcripts): out of the
// loaded copy too.
export const forgetSearchNote = (path: string): void => {
  docs?.delete(path);
  locals?.delete(path);
  lateWrites.delete(path);
  lateLocals.delete(path);
};

// Every write of the cache (an export) updates the loaded copy.
onTranscriptCacheWritten(c => {
  if (docs !== null) {
    docs.set(c.path, toDoc(c));
  } else if (loadingDocs !== null) {
    lateWrites.set(c.path, c);
  }
});
onLocalTextWritten(c => {
  if (locals !== null) {
    locals.set(c.path, c);
  } else if (loadingDocs !== null) {
    lateLocals.set(c.path, c);
  }
});

// The tablet's pages of a note, folded once per version of its file.
const localCache = new WeakMap<LocalText, TextPage[]>();
const localPages = (l: LocalText): TextPage[] => {
  let out = localCache.get(l);
  if (out === undefined) {
    out = [];
    for (const [key, v] of Object.entries(l.pages ?? {})) {
      if (typeof v?.text === 'string' && v.text.trim() !== '') {
        out.push({key, p: v.p, local: true, ...searchable(v.text)});
      }
    }
    localCache.set(l, out);
  }
  return out;
};

// A note's Mistral pages, then its pages only the tablet read.
const merged = (
  path: string,
  d: TextDoc | undefined,
  l: LocalText | undefined,
): TextDoc => {
  const pages = [...(d?.pages ?? [])];
  const ids = new Set(pages.map(p => p.key.slice(0, p.key.lastIndexOf('@'))));
  for (const lp of l ? localPages(l) : []) {
    if (!ids.has(lp.key.slice(0, lp.key.lastIndexOf('@')))) {
      pages.push(lp);
    }
  }
  return l?.private ? {path, pages, private: true} : {path, pages};
};

// SuperIndex 1.1: the recordings' transcripts, in blocks of 2 minutes.
let audios: Map<string, TextDoc> | null = null;
const AUDIO_BLOCK_S = 120;
const audioDoc = (o: {
  md: string;
  segments: Array<{s: number; t: string}>;
}): TextDoc => {
  const blocks = new Map<number, string[]>();
  for (const sg of o.segments) {
    const b = Math.floor(sg.s / AUDIO_BLOCK_S) * AUDIO_BLOCK_S;
    blocks.set(b, [...(blocks.get(b) ?? []), sg.t]);
  }
  return {
    path: o.md,
    audio: true,
    pages: [...blocks.entries()].map(([b, ts]) => ({
      key: `${o.md}@${b}`,
      p: b,
      ...searchable(ts.join(' ')),
    })),
  };
};
let audioGen = 0; // a reload asked while loading: that load is not kept
export const reloadAudioTexts = (): void => {
  audios = null;
  audioGen++;
};
// 1.3.18: one load at a time (three ran side by side: 55 s each)
let loadingAudios: Promise<Map<string, TextDoc>> | null = null;
const loadAudios = (): Promise<Map<string, TextDoc>> => {
  if (audios !== null) {
    return Promise.resolve(audios);
  }
  loadingAudios ??= loadAudiosNow().finally(() => {
    loadingAudios = null;
  });
  return loadingAudios;
};
const loadAudiosNow = async (again = 0): Promise<Map<string, TextDoc>> => {
  const t0 = Date.now();
  const gen = audioGen;
  const out = new Map<string, TextDoc>();
  const isAudio = (
    o: unknown,
  ): o is {md: string; segments: Array<{s: number; t: string}>} =>
    o !== null &&
    typeof o === 'object' &&
    typeof (o as {md?: unknown}).md === 'string' &&
    Array.isArray((o as {segments?: unknown}).segments);
  // 1.3.17: indexed like the notes (the documents took 17 s to load)
  const au = await loadIndexed('audio', await audioTextDir(), isAudio, a =>
    audioDoc(a),
  );
  au.docs.forEach(d => out.set(d.path, d));
  const nAudio = au.docs.length;
  // 1.2: the documents (PDF pages, EPUB chapters)
  type DocText = {
    path: string;
    kind: 'pdf' | 'epub';
    parts: Array<{p: number; text: string}>;
  };
  const isDocText = (o: unknown): o is DocText =>
    o !== null &&
    typeof o === 'object' &&
    typeof (o as DocText).path === 'string' &&
    Array.isArray((o as DocText).parts);
  const dc = await loadIndexed('docs', await docTextDir(), isDocText, d => ({
    path: d.path,
    doc: d.kind,
    pages: d.parts.map(x => ({
      key: `${d.path}@${x.p}`,
      p: x.p,
      ...searchable(x.text),
    })),
  }));
  dc.docs.forEach(d => out.set(d.path, d));
  const nDocs = dc.docs.length;
  journal(
    `  perf · Search recordings and documents loaded in ${
      Date.now() - t0
    } ms: ${nAudio} recording(s), ${nDocs} document(s) (${
      au.read + dc.read
    } read again, ${au.kept + dc.kept} from the index of ${Math.round(
      (au.bytes + dc.bytes) / 1024,
    )} KB)`,
  ).catch(() => undefined);
  if (gen !== audioGen && again < 3) {
    // a reload was asked while this one ran (a new transcript, a document):
    // read again, so that every caller waiting on this load gets the
    // current texts (the index makes the second read short)
    return loadAudiosNow(again + 1);
  }
  audios = out;
  return out;
};

const allTexts = (): TextDoc[] => {
  const out: TextDoc[] = [...(audios?.values() ?? [])];
  const paths = new Set([...(docs?.keys() ?? []), ...(locals?.keys() ?? [])]);
  for (const path of paths) {
    const l = locals?.get(path);
    // a note made private keeps no Mistral text in the search
    const d = l?.private ? undefined : docs?.get(path);
    const m = merged(path, d, l);
    if (m.pages.length > 0) {
      out.push(m);
    }
  }
  return out;
};

const readJsonDir = async <T>(
  dir: string | null,
  ok: (o: unknown) => o is T,
): Promise<T[]> => {
  const out: T[] = [];
  const list = dir === null ? [] : (await listDirNative(dir)) ?? [];
  for (const e of list) {
    if (e.isDir || !e.name.endsWith('.json')) {
      continue;
    }
    try {
      const raw = await readTextFileUtf8(`${dir}/${e.name}`);
      const o: unknown = raw ? JSON.parse(raw) : null;
      if (ok(o)) {
        out.push(o);
      }
    } catch {
      warn(TAG, `unreadable ${e.name}`);
    }
  }
  return out;
};

// 1.3.12: the search's index, for the notes. Opening Search read every
// transcript one by one and worked each page out again from its Markdown
// (10 s for 129 notes). The plugin now keeps the pages as the search wants
// them, per transcript file (name, size, date), in 8 small files: a
// transcript that did not change is not read again, and one that did
// rewrites one small file, not everything.
// (1.3.17: with the folded text too: folding it again at each load was
// most of the time; the buckets are chosen by a hash of the file's name)
type StoredDoc = TextDoc;
type Index = Record<string, {z: number; m: number; d: StoredDoc | null}>;
const BUCKETS = 8;
const INDEX_V = 2;
const bucketOf = (name: string): number =>
  parseInt(fnv(name).slice(0, 2), 16) % BUCKETS;
const strip = (d: TextDoc): StoredDoc => ({
  ...d,
  pages: d.pages.map(x => ({
    key: x.key,
    p: x.p,
    text: x.text,
    folded: x.folded,
    ...(x.local ? {local: true} : {}),
  })),
});
const revive = (d: StoredDoc): TextDoc => d;
// let the screen breathe between two slices of work (a long load holds the
// JS thread the window draws with)
const breathe = (): Promise<void> => new Promise(r => setTimeout(r, 0));
const loadIndexed = async <T>(
  tag: string,
  dir: string | null,
  ok: (o: unknown) => o is T,
  derive: (o: T) => TextDoc | null, // null: nothing to find in it
): Promise<{docs: TextDoc[]; kept: number; read: number; bytes: number}> => {
  const priv = await pluginDir();
  const file = (b: number): string => `${priv}/search-index-${tag}-${b}.json`;
  const old: Index[] = [];
  let bytes = 0;
  for (let b = 0; b < BUCKETS; b++) {
    try {
      const raw = priv === null ? null : await readTextFileUtf8(file(b));
      bytes += raw?.length ?? 0;
      const o = raw ? (JSON.parse(raw) as {v?: number; files?: Index}) : null;
      old.push(o?.v === INDEX_V && o.files ? o.files : {});
      await breathe();
    } catch {
      old.push({}); // unreadable: built again
    }
  }
  const now: Index[] = old.map(() => ({}));
  const dirty = new Set<number>();
  const out: TextDoc[] = [];
  let kept = 0;
  let read = 0;
  const list = dir === null ? [] : (await listDirNative(dir)) ?? [];
  for (const e of list) {
    if (e.isDir || !e.name.endsWith('.json') || e.name.includes('.tmp')) {
      continue;
    }
    const b = bucketOf(e.name);
    const z = e.size ?? -1;
    const m = e.mtime ?? 0;
    const o = old[b][e.name];
    if (o !== undefined && o.z === z && o.m === m) {
      now[b][e.name] = o;
      if (o.d !== null) {
        out.push(revive(o.d));
      }
      kept++;
      continue;
    }
    read++;
    dirty.add(b);
    if (read % 5 === 0) {
      await breathe();
    }
    let d: TextDoc | null = null;
    try {
      const raw = await readTextFileUtf8(`${dir}/${e.name}`);
      const obj: unknown = raw ? JSON.parse(raw) : null;
      d = ok(obj) ? derive(obj) : null;
    } catch {
      warn(TAG, `unreadable ${e.name}`);
    }
    // (an unreadable one is remembered too: not read again until it changes)
    now[b][e.name] = {z, m, d: d === null ? null : strip(d)};
    if (d !== null) {
      out.push(d);
    }
  }
  // saved in the background: only the small files something changed in
  for (let b = 0; b < BUCKETS && priv !== null; b++) {
    if (
      dirty.has(b) ||
      Object.keys(old[b]).length !== Object.keys(now[b]).length
    ) {
      writeTextAtomic(
        file(b),
        JSON.stringify({v: INDEX_V, files: now[b]}),
      ).catch(() => false);
    }
  }
  return {docs: out, kept, read, bytes};
};

const isNoteCache = (o: unknown): o is NoteCache =>
  o !== null &&
  typeof o === 'object' &&
  typeof (o as NoteCache).path === 'string';

export const loadTexts = (): Promise<TextDoc[]> => {
  if (docs !== null && locals !== null && audios !== null) {
    return Promise.resolve(allTexts());
  }
  if (docs !== null && locals !== null) {
    return loadAudios().then(() => allTexts());
  }
  if (loadingDocs === null) {
    loadingDocs = (async () => {
      const t0 = Date.now();
      const out = new Map<string, TextDoc>();
      const got = await loadIndexed(
        'notes',
        await transcriptCacheDir(),
        isNoteCache,
        c => {
          const d = toDoc(c);
          return d.pages.length > 0 ? d : null;
        },
      );
      got.docs.forEach(d => out.set(d.path, d));
      const loc = new Map<string, LocalText>();
      for (const c of await readJsonDir(await localTextDir(), isLocalText)) {
        loc.set(c.path, c);
      }
      lateWrites.forEach((c, path) => out.set(path, toDoc(c)));
      lateWrites.clear();
      lateLocals.forEach((c, path) => loc.set(path, c));
      lateLocals.clear();
      docs = out;
      locals = loc;
      loadingDocs = null;
      journal(
        `  perf · Search texts loaded in ${Date.now() - t0} ms: ${
          out.size
        } note(s) read by Mistral (${got.read} read again, ${
          got.kept
        } from the index of ${Math.round(got.bytes / 1024)} KB), ${
          loc.size
        } by the tablet`,
      ).catch(() => undefined);
      return out;
    })();
  }
  return loadingDocs.then(() => loadAudios()).then(() => allTexts());
};

// ---- Names ----------------------------------------------------------------

let names: NameEntry[] | null = null;

const namesFile = async (): Promise<string | null> => {
  const d = await pluginDir();
  return d === null ? null : `${d}/names.json`;
};

export const loadNames = async (): Promise<NameEntry[]> => {
  if (names !== null) {
    return names;
  }
  const f = await namesFile();
  try {
    const raw = f === null ? null : await readTextFileUtf8(f);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    names = Array.isArray(arr)
      ? (arr as NameEntry[]).filter(
          n => n !== null && typeof n.path === 'string',
        )
      : [];
  } catch {
    names = [];
  }
  return names;
};

// Every folder and file under Note and Document (hidden ones skipped).
const walkNames = async (): Promise<NameEntry[]> => {
  const out: NameEntry[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    const list = await listDirNative(dir);
    if (list === null) {
      // a failed read is not an empty folder: keep the previous list
      throw new Error(`cannot list ${dir}`);
    }
    for (const e of list) {
      if (e.name.startsWith('.')) {
        continue;
      }
      const path = `${dir}/${e.name}`;
      out.push({path, dir: e.isDir});
      if (e.isDir && depth < MAX_DEPTH) {
        await walk(path, depth + 1);
      }
    }
  };
  for (const root of NOTE_ROOTS) {
    await walk(root, 0);
  }
  return out;
};

let refreshing: Promise<{all: NameEntry[]; added: Set<string>}> | null = null;

// Walk again, keep the list, say which names are new.
export const refreshNames = (): Promise<{
  all: NameEntry[];
  added: Set<string>;
}> => {
  if (refreshing === null) {
    refreshing = (async () => {
      const t0 = Date.now();
      const before = new Set((await loadNames()).map(n => n.path));
      const all = await walkNames();
      const added = new Set(
        before.size === 0
          ? []
          : all.filter(n => !before.has(n.path)).map(n => n.path),
      );
      names = all;
      const f = await namesFile();
      if (f !== null) {
        await writeTextAtomic(f, JSON.stringify(all));
      }
      log(
        TAG,
        `names: ${all.length} (${added.size} new) in ${Date.now() - t0} ms`,
      );
      refreshing = null;
      return {all, added};
    })().catch(e => {
      refreshing = null;
      throw e;
    });
  }
  return refreshing;
};

// ---- Pages: where they are now ----------------------------------------------

// Footer revs kept 30 s: typing re-runs the search at every key.
const revsCache = new Map<string, {at: number; revs: Map<number, string>}>();
const footerRevs = async (path: string): Promise<Map<number, string>> => {
  const c = revsCache.get(path);
  if (c !== undefined && Date.now() - c.at < 30_000) {
    return c.revs;
  }
  const revs = await readFooterRevs(path).catch(
    () => new Map<number, string>(),
  );
  revsCache.set(path, {at: Date.now(), revs});
  return revs;
};

const splitKey = (key: string): {id: string; rev: string} => {
  const at = key.lastIndexOf('@');
  return {id: key.slice(0, at), rev: key.slice(at + 1)};
};

// For the hits of one note: the page's current index when its content is
// unchanged (its block address is still in the footer: ~3 small reads),
// else "changed since" with the index it had.
export const placePages = async (
  path: string,
  hits: ReadonlyArray<{key: string; p: number | null}>,
): Promise<Map<string, {p: number | null; changed: boolean}>> => {
  const out = new Map<string, {p: number | null; changed: boolean}>();
  const revs = await footerRevs(path);
  if (revs.size === 0) {
    return out; // the note is gone or unreadable: leave the hits as they are
  }
  const byRev = new Map<string, number>();
  revs.forEach((rev, p) => byRev.set(rev, p));
  for (const h of hits) {
    const p = byRev.get(splitKey(h.key).rev);
    out.set(
      h.key,
      p !== undefined ? {p, changed: false} : {p: h.p, changed: true},
    );
  }
  return out;
};

// Open a note or document: at the page holding `key` (found by its PAGEID
// when its content changed), else where it was left (page 0 = no page).
export const openAt = async (
  path: string,
  key: string | null,
  fallbackP: number | null,
): Promise<boolean> => {
  let page = 0;
  if (key !== null) {
    const placed = (await placePages(path, [{key, p: fallbackP}])).get(key);
    if (placed !== undefined && !placed.changed && placed.p !== null) {
      page = placed.p + 1;
    } else {
      const id = splitKey(key).id;
      try {
        const snap = await readNoteSnapshot(path);
        snap.ids.forEach((v, p) => {
          if (v === id) {
            page = p + 1;
          }
        });
      } catch {
        // keep the fallback
      }
      if (page === 0 && fallbackP !== null) {
        page = fallbackP + 1;
      }
    }
  }
  try {
    const r = await overlayModule()?.openNoteAt?.(path, page);
    log(TAG, `open ${relPath(path)} p${page} → ${JSON.stringify(r)}`);
    return r?.success === true;
  } catch {
    return false;
  }
};

// ---- Deep search ------------------------------------------------------------

export type DeepProgress = {done: number; total: number; current: string};
export type DeepResult = {
  added: Set<string>; // new names since the last walk
  groups: TextGroup[]; // Supernote text of pages Mistral has not read
  total: number;
  stopped: boolean;
};

// The Supernote text of each note, kept for the session by footer stamp:
// a second Deep search re-reads only the notes changed since.
const recognCache = new Map<
  string,
  {
    stamp: string;
    pages: Array<{key: string; p: number; text: string; folded: string}>;
  }
>();

export const deepSearch = async (
  q: Query,
  onProgress: (p: DeepProgress) => void,
  stopped: () => boolean,
): Promise<DeepResult> => {
  const t0 = Date.now();
  onProgress({done: 0, total: 0, current: 'Looking for new files…'});
  const {all, added} = await refreshNames();
  const texts = await loadTexts();
  const read = new Set<string>();
  texts.forEach(d => d.pages.forEach(p => read.add(p.key)));
  const notes = all
    .filter(n => !n.dir && /\.note$/i.test(n.path) && pathOk(q, n.path, false))
    .map(n => n.path);
  const stamps = await readNoteStamps(notes).catch(
    () => new Map<string, string>(),
  );
  const groups: TextGroup[] = [];
  let total = 0;
  let shown = 0;
  let k = 0;
  for (const path of notes) {
    if (stopped()) {
      break;
    }
    onProgress({done: k, total: notes.length, current: relPath(path)});
    k++;
    const stamp = stamps.get(path) ?? '';
    let entry = recognCache.get(path);
    if (entry === undefined || stamp === '' || entry.stamp !== stamp) {
      try {
        const snap = await readNoteSnapshot(path);
        const pages: Array<{
          key: string;
          p: number;
          text: string;
          folded: string;
        }> = [];
        snap.recogn.forEach((text, p) => {
          if (text.trim() !== '') {
            const key = `${snap.ids.get(p) ?? ''}@${snap.revs.get(p) ?? ''}`;
            pages.push({key, p, ...searchable(text)});
          }
        });
        entry = {stamp, pages};
        if (stamp !== '') {
          recognCache.set(path, entry);
        }
      } catch {
        continue;
      }
    }
    const hits = entry.pages
      .filter(pg => !read.has(pg.key) && matchesTerms(q.terms, pg.folded))
      // 1.11: d: the page's creation (its id)
      .filter(pg =>
        q.dates.every(r => {
          const at = pageKeyTime(pg.key);
          return at !== null && at >= r.from && at < r.to;
        }),
      )
      .sort((a, b) => a.p - b.p);
    if (hits.length === 0) {
      continue;
    }
    total += hits.length;
    const room = MAX_RESULTS - shown;
    if (room > 0) {
      const kept = hits.slice(0, room);
      shown += kept.length;
      groups.push({
        path,
        hits: kept.map(h => ({
          key: h.key,
          p: h.p,
          snippet:
            q.dates.length > 0 && pageKeyTime(h.key) !== null
              ? [
                  {s: `${stampOf(pageKeyTime(h.key) as number)} · `, hit: true},
                  ...snippet(q, h.text, h.folded),
                ]
              : snippet(q, h.text, h.folded),
        })),
      });
    }
  }
  log(
    TAG,
    `deep search: ${k}/${notes.length} note(s), ${total} page(s), ${
      added.size
    } new name(s) in ${Date.now() - t0} ms${stopped() ? ' (stopped)' : ''}`,
  );
  return {added, groups, total, stopped: stopped()};
};

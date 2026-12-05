// 1.12: a note's titles and links (the .note's footer), and, per page, what
// goes in its .md: its title, its dates, its links (Obsidian). A link's
// target note is found by its FILE_ID, not by the path the tablet stored
// (that path can be wrong: a copy on the SD card, an old place).
import {overlayModule} from './overlayModule';
import {NOTE_ROOTS, type Settings} from './settings';
import {transcriptFile} from './reader';
import {readNoteSnapshot, type NoteSnapshot} from './noteTranscripts';
import {readTranscriptCache, type NoteCache} from './mistralNative';
import {pluginDir, readStateJson, writeTextAtomic} from './fs';
import {isExcluded} from '../core/export/exclude';
import {exportPaths} from '../core/export/layout';
import {dirname, relPath} from '../core/util/docPath';
import {pageKeys} from '../core/export/parts';
import {pageIdTime, stampOf} from '../core/util/pageDate';
import {findCached} from '../core/mistral/transcribe';
import {
  linkMd,
  type LinkTarget,
  type NoteDetails,
  type NoteLink,
  type PageInfo,
} from '../core/notefile/pageInfo';
import {warn} from '../core/util/log';

const TAG = '[SuperIndex.details]';

export type PageInfoOf = {
  info: (page0: number) => PageInfo;
  targets: string[]; // the FILE_IDs it links to
  fileId?: string;
};

export const readNoteDetails = async (
  path: string,
): Promise<NoteDetails | null> => {
  const r = await overlayModule()
    ?.noteDetails?.(path)
    .catch(() => null);
  if (r?.success !== true || typeof r.json !== 'string') {
    return null;
  }
  try {
    const o = JSON.parse(r.json);
    return {
      fileId: typeof o.fileId === 'string' ? o.fileId : undefined,
      titles: Array.isArray(o.titles) ? o.titles : [],
      links: Array.isArray(o.links) ? o.links : [],
    };
  } catch (e) {
    warn(TAG, `${path}: ${(e as Error).message}`);
    return null;
  }
};

// Every note of the tablet by its FILE_ID. Private notes are never read
// (not even their header): a link to one is found by its stored path only.
// Kept for the session, read again for a note whose date changed.
type IdEntry = {mtime: number; id: string};
const ids = new Map<string, IdEntry>();
let walkedAt = 0;
const fileIdIndex = async (s: Settings): Promise<Map<string, string[]>> => {
  const mod = overlayModule();
  if (Date.now() - walkedAt > 60_000) {
    const seen = new Set<string>();
    const stale: string[] = [];
    for (const root of NOTE_ROOTS) {
      const w = await mod?.walkTree?.(root, []).catch(() => null);
      if (w?.success !== true || typeof w.paths !== 'string') {
        continue;
      }
      const paths: string[] = w.paths === '' ? [] : w.paths.split('\n');
      paths.forEach((p, i) => {
        if (!/\.note$/i.test(p) || isExcluded(p, s.excluded)) {
          return;
        }
        seen.add(p);
        const mt = Number(w.mtimes?.[i] ?? 0);
        const e = ids.get(p);
        if (e === undefined || e.mtime !== mt) {
          ids.set(p, {mtime: mt, id: ''});
          stale.push(p);
        }
      });
    }
    for (const p of [...ids.keys()]) {
      if (!seen.has(p)) {
        ids.delete(p);
      }
    }
    for (let i = 0; i < stale.length; i += 200) {
      const part = stale.slice(i, i + 200);
      const r = await mod?.noteFileIds?.(part).catch(() => null);
      for (const p of part) {
        const e = ids.get(p);
        if (e !== undefined && typeof r?.[p] === 'string') {
          e.id = r[p];
        }
      }
    }
    walkedAt = Date.now();
  }
  const byId = new Map<string, string[]>();
  ids.forEach((e, p) => {
    // made private since the walk: never a target
    if (e.id !== '' && !isExcluded(p, s.excluded)) {
      byId.set(e.id, [...(byId.get(e.id) ?? []), p]);
    }
  });
  return byId;
};

const noteName = (p: string): string =>
  p.slice(p.lastIndexOf('/') + 1).replace(/\.note$/i, '');

// The target of a link, as the .md writes it.
const resolve = async (
  s: Settings,
  self: {path: string; fileId?: string},
  l: NoteLink,
  byId: Map<string, string[]>,
  names: Map<string, number>,
  snaps: Map<string, NoteSnapshot | null>,
): Promise<LinkTarget> => {
  if (l.type === 4) {
    return {kind: 'web', url: l.file || l.text, text: l.text};
  }
  const stored = l.file.trim();
  const fromId = byId.get(l.fileId) ?? [];
  // the stored path when it is the note itself, else the one the id finds
  let target =
    fromId.length > 0 ? (fromId.includes(stored) ? stored : fromId[0]) : null;
  const name = noteName(target ?? stored) || l.text;
  if (target === null) {
    if (stored !== '' && isExcluded(stored, s.excluded)) {
      return {kind: 'plain', name, why: 'private'};
    }
    return {kind: 'plain', name, why: 'not found'};
  }
  const whole = l.pageId === '' || l.pageId === 'none';
  // the page by its PAGEID (it follows the page), else its number then
  let page: number | undefined;
  if (!whole) {
    if (!snaps.has(target)) {
      snaps.set(target, await readNoteSnapshot(target).catch(() => null));
    }
    const snap = snaps.get(target);
    for (const [p, id] of snap?.ids ?? []) {
      if (id === l.pageId) {
        page = p + 1;
      }
    }
    page ??= l.objPage > 0 ? l.objPage : undefined;
  }
  // standard Markdown: the target .md from the linking .md's folder
  const rel = relPath(
    dirname(transcriptFile(s, self.path)),
    transcriptFile(s, target),
  );
  if (target === self.path || (self.fileId && l.fileId === self.fileId)) {
    return page !== undefined
      ? {kind: 'self', page}
      : {kind: 'note', file: mdName(s, target, names), rel, name};
  }
  return {kind: 'note', file: mdName(s, target, names), rel, name, page};
};

// The target's .md as Obsidian finds it: its name, or its path from
// EXPORT_FULL when two notes share the name.
const mdName = (
  s: Settings,
  note: string,
  names: Map<string, number>,
): string => {
  const md = transcriptFile(s, note).replace(/\.md$/, '');
  const full = `${exportPaths(s.folder).full}/`;
  return (names.get(noteName(note).toLowerCase()) ?? 0) > 1 &&
    md.startsWith(full)
    ? md.slice(full.length)
    : md.slice(md.lastIndexOf('/') + 1);
};

// Per page (0-based) what its .md shows, for a note that is not private.
export const notePageInfo = async (
  s: Settings,
  notePath: string,
  snap: NoteSnapshot,
  cache0?: NoteCache, // the export's, not saved yet
): Promise<PageInfoOf | null> => {
  const det = await readNoteDetails(notePath);
  if (det === null) {
    // not read (an old native build, a note being saved): every page is
    // left as it is, and the memory of its links too
    return null;
  }
  const keys = pageKeys(snap.count, snap.ids, snap.revs);
  const cache =
    cache0 ?? (await readTranscriptCache(notePath).catch(() => null));
  const links = new Map<number, string[]>();
  const targets = new Set<string>();
  if (det.links.length > 0) {
    const byId = await fileIdIndex(s);
    const names = new Map<string, number>();
    byId.forEach(ps =>
      ps.forEach(p => {
        const n = noteName(p).toLowerCase();
        names.set(n, (names.get(n) ?? 0) + 1);
      }),
    );
    const snaps = new Map<string, NoteSnapshot | null>([[notePath, snap]]);
    const sorted = det.links
      .filter(l => l.inout !== 1)
      .sort((a, b) => a.p - b.p || a.y - b.y || a.x - b.x);
    for (const l of sorted) {
      const t = await resolve(
        s,
        {path: notePath, fileId: det.fileId},
        l,
        byId,
        names,
        snaps,
      );
      if (l.fileId !== '' && l.fileId !== 'none' && l.fileId !== det.fileId) {
        targets.add(l.fileId);
      }
      links.set(l.p, [...(links.get(l.p) ?? []), linkMd(t, s.mdStyle)]);
    }
  }
  const titles = new Map<number, {level: number; y: number; words: string}>();
  for (const t of det.titles) {
    const cur = titles.get(t.p);
    const y = t.y ?? 0;
    // the top one, of the highest level
    if (
      cur === undefined ||
      t.level < cur.level ||
      (t.level === cur.level && y < cur.y)
    ) {
      titles.set(t.p, {level: t.level, y, words: (t.words ?? '').trim()});
    }
  }
  const info = (p: number): PageInfo => {
    const at = pageIdTime(snap.ids.get(p));
    const hit =
      cache !== null && keys[p] !== ''
        ? findCached(cache.pages, keys[p], '')
        : undefined;
    const mod = (hit as {mod?: number} | undefined)?.mod;
    return {
      created: at === null ? undefined : stampOf(at),
      modified: typeof mod === 'number' ? stampOf(mod) : undefined,
      starred: snap.stars.includes(p),
      keywords: snap.kws.filter(k => k.p === p).map(k => k.t),
      titled: titles.has(p),
      titleWords: titles.get(p)?.words || undefined,
      links: links.get(p) ?? [],
    };
  };
  const out = {info, targets: [...targets], fileId: det.fileId};
  await rememberLinks(notePath, out.fileId, out.targets).catch(() => undefined);
  return out;
};

// For the export and Rebuild: the note's page info read once.
export const pageInfoOf = async (
  s: Settings,
  notePath: string,
  snap?: NoteSnapshot,
  cache?: NoteCache,
): Promise<PageInfoOf | null> => {
  if (isExcluded(notePath, s.excluded)) {
    return null; // never read
  }
  const sn = snap ?? (await readNoteSnapshot(notePath).catch(() => null));
  if (sn === null || sn.ids.size === 0) {
    return null;
  }
  return notePageInfo(s, notePath, sn, cache);
};

// Which notes link to which (links.json): when a target is exported again
// (a page moved, a note renamed), the notes linking to it are rewritten.
type LinkMap = Record<string, {id?: string; to: string[]}>;
let linkMap: LinkMap | null = null;
const linksPath = async (): Promise<string | null> => {
  const d = await pluginDir();
  return d === null ? null : `${d}/links.json`;
};
const readLinks = async (): Promise<LinkMap> => {
  if (linkMap === null) {
    const p = await linksPath();
    const o = p === null ? null : await readStateJson(p).catch(() => null);
    linkMap = o !== null && typeof o === 'object' ? (o as LinkMap) : {};
  }
  return linkMap;
};
const rememberLinks = async (
  note: string,
  id: string | undefined,
  to: string[],
): Promise<void> => {
  const m = await readLinks();
  const cur = m[note];
  if (cur !== undefined && cur.id === id && cur.to.join() === to.join()) {
    return;
  }
  if (to.length === 0 && id === undefined) {
    delete m[note];
  } else {
    m[note] = {...(id !== undefined ? {id} : {}), to};
  }
  const p = await linksPath();
  if (p !== null) {
    await writeTextAtomic(p, JSON.stringify(m));
  }
};
// The notes (not these) that link to one of these notes.
export const notesLinkingTo = async (
  notes: readonly string[],
): Promise<string[]> => {
  const m = await readLinks();
  const wanted = new Set(
    notes.map(n => m[n]?.id).filter((x): x is string => x !== undefined),
  );
  if (wanted.size === 0) {
    return [];
  }
  return Object.entries(m)
    .filter(([n, e]) => !notes.includes(n) && e.to.some(t => wanted.has(t)))
    .map(([n]) => n);
};

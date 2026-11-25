// The ONE .note metadata reader (refactor v0.36 §1.1): PAGEIDs, per-page
// content-revs (block addresses) and the stored real-time-recognition
// transcripts all come from a SINGLE cached walk — so ids and revs can
// never describe two different file states (the pre-v0.36 bug surface:
// revs bypassed the cache while ids served from it).
//
// v0.22.15: the walk uses the NATIVE readFileRange (RandomAccessFile) —
// tail 4 bytes → footer → page blocks → RECOGNTEXT blocks: ~2×pages+2
// SMALL reads instead of fetch(file://)-ing the whole note through the
// JS bridge (measured 16 s for a 5.5 MB note — it janked the whole UI).
// The whole-file path stays as fallback if the native method is absent
// (no revs there: the range reader is what exposes the addresses).

import {overlayModule} from './overlayModule';
import {
  parseRecognTexts,
  parsePageIds,
  asLatin1,
  textFromRecognJson,
} from '../core/notefile/recognText';
import {base64ToBytes, utf8FromBytes} from '../core/util/base64';
import {footerSignature} from '../core/notefile/footerSig';
import {basename, isNoteName} from '../core/util/docPath';
import {log, warn} from '../core/util/log';

const SuperIndexOverlay = overlayModule();

export type NoteSnapshot = {
  ids: Map<number, string>; // 0-indexed page → stable PAGEID
  revs: Map<number, string>; // 0-indexed page → footer block address
  recogn: Map<number, string>; // 0-indexed page → stored RECOGNTEXT
  // v0.3.2: 0-indexed pages that HAVE a RECOGNTEXT block but no text in it —
  // a real-time page the recognizer found empty (blank or drawing-only).
  // Settled as blank by the engine, never sent to on-device OCR.
  blank: number[];
  // v0.5.4: the note's real-time-recognition switch, from the file header
  // (<FILE_RECOGN_TYPE:1>). undefined when the walk could not read it.
  rtr?: boolean;
  count: number; // page count as the FILE sees it
  // v0.37 smart search — harvested in the SAME walk:
  stars: number[]; // 0-indexed pages with a <FIVESTAR:…> mark
  landscape: number[]; // v0.5.9: 0-indexed pages turned to landscape (<ORIENTATION:1090>)
  kws: Array<{p: number; t: string}>; // Supernote keywords (page, text)
};

// Cache policy (v0.36.1, device measurement: the walk of a 104-page note
// takes 16-22 s of bridge IO on the Manta — the Library felt frozen):
// a cached snapshot is VERIFIED against the live footer (~3 small reads)
// instead of trusted for a blind TTL. The .note format is append-only, so
// "same per-page block addresses" ⇒ nothing changed ⇒ the walk is still
// exact. The TTL is only a hard memory bound, not the freshness signal.
// SLOTS = 3: the note under the panel, the scan's three workers and the
// page view do not evict each other into a re-walk per access.
const TTL_MS = 10 * 60_000;
const SLOTS = 3;
let cached: Array<{path: string; at: number; snap: NoteSnapshot}> = [];
// In-flight dedup: two concurrent callers (openDoc + page view) used to
// launch TWO full 22 s walks in parallel (seen in the device log).
let walking: {path: string; gen: number; p: Promise<NoteSnapshot>} | null =
  null;
// Bumped by invalidateNoteCache, PER PATH: a walk that started before an
// invalidation of the SAME note must not populate the cache with its (stale)
// result — a walk of another note is unaffected (review 2026-09-27 #10: one
// global counter discarded every concurrent walk).
const cacheGen = new Map<string, number>();
const genOf = (path: string): number => cacheGen.get(path) ?? 0;

const emptySnap = (): NoteSnapshot => ({
  ids: new Map(),
  revs: new Map(),
  recogn: new Map(),
  blank: [],
  count: 0,
  stars: [],
  landscape: [],
  kws: [],
});

const u32le = (b: Uint8Array): number =>
  (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0;

// Tail → footer block as a latin1 string (the page list "…<PAGEn:addr>…").
// ~3 small native reads (~50 ms) regardless of page count — does NOT walk
// the page blocks. Always fresh (bypasses the snapshot cache) — it is the
// freshness DETECTOR, never a stamping source. Null when the native range
// read is unavailable or the file/footer is malformed.
const readFooterString = async (notePath: string): Promise<string | null> => {
  const rfr = SuperIndexOverlay?.readFileRange;
  if (!rfr || !isNoteName(notePath)) {
    return null;
  }
  try {
    const read = async (
      off: number,
      len: number,
    ): Promise<Uint8Array | null> => {
      const r = await rfr(notePath, off, len);
      return r?.success && typeof r.bytesB64 === 'string'
        ? base64ToBytes(r.bytesB64)
        : null;
    };
    const stat = await rfr(notePath, 0, 6);
    if (
      !stat?.success ||
      typeof stat.fileSize !== 'number' ||
      stat.fileSize < 32
    ) {
      return null;
    }
    const size = stat.fileSize;
    const tail = await read(size - 4, 4);
    if (tail === null) {
      return null;
    }
    const footerAddr = u32le(tail);
    if (footerAddr <= 0 || footerAddr + 4 > size) {
      return null;
    }
    const lenB = await read(footerAddr, 4);
    if (lenB === null) {
      return null;
    }
    const flen = u32le(lenB);
    if (flen === 0 || flen > 4_000_000 || footerAddr + 4 + flen > size) {
      return null;
    }
    const footerB = await read(footerAddr + 4, flen);
    return footerB === null ? null : asLatin1(footerB);
  } catch {
    return null;
  }
};

// Footer-only per-page content-revs (~3 native reads, always fresh): the
// cache's change detector. Same source of truth as the full walk (the footer
// block addresses) at a fraction of the IO. Empty when the native range
// reader is absent.
export const readFooterRevs = async (
  notePath: string,
): Promise<Map<number, string>> => {
  const out = new Map<number, string>();
  const footer = await readFooterString(notePath);
  if (footer === null) {
    return out;
  }
  const re = /<PAGE(\d+):(\d+)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(footer)) !== null) {
    const page = parseInt(m[1], 10) - 1; // 1-indexed in the footer
    if (page >= 0) {
      out.set(page, m[2]);
    }
  }
  return out;
};

// Footer signatures for MANY notes in one bridge call (audit 2026-09-06).
// Falls back to the per-note reader when the native method is absent.
// A note the native side could not read maps to '' (caller: walk it).
export const readNoteStamps = async (
  paths: string[],
): Promise<Map<string, string>> => {
  const out = new Map<string, string>();
  if (paths.length === 0) {
    return out;
  }
  const ns = SuperIndexOverlay?.noteStamps;
  if (ns !== undefined) {
    try {
      const r = await ns(paths);
      for (const p of paths) {
        out.set(p, typeof r?.[p] === 'string' ? r[p] : '');
      }
      return out;
    } catch {
      // fall through to the slow path
    }
  }
  for (const p of paths) {
    const revs = await readFooterRevs(p).catch(() => new Map<number, string>());
    out.set(p, footerSignature(revs));
  }
  return out;
};

// Range-walk the .note structure with a handful of small native reads.
const readNoteViaRanges = async (
  notePath: string,
): Promise<NoteSnapshot | null> => {
  const rfr = SuperIndexOverlay?.readFileRange;
  if (!rfr) {
    return null; // native method absent → caller falls back
  }
  const read = async (off: number, len: number): Promise<Uint8Array | null> => {
    const r = await rfr(notePath, off, len);
    return r?.success && typeof r.bytesB64 === 'string'
      ? base64ToBytes(r.bytesB64)
      : null;
  };
  // Header flag (same as the native walk): the note's real-time-recognition
  // switch. Read once, 4 KB, before the footer.
  const head = await read(0, 4096);
  const rtrM =
    head === null ? null : /<FILE_RECOGN_TYPE:(\d+)>/.exec(asLatin1(head));
  const rtr = rtrM === null ? undefined : rtrM[1] === '1';
  const stat = await rfr(notePath, 0, 6);
  if (!stat?.success || typeof stat.fileSize !== 'number') {
    return null;
  }
  const size = stat.fileSize;
  if (size < 32 || asLatin1(base64ToBytes(stat.bytesB64 ?? '')) !== 'noteSN') {
    return emptySnap();
  }
  const blockAt = async (addr: number): Promise<Uint8Array | null> => {
    if (addr <= 0 || addr + 4 > size) {
      return null;
    }
    const lenB = await read(addr, 4);
    if (lenB === null) {
      return null;
    }
    const len = u32le(lenB);
    // Guard corrupt addresses (append-only format, stale offsets happen)
    if (len === 0 || len > 4_000_000 || addr + 4 + len > size) {
      return null;
    }
    return read(addr + 4, len);
  };
  const tail = await read(size - 4, 4);
  if (tail === null) {
    return null;
  }
  const footerB = await blockAt(u32le(tail));
  if (footerB === null) {
    return emptySnap();
  }
  const footer = asLatin1(footerB);
  const snap = emptySnap();
  if (rtr !== undefined) {
    snap.rtr = rtr;
  }
  for (const m of footer.matchAll(/<PAGE(\d+):(\d+)>/g)) {
    await readPageBlock(snap, parseInt(m[1], 10) - 1, m[2], blockAt).catch(
      () => undefined,
    ); // skip this page, keep the others
  }
  for (const km of footer.matchAll(/<KEYWORD_[^:>]*:(\d+)>/g)) {
    await readKeywordBlock(snap, parseInt(km[1], 10), blockAt).catch(
      () => undefined,
    );
  }
  snap.stars.sort((a, b) => a - b);
  snap.kws.sort((a, b) => a.p - b.p || a.t.localeCompare(b.t));
  return snap;
};

type BlockReader = (addr: number) => Promise<Uint8Array | null>;

// One <PAGEn:addr> footer entry → rev, PAGEID, star, stored text (or blank).
// The block address IS the page's content rev — same walk as the ids, so
// the two maps are coherent by construction.
const readPageBlock = async (
  snap: NoteSnapshot,
  pageNum: number,
  rev: string,
  blockAt: BlockReader,
): Promise<void> => {
  if (pageNum < 0) {
    return;
  }
  snap.count = Math.max(snap.count, pageNum + 1);
  snap.revs.set(pageNum, rev);
  const pageB = await blockAt(parseInt(rev, 10));
  if (pageB === null) {
    return;
  }
  const info = asLatin1(pageB);
  const id = /<PAGEID:([^>]+)>/.exec(info);
  if (id !== null && id[1].length > 0) {
    snap.ids.set(pageNum, id[1]);
  }
  if (info.includes('<FIVESTAR:')) {
    snap.stars.push(pageNum); // the five-pointed star mark: a bare key in the page block
  }
  if (info.includes('<ORIENTATION:1090>')) {
    snap.landscape.push(pageNum);
  }
  const rt = /<RECOGNTEXT:(\d+)>/.exec(info);
  const recognB = rt ? await blockAt(parseInt(rt[1], 10)) : null;
  if (recognB !== null) {
    const text = textFromRecognJson(base64ToBytes(asLatin1(recognB)));
    if (text.length > 0) {
      snap.recogn.set(pageNum, text);
    } else {
      snap.blank.push(pageNum);
    }
  }
};

// One footer KEYWORD_ entry → {page, text}. The keyword text is UTF-8 in the
// block: latin1 chars map 1:1 to bytes, so the raw bytes are sliced at the
// match and decoded properly (accents would otherwise arrive as mojibake).
const readKeywordBlock = async (
  snap: NoteSnapshot,
  addr: number,
  blockAt: BlockReader,
): Promise<void> => {
  const kb = await blockAt(addr);
  if (kb === null) {
    return;
  }
  const meta = asLatin1(kb);
  const pg = /<KEYWORDPAGE:(\d+)>/.exec(meta);
  const kw = /<KEYWORD:([^>]*)>/.exec(meta);
  if (pg !== null && kw !== null && kw[1].length > 0) {
    const start = (kw.index ?? 0) + '<KEYWORD:'.length;
    snap.kws.push({
      p: parseInt(pg[1], 10) - 1,
      t: utf8FromBytes(kb.slice(start, start + kw[1].length)),
    });
  }
};

// Two snapshots describe the same file state iff their footer maps match
// (append-only format: any page edit moves that page's block address).
const sameRevs = (a: Map<number, string>, b: Map<number, string>): boolean => {
  if (a.size !== b.size) {
    return false;
  }
  for (const [k, v] of a) {
    if (b.get(k) !== v) {
      return false;
    }
  }
  return true;
};

// The Kotlin walkNote is a port of readNoteViaRanges; this converts its
// output to the same NoteSnapshot shape, defensively (a malformed field
// drops that page/keyword, a malformed document returns null → the JS
// walk takes over).
const snapshotFromWalkJson = (raw: string): NoteSnapshot | null => {
  try {
    const obj = JSON.parse(raw) as {
      count?: unknown;
      pages?: unknown;
      kws?: unknown;
      rtr?: unknown;
    };
    if (
      typeof obj.count !== 'number' ||
      !Array.isArray(obj.pages) ||
      !Array.isArray(obj.kws)
    ) {
      return null;
    }
    const snap = emptySnap();
    snap.count = obj.count;
    if (typeof obj.rtr === 'boolean') {
      snap.rtr = obj.rtr;
    }
    for (const p of obj.pages as Array<{
      p?: unknown;
      rev?: unknown;
      id?: unknown;
      star?: unknown;
      landscape?: unknown;
      recogn?: unknown;
      hasRecogn?: unknown;
    }>) {
      if (typeof p?.p !== 'number' || p.p < 0) {
        continue;
      }
      if (typeof p.rev === 'string') {
        snap.revs.set(p.p, p.rev);
      }
      if (typeof p.id === 'string' && p.id.length > 0) {
        snap.ids.set(p.p, p.id);
      }
      if (p.star === true) {
        snap.stars.push(p.p);
      }
      if (p.landscape === true) {
        snap.landscape.push(p.p);
      }
      if (typeof p.recogn === 'string' && p.recogn.length > 0) {
        snap.recogn.set(p.p, p.recogn);
      } else if (p.hasRecogn === true) {
        snap.blank.push(p.p);
      }
    }
    for (const k of obj.kws as Array<{p?: unknown; t?: unknown}>) {
      if (
        typeof k?.p === 'number' &&
        typeof k.t === 'string' &&
        k.t.length > 0
      ) {
        snap.kws.push({p: k.p, t: k.t});
      }
    }
    snap.stars.sort((a, b) => a - b);
    snap.kws.sort((a, b) => a.p - b.p || a.t.localeCompare(b.t));
    return snap;
  } catch {
    return null;
  }
};

const walkNote = async (notePath: string): Promise<NoteSnapshot> => {
  const t0 = Date.now();
  let snap: NoteSnapshot | null = null;
  let via = 'native';
  // v0.67: the native walk first — one bridge call, parsing on a native
  // background thread (the 2-7 s JS walks were the post-reinstall UI
  // freeze). Any failure falls through to the proven JS paths.
  const wn = SuperIndexOverlay?.walkNote;
  if (wn !== undefined) {
    try {
      const r = await wn(notePath);
      if (r?.success === true && typeof r.json === 'string') {
        snap = snapshotFromWalkJson(r.json);
      }
    } catch {
      // fall through
    }
  }
  if (snap === null) {
    via = 'ranges';
    snap = await readNoteViaRanges(notePath).catch(() => null);
  }
  if (snap === null) {
    // Fallback: whole-file fetch (slow on big notes, but always works).
    // No revs on this path — pageNeedsRead then treats them as unknown
    // and never churns on missing data.
    via = 'full-fetch';
    const res = await fetch(`file://${notePath}`);
    if (!res.ok) {
      return emptySnap();
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    const ids = parsePageIds(bytes);
    snap = {
      ids,
      revs: new Map(),
      recogn: parseRecognTexts(bytes),
      blank: [],
      count: ids.size > 0 ? Math.max(...ids.keys()) + 1 : 0,
      stars: [],
      landscape: [],
      kws: [],
    };
  }
  log(
    '[SuperIndex.note]',
    `snapshot: ${snap.recogn.size} transcript(s), ${snap.blank.length} blank, ${
      snap.ids.size
    } id(s), ${snap.count} page(s) in ${basename(notePath)} (${via}, ${
      Date.now() - t0
    } ms)`,
  );
  return snap;
};

const readNote = async (notePath: string): Promise<NoteSnapshot> => {
  if (!isNoteName(notePath)) {
    return emptySnap(); // PDFs/EPUBs have neither RECOGNTEXT nor PAGEID blocks
  }
  const now = Date.now();
  const hit = cached.find(c => c.path === notePath && now - c.at < TTL_MS);
  // Why a full (multi-second) walk is about to happen — the misses are
  // the expensive path, so each one says WHY (perf diagnostic, v0.54.1:
  // a send was observed walking a 106-page note 3× in a row).
  let missReason = hit
    ? '' // decided below
    : cached.some(c => c.path === notePath)
    ? 'ttl-expired'
    : 'cold';
  if (hit) {
    // Content-verified cache: the footer (~3 reads, always fresh) says
    // whether the cached walk still describes the on-disk file. Only when
    // the footer moved (edit / add / delete / reorder) do we re-walk.
    if (hit.snap.revs.size > 0) {
      const live = await readFooterRevs(notePath).catch(
        () => new Map<number, string>(),
      );
      if (sameRevs(hit.snap.revs, live)) {
        hit.at = now; // still exact — keep it hot
        return hit.snap;
      }
      cached = cached.filter(c => c !== hit); // stale — fall through to walk
      missReason = 'footer-changed';
    } else {
      return hit.snap; // fallback snapshot (no revs): plain TTL behavior
    }
  }
  log(
    '[SuperIndex.note]',
    `snapshot MISS (${missReason}) → walking ${basename(notePath)}`,
  );
  // In-flight dedup: join a walk already running for this note.
  if (walking !== null && walking.path === notePath) {
    return walking.p;
  }
  const gen = genOf(notePath);
  const slot = {
    path: notePath,
    gen,
    p: undefined as unknown as Promise<NoteSnapshot>,
  };
  slot.p = (async () => {
    try {
      const snap = await walkNote(notePath);
      // Only cache if no invalidation happened while we walked (the walk
      // can take >15 s on a big note — plenty of time for the file to be
      // declared stale under us) — and never an EMPTY snapshot: a footer
      // the firmware has not flushed yet must be re-read next time, not
      // served for 10 minutes (review 2026-09-27 F2).
      if (genOf(notePath) === gen && snap.count > 0) {
        cached = [
          {path: notePath, at: Date.now(), snap},
          ...cached.filter(c => c.path !== notePath),
        ].slice(0, SLOTS);
      } else {
        // The fence: an invalidation landed while we walked — the result
        // is served to the callers but NOT cached, so the NEXT reader
        // re-walks. Loud on purpose: this is the "phantom re-walk" path.
        log(
          '[SuperIndex.note]',
          `snapshot NOT cached (invalidated during walk) for ${notePath
            .split('/')
            .pop()}`,
        );
      }
      return snap;
    } catch (e) {
      warn(
        '[SuperIndex.note]',
        `note snapshot read failed: ${(e as Error).message}`,
      );
      return emptySnap();
    } finally {
      if (walking === slot) {
        walking = null;
      }
    }
  })();
  walking = slot;
  return slot.p;
};

// Drop the cached snapshot of a note — used when the on-disk file is
// suspected STALE (a page was just created: the firmware flushes the
// .note lazily, so the footer can lag the in-memory state). Also fences
// any walk currently in flight: its result will be served to its callers
// but not cached.
export const invalidateNoteCache = (notePath: string): void => {
  cached = cached.filter(c => c.path !== notePath);
  cacheGen.set(notePath, genOf(notePath) + 1);
  if (walking !== null && walking.path === notePath) {
    walking = null;
  }
};

// Full cached snapshot (ids + revs + recogn + stars + kws + count) in one call
// — the engine wants all of it coherently from the SAME walk.
export const readNoteSnapshot = (notePath: string): Promise<NoteSnapshot> =>
  readNote(notePath);

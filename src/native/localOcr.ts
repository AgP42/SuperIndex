// Path B — ON-DEVICE recognition of a page that has NO stored Real Time
// Recognition text. Two SDK calls: getElements(page) → the page's strokes,
// then recognizeElements(strokes, fullPageSize) → text, in stroke chunks under
// the recognizer's time budget. No render is needed. `any`-typed against
// sn-plugin-lib (its TS types fight real usage).

import {PluginFileAPI, PluginCommAPI} from 'sn-plugin-lib';
import {sleep} from '../core/util/sleep';
import {basename} from '../core/util/docPath';
import {
  HostExhausted,
  HostUnavailable,
  okResult,
  requireResult,
  withTimeout,
  type ApiResp,
} from './hostApi';
import {log, warn} from '../core/util/log';
import {pageTypedText} from '../core/notefile/typedText';

// Element page indices: measured 0-BASED on the Manta (device test, 2026-09-06:
// "Redo this page" on page 1/4 returned page 2/4's text with the old +1).
// The store is 0-based throughout, so nothing is added.
const ELEMENT_PAGE_BASE = 0;
const elPage = (page0: number): number => page0 + ELEMENT_PAGE_BASE;

const RECOGNIZE_RETRIES = 3;

// Full page size (recognizeElements REJECTS a lasso-sized rect — gotcha #25).
// getPageSize is FILE:READ-gated; getPageDisplaySize (current page, ungated)
// is the fallback when the requested page is the open one.
export const pageSize = async (
  notePath: string,
  page0: number,
): Promise<{width: number; height: number} | null> => {
  try {
    const r = await (PluginFileAPI as any).getPageSize(notePath, page0);
    const s = okResult<{width: number; height: number}>(r);
    if (s && s.width > 0 && s.height > 0) {
      return s;
    }
  } catch {
    // fall through
  }
  try {
    const r = await (PluginCommAPI as any).getPageDisplaySize();
    const s = okResult<{width: number; height: number}>(r);
    if (s && s.width > 0 && s.height > 0) {
      return s;
    }
  } catch {
    // none available
  }
  return null;
};

// Total element count for a page (0 = no ink → blank, skip OCR). Optional:
// absent/failed → returns null and the caller runs the normal OCR.
const elementCount = async (
  notePath: string,
  page0: number,
): Promise<number | null> => {
  try {
    const r = await (PluginFileAPI as any).getElementCounts(
      notePath,
      elPage(page0),
    );
    const n = okResult<number>(r);
    return typeof n === 'number' ? n : null;
  } catch {
    return null;
  }
};

// Give the host back what a page cost it: each element, then the element
// cache itself (`clearElementCache`, the only lever the SDK offers). Measured
// necessity, 2026-09-27: without it the note app's heap climbed ~2.5 MB per
// page until it aborted at 512 MB, killing the document app mid-run.
let cacheClearMissing = false;
const recycleAll = (els: any[]): void => {
  for (const e of els) {
    try {
      e?.recycle?.();
    } catch {
      // best-effort native-memory free
    }
  }
  try {
    const clear = (PluginCommAPI as any).clearElementCache;
    if (typeof clear === 'function') {
      clear.call(PluginCommAPI);
    } else if (!cacheClearMissing) {
      cacheClearMissing = true;
      warn(
        '[SuperIndex.ocr]',
        'clearElementCache is absent on this firmware — the host keeps every page it serves',
      );
    }
  } catch (e) {
    warn('[SuperIndex.ocr]', `clearElementCache: ${(e as Error).message}`);
  }
};

// How long the HOST took to hand us a page's elements. Normally a fraction of
// a second; seconds mean it is thrashing its garbage collector, and the next
// page may kill it. Three in a row and we stop while everything is still
// saved, instead of being killed mid-page.
const SLOW_HOST_MS = 5_000;
const SLOW_HOST_STRIKES = 3;
let slowStrikes = 0;

export type LocalOcrResult =
  | {ok: true; text: string; blank: boolean}
  // `timeout`: the call blew the recognizer's time budget (116/117 after a
  // long wait) — the chunk was too big; halve it, do not retry as is.
  | {ok: false; error: string; timeout: boolean};

// Element types recognizeElements accepts: strokes only (Element.TYPE_STROKE
// = 0). Titles (100), pictures (200), text boxes (500+), links, geometry make
// the host reject the whole call ("Type is outside the allowed range").
const TYPE_STROKE = 0;

// Measured 2026-09-20: error 116 ("connect to Wi-Fi to activate") is what the
// recognizer returns when a call exceeds its time budget (117 first, then
// 116), not an activation problem. ANY failure that arrives after a long
// wait is therefore the oversize signal: returned at once (timeout: true) so
// the caller halves the chunk — never retried as is (review 2026-09-27 F24:
// two timed-out calls per oversize chunk wasted ~45 s each).
const TIMEOUT_MS = 15_000;

// The recognizer call itself, with the retry policy: a quick 117 is
// transient (retry, 3 attempts); a slow failure is a timeout (no retry);
// anything else stops after one retry. A thrown bridge error is a failed
// call, not a host refusal.
const recognizeStrokes = async (
  strokes: any[],
  size: {width: number; height: number},
): Promise<LocalOcrResult> => {
  for (let attempt = 0; attempt < RECOGNIZE_RETRIES; attempt++) {
    const t0 = Date.now();
    let msg: string;
    try {
      const rr = await (PluginCommAPI as any).recognizeElements(strokes, size);
      const text = okResult<string>(rr);
      if (typeof text === 'string') {
        return {ok: true, text, blank: text.trim().length === 0};
      }
      msg =
        (rr as ApiResp<string>)?.error?.message ??
        `recognize failed (${JSON.stringify(rr).slice(0, 120)})`;
    } catch (e) {
      msg = (e as Error).message;
    }
    if (Date.now() - t0 >= TIMEOUT_MS) {
      return {ok: false, error: msg, timeout: true};
    }
    if (!/117/.test(msg) && attempt >= 1) {
      return {ok: false, error: msg, timeout: false};
    }
    await sleep(400);
  }
  return {ok: false, error: 'recognize failed after retries', timeout: false};
};

// Measured on the Manta (2026-09-20, closed note, 1053-stroke page):
//   50 strokes → OK 3.5 s · 150 → OK 7.7 s · 400 → OK 17.8 s · 1053 → FAIL
//   after 27 s (error 117 then 116 "connect to Wi-Fi", a misleading message).
// So the recognizer accepts a CLOSED note, ~45 ms per stroke, with a hard cap
// around 20–25 s per call. A page is therefore sent in chunks (writing order
// = numInPage), their texts joined in order. The chunk size ADAPTS to the
// device: halved on a timeout, grown back by a quarter after three clean
// calls, so a loaded device pays one timed-out call per run, not one per
// chunk. No note ever needs to be opened for OCR.
const MAX_CHUNK = 300;
const MIN_CHUNK = 40;
let chunkSize = MAX_CHUNK;
let cleanCalls = 0;
// Halve to below what just failed (a failed tail slice may be smaller than
// the current chunk size).
const noteTimeout = (failedLen: number): void => {
  chunkSize = Math.max(
    MIN_CHUNK,
    Math.min(Math.floor(chunkSize / 2), Math.floor(failedLen / 2)),
  );
  cleanCalls = 0;
  log(
    '[SuperIndex.ocr]',
    `recognizer timeout on ${failedLen} strokes → chunk size ${chunkSize}`,
  );
};
const noteSuccess = (): void => {
  if (++cleanCalls >= 3 && chunkSize < MAX_CHUNK) {
    chunkSize = Math.min(MAX_CHUNK, Math.round(chunkSize * 1.25));
    cleanCalls = 0;
  }
};

const recognizeChunk = async (
  strokes: any[],
  size: {width: number; height: number},
): Promise<LocalOcrResult> => {
  const r = await recognizeStrokes(strokes, size);
  if (r.ok) {
    noteSuccess();
    return r;
  }
  if (r.timeout) {
    noteTimeout(strokes.length);
  }
  if (!r.timeout || strokes.length <= MIN_CHUNK) {
    return r;
  }
  // Too big for the recognizer's time budget: halve and retry both halves.
  const mid = Math.floor(strokes.length / 2);
  const a = await recognizeChunk(strokes.slice(0, mid), size);
  if (!a.ok) {
    return a;
  }
  const b = await recognizeChunk(strokes.slice(mid), size);
  if (!b.ok) {
    return b;
  }
  const text = [a.text, b.text].filter(t => t.trim().length > 0).join('\n');
  return {ok: true, text, blank: text.trim().length === 0};
};

// Recognize one page (0-indexed) with the device's local OCR, note open or
// not. `blank` is true when the page has no ink at all.
// Pen types the recognizer accepts (sn-plugin-lib Element.ts: 10 fineliner,
// 1 pressure pen, 11 marker, 15 calligraphy). An old A5X note carries other
// ids and the host answers "Invalid pen type. Cannot call the API." for the
// whole call (device, 2026-09-20) — those strokes are left out.
const PEN_OK = new Set([1, 10, 11, 15]);
const penOf = (e: any): number =>
  typeof e?.penType === 'number'
    ? e.penType
    : typeof e?.stroke?.penType === 'number'
    ? e.stroke.penType
    : -1;

// Throws HostUnavailable when the host refused the page's elements (device
// asleep): the caller must stop, not record a blank page (review 2026-09-27
// T1). Any other failure is a result, never an exception.
export const recognizePage = async (
  notePath: string,
  page0: number,
): Promise<LocalOcrResult> => {
  const t0 = Date.now();
  // Elements FIRST: a refused host must surface as HostUnavailable, not as
  // "page size unavailable" (lot 3 review P1).
  const tEl = Date.now();
  const els = requireResult<any[]>(
    await (PluginFileAPI as any).getElements(elPage(page0), notePath),
    'getElements',
  );
  const elMs = Date.now() - tEl;
  if (!Array.isArray(els)) {
    throw new Error('getElements: unexpected result shape');
  }
  if (elMs >= SLOW_HOST_MS) {
    slowStrikes++;
    warn(
      '[SuperIndex.ocr]',
      `the host took ${(elMs / 1000).toFixed(1)} s to serve page ${
        page0 + 1
      }'s elements (strike ${slowStrikes}/${SLOW_HOST_STRIKES})`,
    );
    if (slowStrikes >= SLOW_HOST_STRIKES) {
      recycleAll(els);
      slowStrikes = 0;
      throw new HostExhausted(
        `the host needed ${(elMs / 1000).toFixed(1)} s to load a page`,
      );
    }
  } else {
    slowStrikes = 0;
  }
  try {
    const cnt = await elementCount(notePath, page0);
    const size = await pageSize(notePath, page0);
    if (size === null) {
      return {ok: false, error: 'page size unavailable', timeout: false};
    }
    // Typed text (text boxes, converted headings): read as is, no recognizer.
    const typed = pageTypedText(els);
    const allStrokes = els.filter(e => e?.type === TYPE_STROKE);
    const strokes = allStrokes
      .filter(e => PEN_OK.has(penOf(e)))
      .sort((a, b) => (a.numInPage ?? 0) - (b.numInPage ?? 0));
    if (strokes.length === 0 && typed.length > 0) {
      const text = typed.join('\n');
      log(
        '[SuperIndex.ocr]',
        `page index ${page0}: typed text only, ${typed.length} block(s) → ${
          text.length
        } chars (${basename(notePath)})`,
      );
      return {ok: true, text, blank: false};
    }
    if (strokes.length === 0) {
      // Truly empty only when the host sees no element at all; otherwise the
      // page has content the recognizer cannot take — say so, keep it owed.
      const types = new Map<string, number>();
      for (const e of els) {
        const k =
          e?.type === TYPE_STROKE ? `stroke/pen${penOf(e)}` : `type${e?.type}`;
        types.set(k, (types.get(k) ?? 0) + 1);
      }
      const desc = [...types].map(([k, n]) => `${k}×${n}`).join(' ');
      log(
        '[SuperIndex.ocr]',
        `page index ${page0}: no recognizable stroke (count=${
          cnt ?? '?'
        }, elements=${els.length}${desc ? `: ${desc}` : ''}) (${basename(
          notePath,
        )})`,
      );
      if ((cnt === 0 || cnt === null) && els.length === 0) {
        return {ok: true, text: '', blank: true}; // no ink at all
      }
      return {
        ok: false,
        error: `unsupported content (${desc || 'no strokes'})`,
        timeout: false,
      };
    }
    if (strokes.length < allStrokes.length) {
      log(
        '[SuperIndex.ocr]',
        `page index ${page0}: ${
          allStrokes.length - strokes.length
        } stroke(s) with an unsupported pen skipped`,
      );
    }
    const texts: string[] = [];
    let chunks = 0;
    for (let i = 0; i < strokes.length; ) {
      const n = chunkSize; // re-read each time: a timeout shrinks it mid-page
      const cr = await recognizeChunk(strokes.slice(i, i + n), size);
      chunks++;
      if (!cr.ok) {
        return cr;
      }
      if (cr.text.trim().length > 0) {
        texts.push(cr.text);
      }
      i += n;
    }
    // Typed blocks first (headings sit at the top), then the handwriting.
    const text = [...typed, ...texts].join('\n');
    log(
      '[SuperIndex.ocr]',
      `page index ${page0}: ${strokes.length} strokes in ${chunks} chunk(s)${
        typed.length > 0 ? ` + ${typed.length} typed block(s)` : ''
      } → ${text.length} chars in ${((Date.now() - t0) / 1000).toFixed(1)} s ` +
        `(host ${(elMs / 1000).toFixed(1)} s) (${basename(notePath)})`,
    );
    return {ok: true, text, blank: text.trim().length === 0};
  } catch (e) {
    if (e instanceof HostUnavailable) {
      throw e;
    }
    return {ok: false, error: (e as Error).message, timeout: false}; // a bridge error = one failed page
  } finally {
    recycleAll(els);
  }
};

// What a page holds without running the recognizer: its typed text (text
// boxes, converted headings) and how many handwritten strokes it has.
// Throws HostUnavailable when the host refuses the page.
export const pageInk = async (
  notePath: string,
  page0: number,
): Promise<{typed: string[]; strokes: number}> => {
  const els = requireResult<any[]>(
    await withTimeout(
      (PluginFileAPI as any).getElements(elPage(page0), notePath),
      60_000,
      'getElements',
    ),
    'getElements',
  );
  if (!Array.isArray(els)) {
    throw new Error('getElements: unexpected result shape');
  }
  try {
    return {
      typed: pageTypedText(els),
      strokes: els.filter(e => e?.type === TYPE_STROKE).length,
    };
  } finally {
    recycleAll(els);
  }
};

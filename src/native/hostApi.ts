// The host (sn-plugin-lib) answers every call with {success, result, error}
// and never throws for a refused call. ONE reader for that envelope, and ONE
// error class for "the host did not serve this": device asleep, note app
// gone, permission not granted (device log 2026-09-27 13:28: 2 821 instant
// refusals after "Going to sleep due to timeout"). Engines treat it as fatal
// for the whole pass — nothing is written, the pass resumes later — instead
// of recording refusals as blank pages or unreadable headings.
export type ApiResp<T> = {
  success?: boolean;
  result?: T;
  error?: {code?: number; message?: string};
};

export class HostUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HostUnavailable';
  }
}

// The host app is ALIVE but out of memory: it has been serving page after page
// and its heap is full (device 2026-09-27: com.ratta.supernote.note died with
// OutOfMemoryError at 507/512 MB while serving getElements, after 205 pages in
// 78 minutes). Stopping the pass is the same reflex as for a sleeping device,
// but the user needs to hear something else — and to know nothing was lost.
export class HostExhausted extends HostUnavailable {
  constructor(message: string) {
    super(message);
    this.name = 'HostExhausted';
  }
}

// The host refuses per-FILE too, and that is not the same thing: "File is
// locked. Cannot call this API. Please try again later!" means the app holds
// this document open (device log 2026-09-27, the `.mark` of an open PDF).
// One page fails; the pass goes on. Only a host that serves NOTHING is
// HostUnavailable (device asleep).
const FILE_BUSY_RE = /lock|busy|in use|try again/i;

// The result of a successful call, or null (failed / absent / no result).
export const okResult = <T>(r: unknown): T | null => {
  const rr = r as ApiResp<T> | null;
  return rr?.success === true && rr.result !== undefined ? rr.result : null;
};
// Some host calls answer the bare value instead of the envelope.
export const resultString = (r: unknown): string | null => {
  if (typeof r === 'string') {
    return r;
  }
  const s = okResult<unknown>(r) ?? (r as {result?: unknown} | null)?.result;
  return typeof s === 'string' ? s : null;
};
export const resultNumber = (r: unknown): number | null => {
  if (typeof r === 'number') {
    return r;
  }
  const n = okResult<unknown>(r) ?? (r as {result?: unknown} | null)?.result;
  return typeof n === 'number' ? n : null;
};
export const succeeded = (r: unknown): boolean =>
  (r as ApiResp<unknown> | null)?.success === true || r === true;

// The result of a call that MUST have been served: throws HostUnavailable
// on a refused call ({success:false}), or on an unusable envelope.
export const requireResult = <T>(r: unknown, what: string): T => {
  const rr = r as ApiResp<T> | null;
  if (rr?.success === true && rr.result !== undefined) {
    return rr.result;
  }
  const why =
    rr?.error?.message ??
    (rr?.success === false ? 'refused by the host' : 'no result');
  if (FILE_BUSY_RE.test(why)) {
    throw new Error(`${what}: ${why}`); // this file only, right now
  }
  throw new HostUnavailable(`${what}: ${why}`);
};

// A host call that never answers must not hang an export forever (device
// 2026-11-13: a batch waited on a call until the tablet was force-restarted).
export const withTimeout = <T>(
  p: Promise<T>,
  ms: number,
  what: string,
): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(
      () =>
        reject(
          new HostUnavailable(
            `${what}: no answer after ${Math.round(ms / 1000)} s`,
          ),
        ),
      ms,
    );
    p.then(
      v => {
        clearTimeout(t);
        resolve(v);
      },
      e => {
        clearTimeout(t);
        reject(e);
      },
    );
  });

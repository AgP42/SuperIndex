// SuperIndex 1.0: the tablet's own reading of every page, kept in the
// plugin's private memory. It is read for every note at each export, the
// private ones included (never sent, never written to the export folder):
// it tells blank pages apart, goes to Mistral as a hint, stands in when
// Mistral fails, and makes private notes searchable.
// One JSON per note, like the Mistral cache, keyed by PAGEID@rev: a page is
// recognized again only when its ink changed.
import {fnv} from '../core/util/hash';
import {pluginDir, readTextFileUtf8, writeTextAtomic} from './fs';
import {makeWriteQueue} from '../core/util/writeQueue';

export type LocalPage = {text: string; at: number; p: number};
export type LocalText = {
  path: string; // the .note
  private: boolean; // excluded from the export when it was last read
  sig?: string; // a private note: its signature when every page was read
  pages: Record<string, LocalPage>; // "PAGEID@rev" → its text
};

const listeners = new Set<(c: LocalText) => void>();
export const onLocalTextWritten = (
  fn: (c: LocalText) => void,
): (() => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export const localTextDir = async (): Promise<string | null> => {
  const d = await pluginDir();
  return d === null ? null : `${d}/localtext`;
};

// 1.13.2: the file of a note's reading by the tablet (to delete it)
export const localTextFile = (notePath: string): Promise<string | null> =>
  fileOf(notePath);

const fileOf = async (notePath: string): Promise<string | null> => {
  const d = await localTextDir();
  if (d === null) {
    return null;
  }
  const base = notePath
    .slice(notePath.lastIndexOf('/') + 1)
    .replace(/\.note$/i, '')
    .replace(/[^\p{L}\p{N}_-]+/gu, '_')
    .slice(0, 40);
  return `${d}/${base}-${fnv(notePath)}.json`;
};

export const isLocalText = (o: unknown): o is LocalText =>
  o !== null &&
  typeof o === 'object' &&
  typeof (o as LocalText).path === 'string' &&
  (o as LocalText).pages !== null &&
  typeof (o as LocalText).pages === 'object';

export const readLocalText = async (notePath: string): Promise<LocalText> => {
  const empty: LocalText = {path: notePath, private: false, pages: {}};
  const f = await fileOf(notePath);
  if (f === null) {
    return empty;
  }
  try {
    const raw = await readTextFileUtf8(f);
    const o: unknown = raw ? JSON.parse(raw) : null;
    return isLocalText(o) && o.path === notePath ? o : empty;
  } catch {
    return empty;
  }
};

const queue = makeWriteQueue();

// A private note read completely: not read again until it changes.
export const markLocalRead = async (
  notePath: string,
  sig: string,
): Promise<void> => {
  const c = await readLocalText(notePath);
  await writeLocalText({...c, sig});
};

// Keeps only the pages the note has now (an edited page's old text goes).
export const writeLocalText = (
  c: LocalText,
  liveKeys?: ReadonlySet<string>,
): Promise<boolean> =>
  queue(async () => {
    const f = await fileOf(c.path);
    if (f === null) {
      return false;
    }
    const pages =
      liveKeys === undefined
        ? c.pages
        : Object.fromEntries(
            Object.entries(c.pages).filter(([k]) => liveKeys.has(k)),
          );
    const next = {...c, pages};
    const ok = await writeTextAtomic(f, JSON.stringify(next));
    if (ok) {
      listeners.forEach(fn => {
        try {
          fn(next);
        } catch {}
      });
    }
    return ok;
  });

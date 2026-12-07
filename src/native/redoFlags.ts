// SuperIndex 1.13: the notes waiting to be read again by Mistral (Manage
// transcripts). This mark only makes Do all count them as modified; the
// pages to send are in each note's cache file (redo), saved with its
// readings. Lost, it costs nothing: the note waits for its next change.
import {pluginDir, readStateJson, writeTextAtomic} from './fs';
import {makeWriteQueue} from '../core/util/writeQueue';

type Flags = {v: 1; notes: Record<string, number>};

const file = async (): Promise<string | null> => {
  const d = await pluginDir();
  return d === null ? null : `${d}/redo-notes.json`;
};

const read = async (): Promise<Flags> => {
  const f = await file();
  const o = (
    f === null ? null : await readStateJson(f).catch(() => null)
  ) as Flags | null;
  return o !== null && typeof o.notes === 'object' && o.notes !== null
    ? o
    : {v: 1, notes: {}};
};

const queue = makeWriteQueue();
const change = (fn: (n: Record<string, number>) => void): Promise<void> =>
  queue(async () => {
    const o = await read();
    fn(o.notes);
    const f = await file();
    if (f !== null) {
      await writeTextAtomic(f, JSON.stringify(o));
    }
  });

export const readRedoFlags = async (): Promise<ReadonlySet<string>> =>
  new Set(Object.keys((await read()).notes));

export const setRedoFlag = (path: string): Promise<void> =>
  change(n => {
    n[path] = Date.now();
  });

export const clearRedoFlag = async (path: string): Promise<void> => {
  if ((await readRedoFlags()).has(path)) {
    await change(n => {
      delete n[path];
    });
  }
};

// The export journal (v0.3.2): one line per step, with its duration and the
// tablet's free memory, appended to MyStyle/Plugins/SuperIndex/
// SuperIndex-log.txt (v0.5.1: it used to sit in the export folder).
// No adb here: this file, read over USB, is how a slow or frozen export is
// diagnosed afterwards (device 2026-11-13: the tablet froze in a batch and
// nothing told where).
import {overlayModule} from './overlayModule';
import {listDirNative, writeTextAtomic} from './fs';
import {USER_DIR} from './settings';
import {pad2} from '../core/export/naming';

export const JOURNAL_NAME = 'SuperIndex-log.txt';
const MAX_BYTES = 2 * 1024 * 1024;

let path: string | null = null;
let chain: Promise<unknown> = Promise.resolve();

const stamp = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(
    d.getDate(),
  )} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
};

export const memLine = async (): Promise<string> => {
  const m =
    (await overlayModule()
      ?.memInfo?.()
      .catch(() => null)) ?? null;
  if (m?.success !== true) {
    return '';
  }
  return `free ${Math.round(m.availMb ?? 0)}/${Math.round(m.totalMb ?? 0)} MB${
    m.low ? ' LOW' : ''
  } · plugin heap ${Math.round(m.heapMb ?? 0)} + native ${Math.round(
    m.nativeMb ?? 0,
  )} MB`;
};

// Start a journal in this folder (a new job). Too big: start it again.
export const openJournal = async (folder: string): Promise<void> => {
  path = `${folder}/${JOURNAL_NAME}`;
  await overlayModule()
    ?.mkdirs?.(folder)
    .catch(() => undefined);
  const list = await listDirNative(folder);
  const size = list?.find(e => e.name === JOURNAL_NAME)?.size ?? 0;
  if (size > MAX_BYTES) {
    await writeTextAtomic(path, '');
  }
};

// Appends one line (never throws, keeps the order). `mem` adds the memory.
// SuperIndex 1.0: a copy or a backup started by hand (no export opened the
// journal) writes to the usual journal too.
let made = false;
export const journal = (line: string, mem = false): Promise<unknown> => {
  const p = path ?? `${USER_DIR}/${JOURNAL_NAME}`;
  chain = chain.then(async () => {
    if (path === null && !made) {
      made = true;
      await overlayModule()
        ?.mkdirs?.(USER_DIR)
        .catch(() => undefined);
    }
    const m = mem ? await memLine() : '';
    await overlayModule()
      ?.appendFileUtf8?.(p, `${stamp()}  ${line}${m ? `  [${m}]` : ''}\n`)
      .catch(() => undefined);
  });
  return chain;
};

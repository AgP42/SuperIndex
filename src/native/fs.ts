// Native file read/write glue over the plugin's native module + the
// fetch('file://…') fallback for reads. Kept OUT of src/core so the pure
// modules never import react-native.
import {PluginManager} from 'sn-plugin-lib';
import {overlayModule} from './overlayModule';
import {utf8FromBytes} from '../core/util/base64';
import {dirname} from '../core/util/docPath';
import {warn} from '../core/util/log';

// The plugin's PRIVATE directory (settings.json, the transcript store),
// resolved once per session with 3 tries: a transient boot failure must not
// pin the session on a wrong dir, and load + every persist must agree on
// ONE dir. null = memory-only session (never fall back to shared /sdcard:
// data written there was stranded and MTP-visible).
let pluginDirP: Promise<string | null> | null = null;
export const pluginDir = (): Promise<string | null> => {
  if (pluginDirP === null) {
    pluginDirP = (async () => {
      for (let i = 0; i < 3; i++) {
        const d = await (
          PluginManager as {getPluginDirPath: () => Promise<unknown>}
        )
          .getPluginDirPath()
          .catch(() => null);
        if (typeof d === 'string' && d.length > 0) {
          return d;
        }
      }
      warn(
        '[SuperIndex.fs]',
        'getPluginDirPath failed 3× — memory-only session',
      );
      return null;
    })();
  }
  return pluginDirP;
};

const nativeFs = overlayModule;

// UTF-8 read with NOT_FOUND vs read-error distinguished (a file that is
// gone is absent; a transient IO error is not: the caller keeps what it has
// and tries again). Only the native module reports the code.
export const readTextFileUtf8Ex = async (
  path: string,
): Promise<{data: string | null; notFound: boolean}> => {
  const mod = nativeFs();
  if (mod?.readFileUtf8 !== undefined) {
    try {
      const r = await mod.readFileUtf8(path);
      if (r?.success === true && typeof r.data === 'string') {
        return {data: r.data, notFound: false};
      }
      if (r?.code === 'NOT_FOUND') {
        return {data: null, notFound: true};
      }
      return {data: null, notFound: false}; // READ_FAILED: a failure, not an absence
    } catch {
      return {data: null, notFound: false};
    }
  }
  // No native module: the fetch path cannot tell "absent" from "failed";
  // treat null as absent (the common case) so settings never go read-only
  // on a first launch without the module.
  const data = await readTextFileUtf8(path);
  return {data, notFound: data === null};
};

export const readTextFileUtf8 = async (
  path: string,
): Promise<string | null> => {
  const mod = nativeFs();
  if (mod?.readFileUtf8 !== undefined) {
    try {
      const r = await mod.readFileUtf8(path);
      if (r?.success === true && typeof r.data === 'string') {
        return r.data;
      }
      if (r?.code === 'NOT_FOUND') {
        return null;
      }
      // READ_FAILED etc.: fall through to the fetch path.
    } catch {
      // fall through
    }
  }
  try {
    const res = await fetch(`file://${path}`);
    if (!res.ok) {
      return null;
    }
    const buf = await res.arrayBuffer();
    return utf8FromBytes(new Uint8Array(buf));
  } catch {
    return null;
  }
};

const writeTextFileUtf8 = async (
  path: string,
  content: string,
): Promise<{ok: boolean; code: string}> => {
  const mod = nativeFs();
  if (mod?.writeFileUtf8 === undefined) {
    return {ok: false, code: 'NO_NATIVE'};
  }
  try {
    const r = await mod.writeFileUtf8(path, content);
    return {
      ok: r?.success === true,
      code: r?.code ?? (r?.success === true ? 'OK' : 'WRITE_FAILED'),
    };
  } catch (e) {
    return {ok: false, code: `THREW: ${(e as Error).message}`};
  }
};

export type DirListing = Array<{
  name: string;
  isDir: boolean;
  size?: number;
  mtime?: number;
}>;
// null = the listing FAILED (no evidence about the folder); [] = the folder
// exists and is empty; NOT_FOUND → [] too (the folder is gone: every file in
// it is gone — positive evidence, final review P1).
export const listDirNative = async (
  path: string,
): Promise<DirListing | null> => {
  try {
    const r = await nativeFs()?.listDir?.(path);
    if (r?.success && Array.isArray(r.entries)) {
      return r.entries;
    }
    return r?.code === 'NOT_FOUND' ? [] : null;
  } catch {
    return null;
  }
};

export const listStorageVolumesNative = async (): Promise<string[]> => {
  try {
    const r = await nativeFs()?.listStorageVolumes?.();
    return r?.success && Array.isArray(r.roots)
      ? r.roots.filter((x): x is string => typeof x === 'string')
      : [];
  } catch {
    return [];
  }
};

// The native writer REFUSES a missing parent (code PARENT_MISSING) so a typo
// cannot scatter files. Parents are created once per directory, here.
const readyDirs = new Set<string>();
const ensureDir = async (dir: string): Promise<boolean> => {
  if (readyDirs.has(dir)) {
    return true;
  }
  try {
    const r = await nativeFs()?.mkdirs?.(dir);
    if (r?.success === true) {
      readyDirs.add(dir);
      return true;
    }
  } catch {
    // the write itself reports the real failure
  }
  return false;
};

// The ONE text-write entry point: parent directory ensured, then the native
// atomic write (tmp + rename in Kotlin). Review 2026-09-27 T2: the former
// "base64 fallback" called a native method that does not exist.
export const writeTextAtomic = async (
  path: string,
  content: string,
): Promise<boolean> => {
  const dir = dirname(path);
  await ensureDir(dir);
  let r = await writeTextFileUtf8(path, content);
  if (!r.ok && r.code === 'PARENT_MISSING') {
    // The directory was removed under us (a deleted /EXPORT folder):
    // forget the cached "ready", recreate, retry once.
    readyDirs.delete(dir);
    await ensureDir(dir);
    r = await writeTextFileUtf8(path, content);
  }
  if (!r.ok) {
    warn('[SuperIndex.fs]', `write refused (${r.code}): ${path}`);
  }
  return r.ok;
};

// 1.3.5: a state file of the plugin (what was exported, paid, sent). Absent:
// null. Unreadable for a moment: an error, never taken for an empty file
// (an empty one saved over it would make everything be sent and paid
// again). Damaged: a .bad copy is kept, then null.
// A state file's copy in the cache backup (MyStyle/Plugins/SuperIndex/backup).
export const stateBackup = (name: string): string =>
  `/storage/emulated/0/MyStyle/Plugins/SuperIndex/backup/${name}`;

// `fallback` (1.3.12): its copy in the cache backup, taken when the file is
// damaged (and written back), so nothing known is forgotten.
export const readStateJson = async (
  path: string,
  fallback?: string,
): Promise<unknown> => {
  const rd = await readTextFileUtf8Ex(path);
  const name = path.slice(path.lastIndexOf('/') + 1);
  if (rd.data === null) {
    if (rd.notFound) {
      return null;
    }
    throw new Error(`could not read ${name}: try again`);
  }
  const empty = rd.data.trim() === '';
  if (empty && fallback === undefined) {
    return null;
  }
  try {
    if (empty) {
      throw new Error('empty'); // emptied by a failed write: its copy
    }
    return JSON.parse(rd.data) as unknown;
  } catch {
    if (!empty) {
      warn('[SuperIndex.fs]', `${name} damaged: kept as ${name}.bad`);
      await writeTextAtomic(`${path}.bad`, rd.data).catch(() => false);
    }
    if (fallback !== undefined) {
      try {
        const b = await readTextFileUtf8(fallback);
        const o = b ? (JSON.parse(b) as unknown) : null;
        if (o !== null) {
          warn('[SuperIndex.fs]', `${name}: taken from its backup copy`);
          await writeTextAtomic(path, b as string).catch(() => false);
          return o;
        }
      } catch {
        // no usable copy
      }
    }
    return null;
  }
};

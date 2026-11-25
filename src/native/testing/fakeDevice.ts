// Tests only: the plugin's native module and the host's plugin dir, over
// files kept in memory. Enough for the state files, the settings, the keys,
// the cache backup and the SD card clean-up to run their real code.
/* eslint-disable @typescript-eslint/no-explicit-any */

export const PRIV = '/data/plugin';
export const INTERNAL = '/storage/emulated/0';
export const CARD = '/storage/CARD';

type Res = {success: boolean; code?: string; message?: string};
const ok = (extra: object = {}): any => ({success: true, code: 'OK', ...extra});
const fail = (code: string): Res => ({success: false, code, message: code});

export type FakeDevice = {
  files: Map<string, {data: string; mtime: number}>;
  dirs: Set<string>;
  unreadable: Set<string>; // reads of these paths fail (READ_FAILED)
  cardIn: boolean; // false: the SD card is pulled out
  write: (path: string, data: string) => void;
  read: (path: string) => string | undefined;
  native: any;
};

const parentOf = (p: string): string => p.slice(0, p.lastIndexOf('/'));

// A fresh device, wired into a fresh module registry: require the plugin's
// modules AFTER this (jest.resetModules() is called here).
export const setupDevice = (): FakeDevice => {
  jest.resetModules();
  // the plugin's logs (warnings expected in these tests) stay quiet
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  let clock = 1_000_000;
  const files = new Map<string, {data: string; mtime: number}>();
  const dirs = new Set<string>();
  const addDirs = (p: string): void => {
    for (let d = p; d.length > 1; d = parentOf(d)) {
      dirs.add(d);
    }
  };
  const dev: FakeDevice = {
    files,
    dirs,
    unreadable: new Set(),
    cardIn: true,
    write: (path, data) => {
      addDirs(parentOf(path));
      files.set(path, {data, mtime: ++clock});
    },
    read: path => files.get(path)?.data,
    native: {},
  };
  const onCard = (p: string): boolean => p.startsWith(CARD);
  const gone = (p: string): boolean => onCard(p) && !dev.cardIn;
  const isDir = (p: string): boolean => dirs.has(p) && !gone(p);
  const isFile = (p: string): boolean => files.has(p) && !gone(p);
  const children = (dir: string) => {
    const out = new Map<
      string,
      {isDir: boolean; size: number; mtime: number}
    >();
    for (const [p, f] of files) {
      if (parentOf(p) === dir && !gone(p)) {
        out.set(p.slice(dir.length + 1), {
          isDir: false,
          size: f.data.length,
          mtime: f.mtime,
        });
      }
    }
    for (const d of dirs) {
      if (parentOf(d) === dir && !gone(d)) {
        out.set(d.slice(dir.length + 1), {isDir: true, size: 0, mtime: 0});
      }
    }
    return out;
  };
  dev.native = {
    readFileUtf8: async (p: string) =>
      dev.unreadable.has(p)
        ? fail('READ_FAILED')
        : isFile(p)
        ? ok({data: files.get(p)!.data})
        : fail('NOT_FOUND'),
    writeFileUtf8: async (p: string, data: string) => {
      if (gone(p)) {
        return fail('WRITE_FAILED');
      }
      if (!isDir(parentOf(p))) {
        return fail('PARENT_MISSING');
      }
      dev.write(p, data);
      return ok();
    },
    appendFileUtf8: async (p: string, data: string) => {
      dev.write(p, (files.get(p)?.data ?? '') + data);
      return ok();
    },
    mkdirs: async (p: string) => {
      if (gone(p)) {
        return fail('MKDIR_FAILED');
      }
      addDirs(p);
      return ok();
    },
    fileExists: async (p: string) =>
      ok({exists: isFile(p) || isDir(p), isDir: isDir(p)}),
    listDir: async (p: string) => {
      if (!isDir(p)) {
        return fail('NOT_FOUND');
      }
      return ok({
        entries: [...children(p)].map(([name, e]) => ({name, ...e})),
      });
    },
    walkTree: async (root: string, skip: string[]) => {
      const paths: string[] = [];
      const sizes: number[] = [];
      const mtimes: number[] = [];
      const walk = (d: string): void => {
        for (const [name, e] of children(d)) {
          const p = `${d}/${name}`;
          if (name.startsWith('.') || skip.includes(p)) {
            continue;
          }
          if (e.isDir) {
            walk(p);
          } else {
            paths.push(p);
            sizes.push(e.size);
            mtimes.push(e.mtime);
          }
        }
      };
      walk(root);
      return ok({paths: paths.join('\n'), sizes, mtimes, count: paths.length});
    },
    renameFile: async (src: string, dst: string) => {
      const f = files.get(src);
      if (f === undefined || gone(src)) {
        return fail('NOT_FOUND');
      }
      files.delete(src);
      addDirs(parentOf(dst));
      files.set(dst, f);
      return ok();
    },
    copyFile: async (src: string, dst: string) => {
      const f = files.get(src);
      if (f === undefined) {
        return fail('NOT_FOUND');
      }
      dev.write(dst, f.data);
      return ok();
    },
    sameFiles: async (a: string, b: string) =>
      ok({
        same:
          files.has(a) &&
          files.has(b) &&
          files.get(a)!.data === files.get(b)!.data,
      }),
    deleteFile: async (p: string) => {
      files.delete(p);
      return ok();
    },
    deleteEmptyDir: async (p: string) => {
      if (children(p).size > 0) {
        return fail('NOT_EMPTY');
      }
      dirs.delete(p);
      return ok();
    },
    listStorageVolumes: async () =>
      ok({
        roots: dev.cardIn ? [INTERNAL, CARD] : [INTERNAL],
        appDirs: [],
        volumes: [],
      }),
    memInfo: async () => ok({availMb: 1000, totalMb: 4000}),
  };
  addDirs(PRIV);
  addDirs(INTERNAL);
  addDirs(CARD);
  require('react-native').NativeModules.SuperIndexOverlay = dev.native;
  const lib = require('sn-plugin-lib');
  lib.PluginManager.getPluginDirPath = async () => PRIV;
  lib.PluginManager.hasPermission = async () => 1; // granted
  lib.FileUtils.deleteFile = async (p: string) => dev.native.deleteFile(p);
  lib.FileUtils.deleteDir = async () => true;
  return dev;
};

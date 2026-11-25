// Pure: the incremental PNG export of a whole note (v0.3.9). The PNGs of a
// note live in their own folder, one file per page with a stable name
// ("Réunion_p012.png"). Each file remembers the page it shows (PAGEID + rev):
//  - a page unchanged and still at the same place keeps its file untouched;
//  - a page unchanged but moved (a page was inserted or deleted before it)
//    has its file RENAMED — no render, the content and the date stay;
//  - a new or edited page is rendered;
//  - a file whose page is gone is deleted (only files this plugin wrote).
import type {PageKey} from './parts';

export type PngRec = {file: string; key: PageKey; at: number};
export type PngManifest = {
  dir: string; // the note's PNG folder
  scale: number;
  white: boolean;
  pages: PngRec[]; // in page order
};

export type PngPlan = {
  keep: number[]; // pages whose file is already right
  moves: Array<{page: number; from: string; to: string}>;
  render: number[]; // pages to render
  remove: string[]; // old files no page uses any more
};

// Page file names stay stable while the note grows: at least 3 digits, so
// page 100 does not rename pages 1-99.
export const pagePngName = (
  base: string,
  page0: number,
  total: number,
): string =>
  `${base}_p${String(page0 + 1).padStart(
    Math.max(3, String(total).length),
    '0',
  )}.png`;

export const planPngs = (
  old: PngManifest | undefined,
  keys: readonly PageKey[],
  now: {dir: string; scale: number; white: boolean},
  name: (page0: number) => string,
  onDisk: ReadonlySet<string>,
): PngPlan => {
  const plan: PngPlan = {keep: [], moves: [], render: [], remove: []};
  const usable =
    old !== undefined &&
    old.dir === now.dir &&
    old.scale === now.scale &&
    old.white === now.white;
  const byKey = new Map<PageKey, string>();
  if (usable) {
    for (const r of old.pages) {
      if (r.key !== '' && onDisk.has(r.file) && !byKey.has(r.key)) {
        byKey.set(r.key, r.file);
      }
    }
  }
  const used = new Set<string>();
  keys.forEach((k, p) => {
    const target = name(p);
    const from = k !== '' ? byKey.get(k) : undefined;
    if (from === undefined || used.has(from)) {
      plan.render.push(p);
    } else if (from === target) {
      plan.keep.push(p);
      used.add(from);
    } else {
      plan.moves.push({page: p, from, to: target});
      used.add(from);
    }
  });
  if (old !== undefined && old.dir === now.dir) {
    const targets = new Set(keys.map((_, p) => name(p)));
    for (const r of old.pages) {
      if (!used.has(r.file) && !targets.has(r.file) && onDisk.has(r.file)) {
        plan.remove.push(r.file);
      }
    }
  }
  return plan;
};

// 1.4.1: saving the open note rewrites its pages at new places in the file
// (a new "rev") without any change of ink: the page looks changed, and was
// sent (and paid) to Mistral again at every export. The page's previous
// image, same page (PAGEID) at the same place under the same name, is what
// its new render is compared with: identical, the page did not change.
// Only an image as the last full export left it: in the same folder, with
// the same settings, and not written since (`fileTime`, its date on disk: an
// export stopped or failed after writing a NEW image leaves the record
// pointing at it — taken for the old one, a changed page would keep its old
// transcript for good).
export const previousImage = (
  old: PngManifest | undefined,
  keys: readonly PageKey[],
  page0: number,
  name: (page0: number) => string,
  now: {dir: string; scale: number; white: boolean},
  fileTime: number | undefined,
): {file: string; key: PageKey} | null => {
  const k = keys[page0] ?? '';
  const r = old?.pages[page0];
  if (
    k === '' ||
    old === undefined ||
    r === undefined ||
    r.key === '' ||
    r.key === k ||
    old.dir !== now.dir ||
    old.scale !== now.scale ||
    old.white !== now.white ||
    fileTime === undefined ||
    fileTime <= 0 || // its date could not be read
    fileTime > r.at + 2000 // written after the record: not that image
  ) {
    return null;
  }
  const id = (x: string): string => x.slice(0, x.lastIndexOf('@'));
  return id(r.key) === id(k) && r.file === name(page0)
    ? {file: r.file, key: r.key}
    : null;
};

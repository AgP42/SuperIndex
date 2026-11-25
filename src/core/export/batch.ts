// Pure: what "Batch export" knows about each note — exported before, and
// changed since?
//
// The plugin remembers, per note path, the note's signature when it was last
// fully exported (one entry per page in the .note footer: a page rewritten
// by the tablet gets a new address). A different signature = the note
// changed. Without a signature (file unreadable), the file date decides.

import type {PdfManifest} from './parts';
import type {PngManifest} from './pngPlan';

// at = ms epoch; pdf = the parts of the last full PDF export (v0.3.7)
export type ExportRecord = {
  sig: string;
  at: number;
  pdf?: PdfManifest;
  png?: PngManifest;
  // v0.5.1: the text files of the last whole-note export (full paths):
  // _SupernoteOCR.txt, _Mistral.md, _Mistral.txt.
  texts?: string[];
};
export type ExportLog = Record<string, ExportRecord>;

export type NoteStatus = 'new' | 'changed' | 'same';

export const noteStatus = (
  rec: ExportRecord | undefined,
  sig: string,
  mtime: number,
): NoteStatus => {
  if (rec === undefined) {
    return 'new';
  }
  if (sig !== '' && rec.sig !== '') {
    return sig === rec.sig ? 'same' : 'changed';
  }
  return mtime > rec.at ? 'changed' : 'same';
};

export const sanitizeLog = (obj: unknown): ExportLog => {
  const out: ExportLog = {};
  if (obj === null || typeof obj !== 'object') {
    return out;
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const r = v as Record<string, unknown> | null;
    if (
      r !== null &&
      typeof r === 'object' &&
      typeof r.sig === 'string' &&
      typeof r.at === 'number'
    ) {
      const pdf = sanitizeManifest(r.pdf);
      const png = sanitizePngManifest(r.png);
      out[k] = {
        sig: r.sig,
        at: r.at,
        ...(pdf ? {pdf} : {}),
        ...(png ? {png} : {}),
        ...(Array.isArray(r.texts)
          ? {
              texts: (r.texts as unknown[]).filter(
                (t): t is string => typeof t === 'string',
              ),
            }
          : {}),
      };
    }
  }
  return out;
};

const sanitizePngManifest = (x: unknown): PngManifest | undefined => {
  const m = x as Record<string, unknown> | null | undefined;
  if (
    m == null ||
    typeof m !== 'object' ||
    typeof m.dir !== 'string' ||
    typeof m.scale !== 'number' ||
    typeof m.white !== 'boolean' ||
    !Array.isArray(m.pages)
  ) {
    return undefined;
  }
  const pages = (m.pages as unknown[]).filter(
    (p): p is PngManifest['pages'][number] => {
      const r = p as Record<string, unknown> | null;
      return (
        r !== null &&
        typeof r === 'object' &&
        typeof r.file === 'string' &&
        typeof r.key === 'string' &&
        typeof r.at === 'number'
      );
    },
  );
  return {dir: m.dir, scale: m.scale, white: m.white, pages};
};

const sanitizeManifest = (x: unknown): PdfManifest | undefined => {
  const m = x as Record<string, unknown> | null | undefined;
  if (
    m == null ||
    typeof m !== 'object' ||
    typeof m.dir !== 'string' ||
    typeof m.scale !== 'number' ||
    typeof m.maxMb !== 'number' ||
    !Array.isArray(m.parts)
  ) {
    return undefined;
  }
  const parts = (m.parts as unknown[]).filter(
    (p): p is PdfManifest['parts'][number] => {
      const r = p as Record<string, unknown> | null;
      return (
        r !== null &&
        typeof r === 'object' &&
        typeof r.file === 'string' &&
        typeof r.part === 'number' &&
        typeof r.start0 === 'number' &&
        typeof r.at === 'number' &&
        Array.isArray(r.pages) &&
        (r.pages as unknown[]).every(k => typeof k === 'string')
      );
    },
  );
  const img =
    m.img === 'jpeg' || m.img === 'bw' || m.img === 'gray' ? m.img : undefined;
  return img === undefined
    ? {dir: m.dir, scale: m.scale, maxMb: m.maxMb, parts}
    : {dir: m.dir, scale: m.scale, maxMb: m.maxMb, img, parts};
};

// Work units of one note's export (the progress bar): one per TXT page, one
// per rendered page, one for the preparation.
export const exportUnits = (
  s: {png: boolean; mistralMd: boolean},
  pages: number,
  localOnly = false,
): number =>
  pages + // the tablet's reading
  (localOnly ? 0 : (s.png ? pages : 0) + (s.mistralMd ? pages : 0)) +
  1;

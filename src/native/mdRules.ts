// SuperIndex 1.3 "Build the .md": every .md the plugin writes goes through
// here. The builders' full file is kept in the plugin's private folder (so
// a field or a blank page left out can come back), then written as the
// user's rules and template want it. mdRebuild.ts does the same for the
// files already written.
import {fnv} from '../core/util/hash';
import {pluginDir, readTextFileUtf8, writeTextAtomic} from './fs';
import {USER_DIR, type Settings} from './settings';
import {applyRules, type MdKind} from '../core/export/mdBuild';

export const templateFile = (kind: MdKind): string =>
  `${USER_DIR}/template-${kind}.md`;

export const readTemplate = async (kind: MdKind): Promise<string | null> => {
  const t = await readTextFileUtf8(templateFile(kind)).catch(() => null);
  return t !== null && t.trim() !== '' ? t : null;
};

// A file name for a path (the full copies sit flat in one folder).
export const pathHash = fnv;
const fullDir = async (): Promise<string | null> => {
  const d = await pluginDir();
  return d === null ? null : `${d}/mdfull`;
};
export const fullPath = async (md: string): Promise<string | null> => {
  const d = await fullDir();
  return d === null
    ? null
    : `${d}/${pathHash(md)}-${md.slice(md.lastIndexOf('/') + 1)}`;
};
// 1.3.19: a full copy that cannot be written stops the .md too: written
// trimmed without it, what the rules leave out would be lost for good
export const keepFull = async (md: string, text: string): Promise<void> => {
  const p = await fullPath(md);
  if (p === null || !(await writeTextAtomic(p, text))) {
    throw new Error(
      `could not keep the full copy of ${md.slice(
        md.lastIndexOf('/') + 1,
      )} (storage full?)`,
    );
  }
};

// The text to write at `md`, from the builder's full text.
export const buildMd = async (
  s: Settings,
  kind: MdKind,
  md: string,
  full: string,
  keep = true, // false: an example, nothing written
): Promise<string> => {
  if (keep) {
    await keepFull(md, full);
  }
  return applyRules(full, s.mdRules[kind], await readTemplate(kind));
};

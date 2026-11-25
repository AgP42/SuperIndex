// The documents (PDF, EPUB) read by SuperIndex 1.2 – 1.3, READ ONLY (1.4:
// documents are no longer read; the backups still copy the files). What is
// kept: their text for the search (doctext/), the list of their Markdown
// files for the index (docs.json), and where each one's .md is.
import {pluginDir, readStateJson, stateBackup} from './fs';
import type {Settings} from './settings';
import {exportDirOf} from '../core/export/layout';
import {docName} from '../core/docs/docs';

// What 1.2 – 1.3 remembered of each document.
type DocRec = {sig: string; at: number; md: string; hw?: boolean};
type DocState = Record<string, DocRec>;

let cache: DocState | null = null;

export const docTextDir = async (): Promise<string | null> => {
  const d = await pluginDir();
  return d === null ? null : `${d}/doctext`;
};

const readState = async (): Promise<DocState> => {
  if (cache !== null) {
    return cache;
  }
  const d = await pluginDir();
  const o =
    d === null
      ? null
      : await readStateJson(`${d}/docs.json`, stateBackup('docs.json'));
  cache = o !== null && typeof o === 'object' ? (o as DocState) : {};
  return cache;
};

// docs.json replaced on disk (a backup imported): read it again.
export const resetDocMemory = (): void => {
  cache = null;
};

// A document's Markdown in the export.
export const docMdPath = (s: Settings, path: string): string => {
  const name = docName(path);
  return `${exportDirOf(s.folder, path)}/${name}/${name}_Text.md`;
};

// What the index lists: the documents' Markdown files in this export folder.
export const exportedDocs = async (
  folder: string,
): Promise<Array<{path: string; md: string; at: number}>> =>
  Object.entries(await readState().catch(() => ({} as DocState)))
    .filter(
      ([, r]) => r.md !== '' && r.sig !== '' && r.md.startsWith(`${folder}/`),
    )
    .map(([path, r]) => ({path, md: r.md, at: r.at}));

// What the reader shows for a note (SuperIndex 1.0): its Mistral transcript
// from the export folder, or, for a private note or one without a
// transcript, the tablet's own reading kept in the plugin's memory.
import {readTextFileUtf8} from './fs';
import {readLocalText} from './localText';
import {type Settings} from './settings';
import {isExcluded} from '../core/export/exclude';
import {noteName} from '../core/export/naming';
import {exportDirOf} from '../core/export/layout';
import {pagesToMd} from '../core/text/mdBlocks';
import {docKind, docName, fileDocKind} from '../core/docs/docs';
import {docMdPath} from './docs';

export type ReaderDoc = {
  title: string;
  md: string;
  source: 'mistral' | 'tablet' | 'none';
  file: string | null; // the .md shown, when it is a file
};

export const transcriptFile = (s: Settings, notePath: string): string => {
  const name = noteName(notePath);
  return `${exportDirOf(s.folder, notePath)}/${name}/${name}_Mistral.md`;
};

export const loadReaderDoc = async (
  s: Settings,
  notePath: string,
): Promise<ReaderDoc> => {
  const fk = fileDocKind(notePath);
  if (fk !== null) {
    // a recording's transcript (1.1), or any .md / .txt found by name (1.2):
    // the tablet cannot open them, the reader does
    // 1.12.3: a recording's transcript is a .txt on the tablet: its .md
    // copy in the export is shown
    const raw = /_Voxtral\.md$/i.test(notePath)
      ? await (
          require('./audioMd') as typeof import('./audioMd')
        ).readAudioMarkdown(s, notePath)
      : await readTextFileUtf8(notePath).catch(() => null);
    const title = notePath
      .slice(notePath.lastIndexOf('/') + 1)
      .replace(/_Voxtral\.md$/i, '')
      .replace(/\.(md|txt)$/i, '');
    if (!raw) {
      return {
        title,
        md: `# ${title}\n\nThis file cannot be read.\n`,
        source: 'none',
        file: null,
      };
    }
    // a .txt is shown as it is: its lines kept, nothing taken as Markdown
    const md =
      fk === 'txt'
        ? `# ${title}\n\n${raw
            .replace(/^(\s*)([#>*\-+|`~])/gm, '$1\\$2')
            .replace(/^(\s*\d+)([.)])/gm, '$1\\$2')
            .replace(/\n/g, '  \n')}`
        : raw;
    return {title, md, source: 'mistral', file: notePath};
  }
  if (docKind(notePath) !== null) {
    // a document (1.2): its text in the export
    const title = docName(notePath);
    const file = docMdPath(s, notePath);
    const md = isExcluded(notePath, s.excluded)
      ? null
      : await readTextFileUtf8(file).catch(() => null);
    return md
      ? {title, md, source: 'mistral', file}
      : {
          title,
          md: `# ${title}\n\nNot exported yet.\n`,
          source: 'none',
          file: null,
        };
  }
  const title = noteName(notePath);
  if (!isExcluded(notePath, s.excluded)) {
    const file = transcriptFile(s, notePath);
    const md = await readTextFileUtf8(file).catch(() => null);
    if (md) {
      return {title, md, source: 'mistral', file};
    }
  }
  const local = await readLocalText(notePath);
  const pages = Object.values(local.pages).filter(
    p => typeof p.text === 'string',
  );
  if (pages.length === 0) {
    return {
      title,
      md: `# ${title}\n\nNo text yet: export once, the tablet reads the pages then.\n`,
      source: 'none',
      file: null,
    };
  }
  return {title, md: pagesToMd(title, pages), source: 'tablet', file: null};
};

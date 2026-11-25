// Writes EXPORT_INDEX.md at the root of the export folder (v0.3.7), from the
// parts the plugin remembers for every note.
import {writeTextAtomic} from './fs';
import {readExportLog} from './exportLog';
import {readSettings} from './settings';
import {
  buildExportIndex,
  INDEX_NAME,
  recordingsSection,
  documentsSection,
} from '../core/export/exportIndex';
import {exportedDocs} from './docs';
import {isExcluded} from '../core/export/exclude';
import {readAudioState} from './audioStore';
import {audioExportCopy} from './audio';
import {writeReadmeIfChanged} from './folderTools';

export const writeExportIndex = async (
  jobStart: number,
  superseded: readonly string[],
  renamed: ReadonlyArray<{from: string; to: string}> = [],
  transcripts: readonly string[] = [],
): Promise<boolean> => {
  const s = await readSettings();
  const log = await readExportLog();
  const inFolder = (d: string): boolean =>
    d === s.folder || d.startsWith(`${s.folder}/`);
  const notes = Object.entries(log)
    .map(([path, r]) => ({
      path,
      pdf:
        r.pdf !== undefined && r.pdf.parts.length > 0 && inFolder(r.pdf.dir)
          ? r.pdf
          : undefined,
      png:
        r.png !== undefined && r.png.pages.length > 0 && inFolder(r.png.dir)
          ? r.png
          : undefined,
      texts: (r.texts ?? []).filter(inFolder),
    }))
    .filter(
      nt => nt.pdf !== undefined || nt.png !== undefined || nt.texts.length > 0,
    );
  // The README follows the settings: rewritten here when they changed.
  await writeReadmeIfChanged(s).catch(() => false);
  // The recordings' copies in the export (their source is in Note/Audio/).
  const recs = Object.values((await readAudioState()).recs).filter(
    r => r.state === 'done' && r.md !== undefined,
  );
  return writeTextAtomic(
    `${s.folder}/${INDEX_NAME}`,
    buildExportIndex(
      notes,
      s.folder,
      jobStart,
      superseded,
      Date.now(),
      renamed,
      transcripts,
    ) +
      recordingsSection(
        recs.map(r => ({
          start: r.start,
          seconds: r.seconds,
          md: audioExportCopy(s, r.md ?? ''),
        })),
        s.folder,
      ) +
      documentsSection(
        (await exportedDocs(s.folder).catch(() => [])).filter(
          d => !isExcluded(d.path, s.excluded),
        ),
        s.folder,
      ),
  );
};

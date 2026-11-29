// EXPORT_INDEX.md (v0.3.7), from the parts the plugin remembers for every
// note. 1.7: it lives in EXPORT_FULL (with README_COPILOT.md); the change
// package gets its own pair, limited to the folder copied to the PC.
import {readTextFileUtf8, writeTextAtomic} from './fs';
import {overlayModule} from './overlayModule';
import {readExportLog} from './exportLog';
import {readSettings, type Settings} from './settings';
import {
  buildExportIndex,
  INDEX_NAME,
  recordingsSection,
  documentsSection,
} from '../core/export/exportIndex';
import {README_NAME, copilotReadme} from '../core/export/readme';
import {exportPaths} from '../core/export/layout';
import {CHECK_BAT_NAME, checkBat, pendingFiles} from '../core/export/changes';
import {exportedDocs} from './docs';
import {isExcluded} from '../core/export/exclude';
import {readAudioState} from './audioStore';
import {audioExportCopy} from './audioMd';
import {readPending} from './changePackage';

// The index of `base` (inside EXPORT_FULL, '' = all of it), paths written
// from there.
const indexText = async (
  s: Settings,
  base: string,
  jobStart: number,
  superseded: readonly string[],
  renamed: ReadonlyArray<{from: string; to: string}>,
  transcripts: readonly string[],
): Promise<string> => {
  const full = exportPaths(s.folder).full;
  const folder = base === '' ? full : `${full}/${base}`;
  const inFolder = (d: string): boolean =>
    d === folder || d.startsWith(`${folder}/`);
  const log = await readExportLog();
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
  // the recordings' copies in the export (their source is in Note/Audio/)
  const st = await readAudioState();
  const recs = Object.values(st.recs)
    .filter(r => r.state === 'done' && r.md !== undefined)
    .map(r => ({
      start: r.start,
      seconds: r.seconds,
      md: st.copies?.[r.stem] ?? audioExportCopy(s, r.md ?? ''), // before 1.7
    }))
    .filter(r => inFolder(r.md));
  return (
    buildExportIndex(
      notes,
      folder,
      jobStart,
      superseded.filter(inFolder),
      Date.now(),
      renamed.filter(m => inFolder(m.to)),
      transcripts.filter(inFolder),
    ) +
    recordingsSection(recs, folder) +
    documentsSection(
      (await exportedDocs(s.folder).catch(() => [])).filter(
        d => !isExcluded(d.path, s.excluded) && inFolder(d.md),
      ),
      folder,
    )
  );
};

// Written only when its text changed (no date in it).
const writeIfChanged = async (path: string, text: string): Promise<boolean> =>
  (await readTextFileUtf8(path).catch(() => null)) === text ||
  writeTextAtomic(path, text);

let moved = false;
// 1.9: CHECK_PC_COPY.bat in EXPORT_FULL, with the PC settings in it.
export const writeCheckBat = async (s: Settings): Promise<void> => {
  await writeIfChanged(
    `${exportPaths(s.folder).full}/${CHECK_BAT_NAME}`,
    checkBat(s.pcRoot, s.pcFolder),
  ).catch(() => false);
};

export const writeExportIndex = async (
  jobStart: number,
  superseded: readonly string[],
  renamed: ReadonlyArray<{from: string; to: string}> = [],
  transcripts: readonly string[] = [],
): Promise<boolean> => {
  const s = await readSettings();
  const full = exportPaths(s.folder).full;
  // 1.7: the pair moved from the export folder into EXPORT_FULL (once a
  // session is enough)
  if (!moved) {
    moved = true;
    for (const old of [INDEX_NAME, README_NAME]) {
      await overlayModule()
        ?.deleteFile?.(`${s.folder}/${old}`)
        .catch(() => null);
    }
  }
  await writeCheckBat(s);
  // The README follows the settings: rewritten here when they changed.
  await writeIfChanged(`${full}/${README_NAME}`, copilotReadme(s)).catch(
    () => false,
  );
  return writeTextAtomic(
    `${full}/${INDEX_NAME}`,
    await indexText(s, '', jobStart, superseded, renamed, transcripts),
  );
};

// 1.7: the change package's own README and index, for the PC copy of
// Settings' folder (pcRoot): what it holds, what changed since the package
// began. Only while the package holds something.
export const writePcGuides = async (s: Settings): Promise<void> => {
  const p = await readPending(s);
  if (p.runs.length === 0) {
    return;
  }
  const dir = exportPaths(s.folder).changes;
  const full = exportPaths(s.folder).full;
  await writeTextAtomic(
    `${dir}/${README_NAME}`,
    copilotReadme(s, s.pcRoot),
  ).catch(() => false);
  await writeTextAtomic(
    `${dir}/${INDEX_NAME}`,
    await indexText(
      s,
      s.pcRoot,
      p.runs[0].when,
      pendingFiles(p).deleted.map(f => `${full}/${f}`),
      [],
      [],
    ),
  ).catch(() => false);
};

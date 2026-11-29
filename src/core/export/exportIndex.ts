// Pure: EXPORT_INDEX.md (v0.3.7), rewritten at the root of the export folder
// after every export. It tells Copilot which files are current and which
// changed. v0.8.0: one folder per notebook, its page images in "pages/".
import {hm, noteName, ymd} from './naming';
import type {PdfManifest} from './parts';
import type {PngManifest} from './pngPlan';

export const INDEX_NAME = 'EXPORT_INDEX.md';

const when = (ms: number): string => {
  const d = new Date(ms);
  return `${ymd(d)} ${hm(d).slice(0, 2)}:${hm(d).slice(2)}`;
};
const rel = (folder: string, path: string): string =>
  path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path;
const pagesOf = (start0: number, n: number): string =>
  n === 1 ? `${start0 + 1}` : `${start0 + 1}-${start0 + n}`;

export type IndexNote = {
  path: string;
  pdf?: PdfManifest;
  png?: PngManifest;
  texts?: readonly string[]; // full paths of its text files (v0.5.1)
};

const parentOf = (p: string): string => p.slice(0, p.lastIndexOf('/'));
// The notebook's folder (v0.8.0: "<Note>/", its images in "<Note>/pages").
const dirOf = (nt: IndexNote): string =>
  nt.texts !== undefined && nt.texts.length > 0
    ? parentOf(nt.texts[0])
    : parentOf(nt.pdf?.dir ?? nt.png?.dir ?? '/');

export const buildExportIndex = (
  notes: ReadonlyArray<IndexNote>,
  folder: string,
  jobStart: number, // files written at or after it changed in the last export
  superseded: readonly string[], // full paths of the files this export replaced or deleted
  now: number,
  renamed: ReadonlyArray<{from: string; to: string}> = [], // page images renamed (full paths)
  transcripts: readonly string[] = [], // Mistral .md/.txt rewritten by this export (full paths)
): string => {
  const sorted = [...notes].sort(
    (a, b) =>
      rel(folder, dirOf(a)).localeCompare(rel(folder, dirOf(b))) ||
      noteName(a.path).localeCompare(noteName(b.path)),
  );
  const changed = sorted.flatMap(nt =>
    (nt.pdf?.parts ?? [])
      .filter(r => r.at >= jobStart)
      .map(r => ({nt, r, pdf: nt.pdf as PdfManifest})),
  );
  const changedPng = sorted.flatMap(nt =>
    (nt.png?.pages ?? []).flatMap((r, p) =>
      r.at >= jobStart ? [{nt, r, p, png: nt.png as PngManifest}] : [],
    ),
  );
  const out: string[] = [];
  out.push('# Export index — for Copilot', '');
  out.push(
    '## Instructions for Microsoft Copilot',
    '',
    '1. Use this index to identify the relevant notebook.',
    "2. Open the notebook's `_Mistral.md` transcript first.",
    '3. The Mistral Markdown transcript is the reference text source.',
    '4. For important or unclear passages, verify the corresponding PNG in the `pages` folder.',
    '5. Do not create another complete transcript.',
    '',
  );
  out.push(
    `Updated ${when(
      now,
    )} by the SuperIndex plugin at every export. Do not edit.`,
    '',
  );
  out.push('How to use it:', '');
  out.push(
    '- **One folder per notebook**, inside folders that mirror the tablet: `…/Clients/Meeting/` holds `Meeting_Mistral.md`, the page images in `pages/` (`Meeting_p012.png` = page 12), and the transcripts of the meetings recorded while it was written (`Meeting_<date>_<time>_Voxtral.md`). The files listed below are the current ones; any other file of that notebook is older: ignore it.',
  );
  out.push(
    "- `<Notebook>_SupernoteOCR.txt`, when present, is the tablet's own rougher recognition: a second opinion only.",
  );
  out.push(
    '- **A file is never rewritten while its pages stay the same.** So read only what changed since your last pass: the list just below, or the "Changed" dates.',
  );
  out.push(
    '- A file listed under "Replaced" is outdated: forget what you took from it.',
    '',
  );
  out.push(`## Changed in the last export (${when(jobStart)})`, '');
  if (
    changed.length === 0 &&
    changedPng.length === 0 &&
    transcripts.length === 0
  ) {
    out.push('Nothing: every page was unchanged.', '');
  } else {
    for (const t of transcripts) {
      out.push(
        `- \`${rel(folder, t)}\` — transcript rewritten (a page changed)`,
      );
    }
    for (const {nt, r, pdf} of changed) {
      out.push(
        `- \`${rel(folder, `${pdf.dir}/${r.file}`)}\` — ${noteName(
          nt.path,
        )}, pages ${pagesOf(r.start0, r.pages.length)}`,
      );
    }
    for (const {nt, r, p, png} of changedPng) {
      out.push(
        `- \`${rel(folder, `${png.dir}/${r.file}`)}\` — ${noteName(
          nt.path,
        )}, page ${p + 1}`,
      );
    }
    out.push('');
  }
  if (renamed.length > 0) {
    out.push(
      '### Renamed (same image, new page number — pages were added or removed before it)',
      '',
    );
    for (const m of renamed) {
      out.push(`- \`${rel(folder, m.from)}\` → \`${rel(folder, m.to)}\``);
    }
    out.push('');
  }
  if (superseded.length > 0) {
    out.push('### Replaced (now outdated)', '');
    for (const f of superseded) {
      out.push(`- \`${rel(folder, f)}\``);
    }
    out.push('');
  }
  out.push('## All notebooks', '');
  for (const nt of sorted) {
    const d = dirOf(nt);
    // the page images are kept current; a PDF of the pages was last made
    // by SuperIndex 1.3 and is no longer updated (1.4)
    const total =
      nt.png?.pages.length ??
      nt.pdf?.parts.reduce((t, r) => t + r.pages.length, 0) ??
      0;
    const where = d === folder ? '(export folder)' : rel(folder, d);
    out.push(
      `### ${noteName(nt.path)} — ${where}${
        total > 0 ? ` — ${total} page${total === 1 ? '' : 's'}` : ''
      }`,
      '',
    );
    if (nt.texts !== undefined && nt.texts.length > 0) {
      out.push(
        `Text: ${nt.texts
          .map(t => `\`${t.slice(t.lastIndexOf('/') + 1)}\``)
          .join(', ')}`,
        '',
      );
    }
    const src = nt.png?.dir ?? nt.pdf?.dir;
    if (src !== undefined) {
      out.push(`Pages folder: \`${rel(folder, src)}/\``, '');
    }
    if (nt.pdf) {
      out.push(
        'An older PDF of the pages (made up to SuperIndex 1.3, no longer updated: the page images and the transcript are current):',
        '',
        '| File | Pages | Changed |',
        '|---|---|---|',
      );
      for (const r of nt.pdf.parts) {
        out.push(
          `| \`${r.file}\` | ${pagesOf(r.start0, r.pages.length)} | ${when(
            r.at,
          )} |`,
        );
      }
      out.push('');
    }
    if (nt.png && nt.png.pages.length > 0) {
      const last = nt.png.pages.reduce((m, r) => Math.max(m, r.at), 0);
      out.push(
        `${nt.png.pages.length} page image${
          nt.png.pages.length === 1 ? '' : 's'
        } (\`${nt.png.pages[0].file}\` …), last changed ${when(last)}.`,
        '',
      );
    }
  }
  return out.join('\n');
};

// SuperIndex 1.1: the recordings transcribed, newest first.
export const recordingsSection = (
  recs: ReadonlyArray<{
    start: number | null;
    seconds: number | null;
    md: string;
  }>,
  folder: string,
): string => {
  if (recs.length === 0) {
    return '';
  }
  const p2 = (n: number): string => String(n).padStart(2, '0');
  const rows = [...recs]
    .sort((a, b) => (b.start ?? 0) - (a.start ?? 0))
    .map(r => {
      const d = r.start !== null ? new Date(r.start) : null;
      const when = d
        ? `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(
            d.getHours(),
          )}:${p2(d.getMinutes())}`
        : '?';
      const min = r.seconds !== null ? `${Math.round(r.seconds / 60)} min` : '';
      const rel = r.md.startsWith(`${folder}/`)
        ? r.md.slice(folder.length + 1)
        : r.md;
      return `| ${when} | ${min} | \`${rel}\` |`;
    });
  return [
    '',
    '## Recordings',
    '',
    'Meetings and voice notes recorded on a microphone, transcribed by Mistral Voxtral: one `_Voxtral.md` per recording, with the time of each passage and the speakers told apart (Speaker 1, 2…).',
    '',
    '| Recorded | Length | Transcript |',
    '|---|---|---|',
    ...rows,
    '',
  ].join('\n');
};

// SuperIndex 1.2: the documents exported (PDF read by Mistral OCR, EPUB text).
export const documentsSection = (
  docs: ReadonlyArray<{path: string; md: string; at: number}>,
  folder: string,
): string => {
  if (docs.length === 0) {
    return '';
  }
  const rows = [...docs]
    .sort((a, b) => a.md.localeCompare(b.md))
    .map(d => {
      const rel = d.md.startsWith(`${folder}/`)
        ? d.md.slice(folder.length + 1)
        : d.md;
      const kind = /\.epub$/i.test(d.path) ? 'book (EPUB)' : 'PDF';
      return `| ${kind} | \`${d.path.replace(
        /^\/storage\/emulated\/0\//,
        '',
      )}\` | \`${rel}\` |`;
    });
  return [
    '',
    '## Documents',
    '',
    'PDF and EPUB documents kept on the tablet: their text in one `_Text.md` each, one `## Page N` section per PDF page (read by Mistral OCR) or one `## Chapter N` per book chapter.',
    '',
    '| Type | On the tablet | Text |',
    '|---|---|---|',
    ...rows,
    '',
  ].join('\n');
};

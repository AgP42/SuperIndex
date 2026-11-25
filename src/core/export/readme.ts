// Pure: README_COPILOT.md for the export folder, in English for Microsoft 365
// Copilot. Built from the current settings, so it describes the files really
// produced. v0.5.1: rewritten after every export when its text changed (it
// carries no date, so it changes only with the settings).
import {INDEX_NAME} from './exportIndex';
import type {Settings} from '../../native/settings';

export const README_NAME = 'README_COPILOT.md';

type ReadmeSettings = Pick<Settings, 'png' | 'mistralMd'>;

export const copilotReadme = (s: ReadmeSettings): string => {
  const mistral = s.mistralMd;
  const main = '_Mistral.md';
  const files = [
    mistral &&
      "- **`<Notebook>_Mistral.md`** — **start here.** A transcript of the whole notebook, made on the tablet by Mistral from each page's image, the tablet's own recognition and my glossary. Its header gives the notebook's path on the tablet and the date it last changed. One `## Page N` section per page, light Markdown.",
    s.png &&
      '- **`pages/<Notebook>_p012.png`** — one image per page (page 12 here). Open it to check a passage, a name, a figure or a drawing.',
  ].filter(Boolean);
  return `# Supernote exports — README for Copilot

This folder holds exports of my **handwritten notebooks** from a Supernote
e-ink tablet: my private working notes from meetings, calls and thinking. They
often hold decisions and to-dos that exist nowhere else. They mix French,
English and German.

## Where things are

- **\`EXPORT_FULL/Notes/\`** mirrors the tablet's notebooks, **\`EXPORT_FULL/Documents/\`**
  its PDF and EPUB documents (\`<Document>_Text.md\`: their text, one section per
  page or chapter), and **\`EXPORT_FULL/Notes/Audio/\`** the transcripts of my
  recorded meetings (\`<date>_<time>_Voxtral.md\`, the speakers told apart).
- **One folder per notebook**, inside folders that mirror the tablet
  (\`EXPORT_FULL/Notes/Pro/Clients/Réunion/\`). It holds the notebook's ${
    mistral ? '**transcript** (`Réunion_Mistral.md`) and its ' : ''
  }**page images** in the sub-folder \`pages/\`.
  The file names never change: each export replaces the previous version.
- **\`${INDEX_NAME}\`** (in this folder, rewritten at every export) lists every
  notebook with its current files, and **what changed in the last export**.
  Start there to see what is new.

For each notebook:

${files.join('\n')}

A file is **never rewritten while its pages stay the same**: when nothing
changed in a notebook, its files keep their date.

## How to read the notes
${
  mistral
    ? `
1. Read \`<Notebook>${main}\`. Do not transcribe the pages yourself: it is
   already done, and redone automatically when a page changes.
2. It is a machine transcript of handwriting: rare words, names and figures
   can be wrong. ${
     s.png ? 'Open the page image' : 'Check another source'
   } whenever a detail matters
   (a name, an amount, a date, a to-do, a drawing).
`
    : `
- Only the page images are here: read the pages yourself.
`
}
Cite the notebook and the page you used.

## How to use these notes

- Combine them with my emails, Teams chats, meeting transcripts and calendar.
- When a note and a more recent email or transcript disagree, prefer the most
  recent source and mention the difference.
- Do not edit, rename or move the exported files: the tablet manages them.
`;
};

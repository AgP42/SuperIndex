// Pure: the documents read by SuperIndex 1.2 – 1.3 (1.4: no longer read).
// Their names, and the layout of their Markdown (kept for the reader, the
// search and the tests of the .md model).

export type DocKind = 'pdf' | 'epub';

export const docKind = (name: string): DocKind | null =>
  /\.pdf$/i.test(name) ? 'pdf' : /\.epub$/i.test(name) ? 'epub' : null;

export const docName = (path: string): string =>
  path.slice(path.lastIndexOf('/') + 1).replace(/\.(pdf|epub)$/i, '');

// The text files the reader opens (the tablet cannot): .md and .txt.
export type FileDocKind = 'md' | 'txt';
export const fileDocKind = (name: string): FileDocKind | null =>
  /\.md$/i.test(name) ? 'md' : /\.txt$/i.test(name) ? 'txt' : null;

export type OcrPage = {p: number; md: string}; // 0-based page
export type Chapter = {title: string; text: string};

const q = (v: string): string => `"${v.replace(/"/g, "'")}"`;

// "# Title" inside a page would break the "## Page N" structure: one level down.
const demote = (md: string): string => md.replace(/^(#{1,5}) /gm, '#$1 ');

export const docMd = (o: {
  name: string;
  path: string; // on the tablet, "Document/…"
  kind: DocKind;
  modified: string;
  exportedAt: string;
  engine: string;
  author?: string;
  pages?: readonly OcrPage[];
  chapters?: readonly Chapter[];
}): string => {
  const out = [
    '---',
    `title: ${q(o.name)}`,
    'source: Document',
    `document: ${q(o.path)}`,
    `type: ${o.kind}`,
    ...(o.author ? [`author: ${q(o.author)}`] : []),
    ...(o.pages ? [`page_count: ${o.pages.length}`] : []),
    ...(o.chapters ? [`chapter_count: ${o.chapters.length}`] : []),
    `transcription_engine: ${o.engine}`,
    `document_modified: ${o.modified}`,
    `exported_at: ${o.exportedAt}`,
    '---',
    '',
    `# ${o.name}`,
    '',
  ];
  for (const pg of [...(o.pages ?? [])].sort((a, b) => a.p - b.p)) {
    out.push(
      `## Page ${pg.p + 1}`,
      '',
      pg.md === '' ? '(blank page)' : demote(pg.md),
      '',
    );
  }
  (o.chapters ?? []).forEach((c, i) => {
    out.push(
      `## Chapter ${i + 1}`,
      '',
      ...(c.title ? [`**${c.title}**`, ''] : []),
      c.text,
      '',
    );
  });
  return out.join('\n');
};

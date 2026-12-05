// Pure: a transcript's Markdown as blocks for the plugin's reader (SuperIndex
// 1.0: the tablet cannot open .md files). Only what the transcripts use:
// front matter, headings, paragraphs, lists, quotes, tables, rules. HTML
// comments (the page image links) are dropped.
import {
  ANCHOR_RE,
  BLOCK_ID_RE,
  IMAGE_LINE_RE,
  MARKS_RE,
} from '../notefile/pageInfo';

export type Inline = {s: string; bold: boolean};
export type Block =
  | {t: 'h'; level: number; text: string; page: number | null}
  | {t: 'p'; text: string}
  | {t: 'li'; text: string; marker: string; indent: number}
  | {t: 'quote'; text: string}
  | {t: 'table'; rows: string[][]}
  | {t: 'pre'; text: string} // 1.2: a ``` block, shown as it is
  | {t: 'rule'};

export type MdDoc = {meta: Record<string, string>; blocks: Block[]};

const PAGE_RE = /^page\s+(\d+)\b/i;

export const parseMd = (md: string): MdDoc => {
  const meta: Record<string, string> = {};
  // NFC: the search's highlights and the text agree on accents (1.3.6)
  let text = md.normalize('NFC').replace(/\r\n?/g, '\n');
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  // a front matter only if it reads as one ("---" may be a rule above text)
  if (
    fm !== null &&
    fm[1]
      .split('\n')
      .every(l => l.trim() === '' || /^([A-Za-z_][\w-]*:|\s|- )/.test(l))
  ) {
    for (const line of fm[1].split('\n')) {
      const m = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
      if (m !== null) {
        meta[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
      }
    }
    text = text.slice(fm[0].length);
  }
  text = text
    .replace(/<!--[\s\S]*?-->/g, '')
    // 1.10: a page's image (Obsidian's embed, or the Markdown form)
    .replace(
      /^(!\[\[[^\]\n]+\]\]|!\[[^\]\n]*\]\(<[^>\n]+>\)|<img src="[^"\n]+"[^>\n]*>)( \^p\d+)?\s*$/gm,
      '',
    )
    // 1.12: a page's block id or anchor, and the links shown by their label
    .replace(/^(\^p\d+|<a id="p\d+"><\/a>)\s*$/gm, '')
    .replace(/\[\[[^\]|\n]*\|([^\]\n]+)\]\]/g, '$1')
    .replace(/(^|[^!])\[([^\]\n]+)\]\((<[^>\n]+>|[^)\s]+)\)/g, '$1$2');
  const blocks: Block[] = [];
  let para: string[] = [];
  let table: string[][] = [];
  // 1.2: a line ending with two spaces or a backslash keeps its line break
  let breakNext = false;
  let pre: string[] | null = null;
  const addLine = (l: string): void => {
    if (para.length > 0) {
      para[para.length - 1] += breakNext ? '\n' : ' ';
      para[para.length - 1] += l;
    } else {
      para.push(l);
    }
  };
  const flush = (): void => {
    if (para.length > 0) {
      blocks.push({t: 'p', text: para.join(' ')});
      para = [];
    }
    if (table.length > 0) {
      blocks.push({t: 'table', rows: table});
      table = [];
    }
  };
  for (const raw of text.split('\n')) {
    if (pre !== null) {
      if (/^\s*(```|~~~)/.test(raw)) {
        blocks.push({t: 'pre', text: pre.join('\n')});
        pre = null;
      } else {
        pre.push(raw);
      }
      continue;
    }
    if (/^\s*(```|~~~)/.test(raw)) {
      flush();
      pre = [];
      continue;
    }
    const hard = /( {2,}|\\)$/.test(raw);
    const line = raw.trimEnd().replace(/\\$/, '');
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    const li = /^(\s*)([-*+•]|\d+[.)])\s+(.*)$/.exec(line);
    if (line.trim() === '') {
      flush();
    } else if (h !== null) {
      flush();
      const pm = PAGE_RE.exec(h[2]);
      blocks.push({
        t: 'h',
        level: h[1].length,
        text: h[2].replace(/\s+#+\s*$/, ''),
        // a page is a "## Page N" (the model's own "# Page 3 …" is text)
        page: pm !== null && h[1].length === 2 ? Number(pm[1]) : null,
      });
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      blocks.push({t: 'rule'});
    } else if (/^\s*\|.*\|\s*$/.test(line)) {
      if (para.length > 0) {
        blocks.push({t: 'p', text: para.join(' ')});
        para = [];
      }
      const cells = line
        .trim()
        .slice(1, -1)
        .split('|')
        .map(c => c.trim());
      if (!cells.every(c => /^:?-{2,}:?$/.test(c))) {
        table.push(cells);
      }
    } else if (li !== null) {
      flush();
      blocks.push({
        t: 'li',
        text: li[3],
        marker: /\d/.test(li[2]) ? li[2] : '•',
        indent: Math.min(3, Math.floor(li[1].length / 2)),
      });
    } else if (/^\s*>/.test(line)) {
      flush();
      const q = line.replace(/^\s*>\s?/, '');
      const last = blocks[blocks.length - 1];
      if (last !== undefined && last.t === 'quote') {
        last.text = `${last.text} ${q}`.trim();
      } else {
        blocks.push({t: 'quote', text: q});
      }
    } else {
      if (table.length > 0) {
        blocks.push({t: 'table', rows: table});
        table = [];
      }
      addLine(line.trim());
    }
    breakNext = hard;
  }
  flush();
  if (pre !== null) {
    blocks.push({t: 'pre', text: pre.join('\n')});
  }
  return {meta, blocks};
};

// "**bold** and _it_ `code`" → runs; only bold is kept as a style (e-ink).
export const inlineRuns = (text: string): Inline[] => {
  const out: Inline[] = [];
  const re = /\*\*([^*]+)\*\*|__([^_]+)__/g;
  let last = 0;
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    if (m.index > last) {
      out.push({s: plain(text.slice(last, m.index)), bold: false});
    }
    out.push({s: plain(m[1] ?? m[2] ?? ''), bold: true});
    last = m.index + m[0].length;
  }
  if (last < text.length) {
    out.push({s: plain(text.slice(last)), bold: false});
  }
  return out.filter(r => r.s !== '');
};

const plain = (s: string): string =>
  s
    .replace(
      /\\([\\`*_#>|\-+.!\[\]()~])/g,
      (_, c: string) => `\u0000${c.charCodeAt(0)}\u0000`,
    )
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(^|\W)[*_]([^*_\s][^*_]*)[*_](?=\W|$)/g, '$1$2')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '[$1]')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\u0000(\d+)\u0000/g, (_, n: string) =>
      String.fromCharCode(Number(n)),
    );

// 1.2: the headings, for the reader's table of contents (block index, level, text).
export const headings = (
  doc: MdDoc,
): Array<{i: number; level: number; text: string}> =>
  doc.blocks.flatMap((b, i) =>
    b.t === 'h' ? [{i, level: b.level, text: b.text}] : [],
  );

// The same document built from the tablet's own text, page by page (a
// private note, or one exported without a Mistral transcript).
export const pagesToMd = (
  title: string,
  pages: ReadonlyArray<{p: number; text: string}>,
): string =>
  [
    `# ${title}`,
    '',
    "> The tablet's own reading of the handwriting (not sent to Mistral).",
    ...[...pages]
      .sort((a, b) => a.p - b.p)
      .flatMap(pg => [
        '',
        `## Page ${pg.p + 1}`,
        '',
        pg.text.trim() || '(blank page)',
      ]),
    '',
  ].join('\n');

// 1.3: the reader's Copy and Insert. Blocks as plain text (no Markdown
// marks), for the clipboard or a text box in a note.
export const blocksToPlain = (blocks: readonly Block[]): string =>
  blocks
    .map(b => {
      const plain = (s: string): string =>
        inlineRuns(s)
          .map(r => r.s)
          .join('');
      switch (b.t) {
        case 'h':
          return plain(b.text);
        case 'p':
          return plain(b.text);
        case 'li':
          return `${'  '.repeat(b.indent)}${
            /^\d/.test(b.marker) ? b.marker : '•'
          } ${plain(b.text)}`;
        case 'quote':
          return plain(b.text);
        case 'table':
          return b.rows.map(r => r.map(plain).join(' | ')).join('\n');
        case 'pre':
          return b.text;
        case 'rule':
          return '———';
      }
    })
    .join('\n\n')
    .trim();

// The section a block belongs to: from the nearest "## " heading at or above
// it (a page, a chapter, a time; the text's own headings are deeper) to the
// next one. Before the first one: the whole document.
export const sectionOf = (
  doc: MdDoc,
  at: number,
): {title: string; blocks: Block[]} => {
  let h = -1;
  for (let i = Math.min(at, doc.blocks.length - 1); i >= 0; i--) {
    const b = doc.blocks[i];
    if (b.t === 'h' && b.level === 2) {
      h = i;
      break;
    }
  }
  if (h < 0) {
    const first = doc.blocks[0];
    return {title: first?.t === 'h' ? first.text : '', blocks: doc.blocks};
  }
  const head = doc.blocks[h] as Extract<Block, {t: 'h'}>;
  let end = doc.blocks.length;
  for (let i = h + 1; i < doc.blocks.length; i++) {
    const b = doc.blocks[i];
    if (b.t === 'h' && b.level <= head.level) {
      end = i;
      break;
    }
  }
  return {title: head.text, blocks: doc.blocks.slice(h, end)};
};

// ---- 1.7: correcting a transcript, one "## " section at a time -------------

// The "## " section the block `at` is in: its heading text and which one of
// that name it is (0 = the first), or null above the first one.
export const sectionAt = (
  doc: MdDoc,
  at: number,
): {title: string; nth: number} | null => {
  for (let i = Math.min(at, doc.blocks.length - 1); i >= 0; i--) {
    const b = doc.blocks[i];
    if (b.t === 'h' && b.level === 2) {
      const nth = doc.blocks
        .slice(0, i)
        .filter(x => x.t === 'h' && x.level === 2 && x.text === b.text).length;
      return {title: b.text, nth};
    }
  }
  return null;
};

// The lines of the raw .md: [start, end) of a section's body (after its
// "## title" line, up to the next "# " or "## " heading), outside code.
const sectionLines = (
  lines: readonly string[],
  title: string,
  nth: number,
): {start: number; end: number} | null => {
  let fence = false;
  let seen = 0;
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*```/.test(l)) {
      fence = !fence;
      continue;
    }
    if (fence) {
      continue;
    }
    if (start >= 0 && /^#{1,2}\s/.test(l)) {
      return {start, end: i};
    }
    if (start < 0 && l.trim() === `## ${title}`) {
      if (seen === nth) {
        start = i + 1;
      }
      seen++;
    }
  }
  return start >= 0 ? {start, end: lines.length} : null;
};

// Hidden lines (<!-- … -->) stay where they are: only the text is edited.
// 1.10: and the page's image (Obsidian) and its marks line (stars,
// keywords: written by the export from the .note, never by hand)
const hidden = (l: string): boolean =>
  /^<!--.*-->\s*$/.test(l.trim()) ||
  IMAGE_LINE_RE.test(l.trim()) ||
  BLOCK_ID_RE.test(l.trim()) ||
  ANCHOR_RE.test(l.trim()) ||
  MARKS_RE.test(l.trim());

// A section's body as the user edits it (no heading, no hidden lines).
export const sectionBody = (
  md: string,
  title: string,
  nth: number,
): string | null => {
  const lines = md.split('\n');
  const r = sectionLines(lines, title, nth);
  return r === null
    ? null
    : lines
        .slice(r.start, r.end)
        .filter(l => !hidden(l))
        .join('\n')
        .trim();
};

// The .md with that section's body replaced (its hidden lines kept first).
export const replaceSection = (
  md: string,
  title: string,
  nth: number,
  body: string,
): string | null => {
  const lines = md.split('\n');
  const r = sectionLines(lines, title, nth);
  if (r === null) {
    return null;
  }
  // 1.12.3: a blank line after the anchor and after the image (an HTML
  // block ends at a blank line: the marks after it stay Markdown)
  const keep = lines
    .slice(r.start, r.end)
    .filter(hidden)
    .flatMap((l, i, a) =>
      i < a.length - 1 &&
      (ANCHOR_RE.test(l.trim()) || IMAGE_LINE_RE.test(l.trim()))
        ? [l, '']
        : [l],
    );
  const next = r.end < lines.length ? [''] : [];
  return [
    ...lines.slice(0, r.start),
    '',
    ...(keep.length > 0 ? [...keep, ''] : []),
    body.trim(),
    ...next,
    ...lines.slice(r.end),
  ].join('\n');
};

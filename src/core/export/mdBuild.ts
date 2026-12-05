// Pure: SuperIndex 1.3 "Build the .md", the same for the three kinds of
// files (notes, documents, recordings). Each builder writes the full file;
// it is read back as a model (front matter, title, introduction, sections)
// and rendered by the user's rules: header fields, introduction, blank
// pages, page-image links, and an optional template. The section headings
// (## Page N, ## Chapter N, ## mm:ss) never change: the reader and the
// search use them.
import {MARKS_RE, imageLines} from '../mistral/transcribe';
import {ANCHOR_RE, BLOCK_ID_RE, IMAGE_LINE_RE} from '../notefile/pageInfo';

export type MdKind = 'notes' | 'docs' | 'audio';

// The header fields that can be left out ("title" always stays).
export const MD_FIELDS: Record<MdKind, readonly string[]> = {
  notes: [
    'source',
    'note',
    'transcription_engine',
    'transcription_status',
    'page_count',
    'note_modified',
    'exported_at',
    'images_folder',
    'starred_pages',
    'keywords',
  ],
  docs: [
    'source',
    'document',
    'type',
    'author',
    'page_count',
    'chapter_count',
    'transcription_engine',
    'document_modified',
    'exported_at',
  ],
  audio: [
    'source',
    'recording',
    'recorded',
    'note',
    'duration',
    'parts',
    'transcription_engine',
    'language',
    'speakers',
    'audio',
    'exported_at',
  ],
};

export type MdRules = {
  off: string[]; // header fields left out
  intro: boolean; // the "> …" lines under the title
  blank: boolean; // keep the blank pages
  images: boolean; // keep the page-image links (notes)
  // the source's own line breaks inside a paragraph (a handwritten line, an
  // OCR line, a Voxtral segment): as written, kept, a paragraph each, joined
  lines: LineRule;
};
export type LineRule = 'asis' | 'keep' | 'split' | 'join';
export const LINE_RULES: readonly LineRule[] = [
  'asis',
  'keep',
  'split',
  'join',
];

export const DEFAULT_RULES: MdRules = {
  off: [],
  intro: true,
  blank: true,
  images: true,
  lines: 'asis',
};

export const DEFAULT_TEMPLATE =
  '{{front}}\n\n# {{title}}\n\n{{intro}}\n\n{{body}}\n';

export type MdSection = {head: string; lines: string[]};
export type MdModel = {
  front: Array<[string, string]>; // key, value as written (YAML)
  title: string;
  intro: string[];
  pre: string[]; // text before the first section (a recording without sections)
  sections: MdSection[];
};

const trimBlank = (lines: string[]): string[] => {
  let a = 0;
  let b = lines.length;
  while (a < b && lines[a].trim() === '') {
    a++;
  }
  while (b > a && lines[b - 1].trim() === '') {
    b--;
  }
  return lines.slice(a, b);
};

// a page ("## Page 7", 1.12: "## Page 7 - To Do"), a chapter, a time
// ("## 03:12", "## 1:02:03 · Speaker 2")
const SECTION_RE =
  /^## (Page \d+(\s*$| - )|Chapter \d+\s*$|(\d+:)?\d{2}:\d{2}(\s|$))/;

export const parseMdModel = (text: string): MdModel => {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const m: MdModel = {front: [], title: '', intro: [], pre: [], sections: []};
  let i = 0;
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) {
      for (const l of lines.slice(1, end)) {
        const kv = /^([A-Za-z_][\w-]*):\s?(.*)$/.exec(l);
        if (kv !== null) {
          m.front.push([kv[1], kv[2]]);
        }
      }
      i = end + 1;
    }
  }
  while (i < lines.length && lines[i].trim() === '') {
    i++;
  }
  if (i < lines.length && /^# /.test(lines[i])) {
    m.title = lines[i].slice(2).trim();
    i++;
  }
  while (i < lines.length && lines[i].trim() === '') {
    i++;
  }
  while (i < lines.length && lines[i].startsWith('>')) {
    m.intro.push(lines[i]);
    i++;
  }
  let cur: MdSection | null = null;
  let fence = false;
  const pre: string[] = [];
  for (; i < lines.length; i++) {
    const l = lines[i];
    // a page, a chapter or a time always starts a section, even after a
    // code fence a page left open
    const known = SECTION_RE.test(l);
    if (known) {
      fence = false;
    } else if (/^\s*```/.test(l)) {
      fence = !fence;
    }
    if (known || (!fence && /^## /.test(l))) {
      if (cur !== null) {
        cur.lines = trimBlank(cur.lines);
        m.sections.push(cur);
      }
      cur = {head: l.slice(3).trim(), lines: []};
      continue;
    }
    (cur !== null ? cur.lines : pre).push(l);
  }
  if (cur !== null) {
    cur.lines = trimBlank(cur.lines);
    m.sections.push(cur);
  }
  m.pre = trimBlank(pre);
  return m;
};

// A page's image: "<!-- source-image: pages/X.png -->" up to 1.9; since
// 1.10 "<!-- source-image: -->" then the Obsidian embed "![[pages/X.png|400]]".
const IMAGE_RE = /^<!-- source-image:.*-->$/;
const OLD_IMAGE_RE = /^<!-- source-image: (.+?) -->$/;
// 1.12: the page's block id after it (" ^p7", what a link points at);
// 1.12.3: or the standard form "<img src=…>" (IMAGE_LINE_RE)
const EMBED_RE = IMAGE_LINE_RE;
// The image lines at the top of a section, in the 1.10 form (an older file
// is brought to it), and how many lines they take. lead (1.12.3): the
// page's anchor above them (standard Markdown), always kept.
const sectionImage = (
  all: readonly string[],
): {lead: string[]; image: string[]; rest: string[]} => {
  let lead: string[] = [];
  let lines = all;
  if (ANCHOR_RE.test(all[0] ?? '')) {
    let i = 1;
    while (i < all.length && all[i].trim() === '') {
      i++;
    }
    lead = [all[0], ...(i > 1 ? [''] : [])];
    lines = all.slice(i);
  }
  const old = OLD_IMAGE_RE.exec(lines[0] ?? '');
  if (old !== null) {
    return {
      lead,
      image: imageLines(old[1]),
      rest: lines.slice(1),
    };
  }
  if (IMAGE_RE.test(lines[0] ?? '')) {
    const n = EMBED_RE.test(lines[1] ?? '') ? 2 : 1;
    return {lead, image: lines.slice(0, n), rest: lines.slice(n)};
  }
  return {lead, image: [], rest: [...lines]};
};
const isBlank = (s: MdSection): boolean => {
  // the marks line (date, star, keywords) does not make a page written on
  const text = s.lines.filter(
    l =>
      l.trim() !== '' &&
      !IMAGE_RE.test(l) &&
      !EMBED_RE.test(l) &&
      !MARKS_RE.test(l) &&
      !BLOCK_ID_RE.test(l.trim()) &&
      !ANCHOR_RE.test(l.trim()),
  );
  return text.length === 1 && text[0].trim() === '(blank page)';
};

// A block id on its own line, after the marks lines at the top (Obsidian).
const withId = (rest: string[], id: string | undefined): string[] => {
  if (id === undefined) {
    return rest;
  }
  let k = 0;
  while (k < rest.length && (MARKS_RE.test(rest[k]) || rest[k].trim() === '')) {
    k++;
  }
  const head = trimBlank(rest.slice(0, k));
  return [...head, ...(head.length > 0 ? [''] : []), id, '', ...rest.slice(k)];
};

const unquote = (v: string): string => {
  const t = v.trim();
  if (/^".*"$/.test(t)) {
    try {
      return JSON.parse(t) as string;
    } catch {
      return t.slice(1, -1);
    }
  }
  return t;
};

// A line that starts a block of its own (never joined to the one above).
const BLOCK_RE =
  /^\s*([-*+]\s|\d+[.)]\s|#|>|\||```|~~~|\$\$|<|---\s*$|\*\*\*\s*$)|\s\|\s/;

// The soft line breaks of the text (a line followed by a plain one) as the
// rule wants them. Lists, tables, headings, quotes and code stay as they are;
// a list item's own wrapped lines follow the rule (but never split).
export const applyLines = (
  lines: readonly string[],
  rule: LineRule,
): string[] => {
  if (rule === 'asis') {
    return [...lines];
  }
  const out: string[] = [];
  let fence = false;
  let inItem = false;
  for (const l of lines) {
    const prev = out.length > 0 ? out[out.length - 1] : null;
    // code (``` or ~~~) and display math ($$) are left as they are
    if (/^\s*(```|~~~|\$\$)/.test(l)) {
      fence = !fence;
      out.push(l);
      continue;
    }
    if (fence) {
      out.push(l);
      continue;
    }
    const plain = l.trim() !== '' && !BLOCK_RE.test(l);
    const soft =
      plain &&
      prev !== null &&
      prev.trim() !== '' &&
      !/^\s*(#|\||```|~~~|\$\$|<|---\s*$)|\s\|\s/.test(prev);
    if (l.trim() === '') {
      inItem = false;
    } else if (/^\s*([-*+]\s|\d+[.)]\s)/.test(l)) {
      inItem = true;
    }
    if (!soft) {
      out.push(l);
      continue;
    }
    const r = rule === 'split' && inItem ? 'keep' : rule;
    if (r === 'join') {
      out[out.length - 1] = `${prev!.replace(/\s+$/, '')} ${l.trim()}`;
    } else if (r === 'keep') {
      out[out.length - 1] = `${prev!.replace(/\s+$/, '')}  `;
      out.push(l);
    } else {
      out.push('', l);
    }
  }
  return out;
};

export const renderMd = (
  m: MdModel,
  rules: MdRules,
  template: string | null = null,
): string => {
  const front = m.front.filter(
    ([k]) => k === 'title' || !rules.off.includes(k),
  );
  const frontLines =
    m.front.length > 0
      ? ['---', ...front.map(([k, v]) => `${k}: ${v}`), '---']
      : [];
  // the introduction speaks of the images: without them, its line goes too
  const intro = rules.intro
    ? m.intro.filter(l => rules.images || !/\bPNG\b|`pages`/.test(l))
    : [];
  const body: string[] = [];
  if (m.pre.length > 0) {
    body.push(...applyLines(m.pre, rules.lines));
  }
  for (const s of m.sections) {
    if (!rules.blank && isBlank(s)) {
      continue;
    }
    const {lead, image, rest} = sectionImage(s.lines);
    // 1.12: without the image, its block id stays (a link points at it)
    const id = / (\^p\d+)$/.exec(image[image.length - 1] ?? '');
    const lines = rules.images
      ? [...lead, ...image, ...rest]
      : image.length > 0
      ? [...lead, ...withId(trimBlank(rest), id?.[1])]
      : [...lead, ...rest];
    if (body.length > 0) {
      body.push('');
    }
    body.push(`## ${s.head}`, '', ...applyLines(lines, rules.lines));
  }
  if (template === null || template.trim() === '') {
    // the builders' own layout, line for line: an unchanged file stays the same
    return (
      [
        ...frontLines,
        ...(frontLines.length > 0 ? [''] : []),
        `# ${m.title}`,
        ...(intro.length > 0 ? ['', ...intro] : []),
        ...(body.length > 0 ? ['', ...body] : []),
      ].join('\n') + '\n'
    );
  }
  const vars: Record<string, string> = {
    front: frontLines.join('\n'),
    title: m.title,
    intro: intro.join('\n'),
    body: body.join('\n'),
  };
  for (const [k, v] of front) {
    vars[k] = unquote(v);
  }
  // 1.3.19: the template's own blank lines are tidied, never the body's
  // (code blocks, tables and the line rules keep theirs)
  const BODY = '\u0000BODY\u0000';
  // 1.8.3: a line whose fields are all empty goes (no "Notes: " left alone)
  const used = (l: string): string[] =>
    [...l.matchAll(/\{\{\s*([\w-]+)\s*\}\}/g)].map(x => x[1]);
  const out = template
    .split('\n')
    .filter(l => {
      const ks = used(l);
      return (
        ks.length === 0 ||
        ks.includes('body') ||
        ks.some(k => (vars[k] ?? '').trim() !== '')
      );
    })
    .join('\n')
    .replace(/\{\{\s*([\w-]+)\s*\}\}/g, (_x, k: string) =>
      k === 'body' ? BODY : vars[k] ?? '',
    )
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+/, '')
    .split(BODY)
    .join(vars.body);
  return out.endsWith('\n') ? out : `${out}\n`;
};

// The file as the rules want it.
export const applyRules = (
  text: string,
  rules: MdRules,
  template: string | null = null,
): string => renderMd(parseMdModel(text), rules, template);

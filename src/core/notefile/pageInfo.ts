// Pure (1.12): what the tablet knows of each page, put into a note's .md:
// its title in the heading ("## Page 7 - To Do"), its marks line (dates,
// star, keywords), its links, and a mark that a link to the page points at.
// Applied to a new .md and to one written before (Rebuild): the result is
// the same. 1.12.3: in standard Markdown (any reader: VS Code…) or in
// Obsidian's own form; a file is brought to the chosen one.

export type MdStyle = 'standard' | 'obsidian';

export type NoteLink = {
  p: number; // 0-based page of the link
  y: number;
  x: number;
  type: number; // 0 a page, 1 a note, 4 a web address
  file: string; // the path the tablet stored (may be wrong: a copy, an old place)
  fileId: string; // the target note's FILE_ID
  pageId: string; // the target page's PAGEID ('none': the whole note)
  objPage: number; // the target page, 1-based, when the link was made
  inout?: number; // 1: a link made TO this note (not written)
  text: string;
};
export type NoteTitle = {p: number; level: number; y?: number; words?: string};
export type NoteDetails = {
  fileId?: string;
  titles: NoteTitle[];
  links: NoteLink[];
};

export type PageInfo = {
  created?: string; // "2026-11-21 14:20"
  modified?: string; // the day the plugin saw its ink change
  starred: boolean;
  keywords: readonly string[];
  titled: boolean; // the tablet has a title on this page
  titleWords?: string; // the tablet's reading of it
  links: readonly string[]; // ready to write
};

export const PAGE_HEAD_RE = /^## Page (\d+)(?: - (.*?))?\s*$/;
// the marks and links lines (written from the .note, never by hand)
export const MARKS_RE =
  /^> (Page created |⭐ Starred page|Keywords: |Last modified |Links: )/;
export const BLOCK_ID_RE = /^\^p\d+$/; // Obsidian
export const ANCHOR_RE = /^<a id="p\d+"><\/a>$/; // standard
const IMAGE_COMMENT_RE = /^<!-- source-image:.*-->$/;
// a page's image, in any of the forms written since 1.10
export const IMAGE_LINE_RE =
  /^(!\[\[[^\]]+\]\]|!\[[^\]]*\]\(<[^>]+>\)|<img src="[^"]+"[^>]*>)( \^p\d+)?$/;

// The image's path in such a line (or in the 1.9 comment), else null.
export const imagePathOf = (line: string): string | null => {
  let m = /^!\[\[([^\]|]+)(\|[^\]]*)?\]\]( \^p\d+)?$/.exec(line);
  if (m !== null) {
    return m[1];
  }
  m = /^!\[[^\]]*\]\(<([^>]+)>\)( \^p\d+)?$/.exec(line);
  if (m !== null) {
    return m[1];
  }
  m = /^<img src="([^"]+)"[^>]*>$/.exec(line);
  if (m !== null) {
    return decodePath(m[1]);
  }
  m = /^<!-- source-image: (.+?) -->$/.exec(line);
  return m !== null ? m[1] : null;
};

// A path in a URL: each part encoded ("C# notes" → "C%23%20notes").
export const encodePath = (p: string): string =>
  p.split('/').map(encodeURIComponent).join('/');
const decodePath = (p: string): string =>
  p
    .split('/')
    .map(x => {
      try {
        return decodeURIComponent(x);
      } catch {
        return x;
      }
    })
    .join('/');

// A page's image line, and the mark a link points at, in the style.
export const imageLine = (path: string, n: number, style: MdStyle): string =>
  style === 'standard'
    ? `<img src="${encodePath(path)}" width="400" alt="Page ${n}">`
    : /[#|[\]^]/.test(path)
    ? `![](<${path}>) ^p${n}`
    : `![[${path}|400]] ^p${n}`;
export const anchorLine = (n: number): string => `<a id="p${n}"></a>`;

const day = (stamp: string): string => stamp.slice(0, 10);

export const marksText = (i: PageInfo): string => {
  const kw = [
    ...new Set(
      i.keywords.map(k => k.replace(/\s+/g, ' ').trim()).filter(Boolean),
    ),
  ];
  const parts = [
    i.created !== undefined ? `Page created ${i.created}` : '',
    // a change the same day as the creation says nothing more
    i.modified !== undefined &&
    (i.created === undefined || day(i.modified) !== day(i.created))
      ? `Last modified ${i.modified}`
      : '',
    i.starred ? '⭐ Starred page' : '',
    kw.length > 0 ? `Keywords: ${kw.join(', ')}` : '',
  ].filter(Boolean);
  return parts.length > 0 ? `> ${parts.join(' · ')}` : '';
};

export const linksText = (links: readonly string[]): string =>
  links.length > 0 ? `> Links: ${links.join(' · ')}` : '';

// What a link label may hold in Obsidian's [[…|label]].
const label = (s: string): string =>
  s
    .replace(/[[\]|#^]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export type LinkTarget =
  | {kind: 'web'; url: string; text: string}
  | {kind: 'self'; page: number} // a page of the same note (1-based)
  // file: the .md as Obsidian finds it (no extension); rel: its path from
  // the linking .md's folder (standard)
  | {kind: 'note'; file: string; rel: string; name: string; page?: number}
  | {kind: 'plain'; name: string; why: 'private' | 'not found'};

export const linkMd = (t: LinkTarget, style: MdStyle = 'standard'): string => {
  const std = style === 'standard';
  switch (t.kind) {
    case 'web': {
      const url = t.url.trim();
      const text = t.text.trim() || url;
      return /\s/.test(url) ? text : `[${text.replace(/[[\]]/g, '')}](${url})`;
    }
    case 'self':
      return std
        ? `[page ${t.page}](#p${t.page})`
        : `[[#^p${t.page}|page ${t.page}]]`;
    case 'note':
      if (std) {
        const to = `${encodePath(t.rel)}${
          t.page !== undefined ? `#p${t.page}` : ''
        }`;
        const text =
          t.page !== undefined
            ? `${label(t.name)}, page ${t.page}`
            : label(t.name);
        return `[${text}](<${to.replace(/[<>\n]/g, '')}>)`;
      }
      return t.page !== undefined
        ? `[[${t.file}#^p${t.page}|${label(t.name)}, page ${t.page}]]`
        : `[[${t.file}|${label(t.name)}]]`;
    case 'plain':
      return `${label(t.name)} (${t.why})`;
  }
};

// A title as one plain line.
const cleanTitle = (s: string): string =>
  s
    .replace(/\s#+\s*$/, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const HEADING_RE = /^#{1,6}\s+(.+)$/;

// The page's text when it starts with a heading (its title on the tablet
// is at the top): that heading, and the text without it.
const takeHeading = (rest: string[]): {title?: string; rest: string[]} => {
  let i = 0;
  while (i < rest.length && rest[i].trim() === '') {
    i++;
  }
  const m = i < rest.length ? HEADING_RE.exec(rest[i]) : null;
  const t = m !== null ? cleanTitle(m[1]) : '';
  if (t === '') {
    return {rest};
  }
  const out = rest.slice(i + 1);
  while (out.length > 0 && out[0].trim() === '') {
    out.shift();
  }
  return {title: t, rest: out};
};

// The .md with each page's heading, marks, links and block id as the tablet
// says now. info(page0) null: that page is left as it is.
export const withPageInfo = (
  md: string,
  info: (page0: number) => PageInfo | null,
  style: MdStyle = 'standard',
): string => {
  const lines = md.split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const h = PAGE_HEAD_RE.exec(lines[i]);
    if (h === null) {
      out.push(lines[i]);
      i++;
      continue;
    }
    const n = Number(h[1]);
    // the section: up to the next "## " (a page, or the end)
    let end = i + 1;
    let fence = false;
    while (end < lines.length) {
      if (/^\s*```/.test(lines[end])) {
        fence = !fence;
      } else if (PAGE_HEAD_RE.test(lines[end])) {
        break; // a page always starts a section, even after an open fence
      } else if (!fence && /^## /.test(lines[end])) {
        break;
      }
      end++;
    }
    const body = lines.slice(i + 1, end);
    const pi = info(n - 1);
    if (pi === null) {
      out.push(...lines.slice(i, end));
      i = end;
      continue;
    }
    // its top: the image lines, the marks lines, a block id (all rewritten)
    let k = 0;
    const image: string[] = [];
    const skipBlank = (): void => {
      while (k < body.length && body[k].trim() === '') {
        k++;
      }
    };
    skipBlank();
    if (k < body.length && ANCHOR_RE.test(body[k])) {
      k++;
      skipBlank();
    }
    let imgPath: string | null = null;
    if (k < body.length && IMAGE_COMMENT_RE.test(body[k])) {
      imgPath = imagePathOf(body[k]); // 1.9: the path in the comment
      image.push('<!-- source-image: -->');
      k++;
    }
    if (k < body.length && IMAGE_LINE_RE.test(body[k])) {
      imgPath = imagePathOf(body[k]);
      k++;
    }
    for (;;) {
      skipBlank();
      if (
        k < body.length &&
        (MARKS_RE.test(body[k]) ||
          BLOCK_ID_RE.test(body[k]) ||
          ANCHOR_RE.test(body[k]))
      ) {
        k++;
        continue;
      }
      break;
    }
    let rest = body.slice(k);
    while (rest.length > 0 && rest[rest.length - 1].trim() === '') {
      rest.pop();
    }
    // the title: the tablet says there is one; its text is the one already
    // in the heading, else the page's first heading (Mistral's), else the
    // tablet's own reading
    let title: string | undefined;
    if (pi.titled) {
      // already in the heading: kept (its text is no longer in the page)
      title = h[2] !== undefined ? cleanTitle(h[2]) || undefined : undefined;
      if (title === undefined) {
        const t = takeHeading(rest);
        rest = t.rest;
        title = t.title ?? (pi.titleWords?.trim() || undefined);
      }
    } else if (h[2] !== undefined && h[2].trim() !== '') {
      // no title any more on the tablet: its text goes back in the page
      rest = [`### ${h[2].trim()}`, '', ...rest];
    }
    out.push(title !== undefined ? `## Page ${n} - ${title}` : `## Page ${n}`);
    out.push('');
    if (style === 'standard') {
      out.push(anchorLine(n), ''); // what a link to the page points at
    }
    if (imgPath !== null) {
      if (image.length === 0) {
        image.push('<!-- source-image: -->');
      }
      image.push(imageLine(imgPath, n, style));
    }
    if (image.length > 0) {
      out.push(...image, '');
    }
    const marks = [marksText(pi), linksText(pi.links)].filter(Boolean);
    if (marks.length > 0) {
      out.push(...marks, '');
    }
    if (imgPath === null && style === 'obsidian') {
      // no image to hold it: on a line of its own (Obsidian)
      out.push(`^p${n}`, '');
    }
    out.push(...rest);
    if (end < lines.length) {
      out.push('');
    }
    i = end;
  }
  const text = out.join('\n');
  // the file's last line break stays
  return md.endsWith('\n') && !text.endsWith('\n') ? `${text}\n` : text;
};

// A heading's page and title ("Page 7 - To Do" → 7, "To Do").
export const pageHeading = (
  title: string,
): {page: number; title?: string} | null => {
  const m = /^Page (\d+)(?: - (.*?))?\s*$/.exec(title.trim());
  return m === null
    ? null
    : {page: Number(m[1]), ...(m[2] ? {title: m[2]} : {})};
};

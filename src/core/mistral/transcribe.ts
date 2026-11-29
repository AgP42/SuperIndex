// Pure: everything about the Mistral transcript that does not touch the
// tablet (v0.4.0) — which model, the prompt, the request, cleaning the
// answer, and the two files made from it (<Note>_Mistral.md / .txt).
//
// Benched flow (Sept/Nov 2026, SmartNoteAI): page image + the tablet's own
// handwriting recognition as a hint + the user's glossary → a vision model.
import type {ChatRequest} from './types';
import {isBlankAnswer} from './blankAnswer';

export type MistralModelChoice =
  | 'ministral'
  | 'large'
  | 'medium'
  | 'ocr4'
  | 'custom';

export type ModelSpec = {
  // 'ocr' = Mistral OCR (/v1/ocr): reads the image alone — no prompt, no
  // glossary, no hint.
  kind?: 'chat' | 'ocr';
  id: string;
  label: string;
  maxTokens: number;
  extra?: Record<string, unknown>;
  // € per 1000 pages measured on the bench (EU endpoint, list prices);
  // undefined = not measured.
  eurPer1000?: number;
};

export const MODELS: Record<
  Exclude<MistralModelChoice, 'custom'>,
  ModelSpec
> = {
  ministral: {
    id: 'ministral-14b-2512',
    label: 'Ministral 14B',
    maxTokens: 4000,
    eurPer1000: 0.6,
  },
  // Large 4 cannot switch its reasoning off any more (Nov 2026); "low"
  // plus a bigger ceiling keeps the transcript from being starved.
  large: {
    id: 'mistral-large-latest',
    label: 'Mistral Large',
    maxTokens: 8000,
    extra: {reasoning_effort: 'low'},
    eurPer1000: 4.5,
  },
  medium: {
    id: 'mistral-medium-latest',
    label: 'Mistral Medium',
    maxTokens: 4000,
    eurPer1000: 4.7,
  },
  ocr4: {
    kind: 'ocr',
    id: 'mistral-ocr-latest',
    label: 'Mistral OCR 4',
    maxTokens: 0,
    eurPer1000: 3.74,
  },
};

// The /v1/ocr request for one page image (placeholder filled natively).
export const ocrBody = (model: string): Record<string, unknown> => ({
  model,
  document: {
    type: 'image_url',
    image_url: `data:image/png;base64,${IMAGE_PLACEHOLDER}`,
  },
  table_format: 'markdown',
});

// The page's Markdown from an OCR answer: image placeholders dropped, tables
// put back in place.
export const ocrMarkdown = (data: unknown): string => {
  const p0 = ((data as {pages?: unknown[]})?.pages ?? [])[0] as
    | {markdown?: unknown; tables?: Array<{id?: unknown; content?: unknown}>}
    | undefined;
  let md = String(p0?.markdown ?? '')
    .split('\n')
    .filter(l => !/^!\[[^\]]*\]\([^)]*\)\s*$/.test(l.trim()))
    .join('\n')
    .trim();
  const left: string[] = [];
  for (const t of p0?.tables ?? []) {
    const id = String(t.id ?? '');
    const content = String(t.content ?? '');
    const ph = `[${id}](${id})`;
    if (id !== '' && md.includes(ph)) {
      md = md.replace(ph, content);
    } else if (content !== '') {
      left.push(content);
    }
  }
  return [md, ...left]
    .filter(x => x.length > 0)
    .join('\n\n')
    .trim();
};

export const modelSpec = (
  choice: MistralModelChoice,
  custom: string,
): ModelSpec =>
  choice === 'custom'
    ? {id: custom.trim(), label: custom.trim(), maxTokens: 4000}
    : MODELS[choice];

// The system prompt: SmartNoteAI's benched blocks, then the glossary.
// v0.5.5: the prompt reworked on real pages (Nov 2026): never translate,
// keep arrows and symbols, bold only what is underlined, no quotes, the
// printed date first and the boxed title as "# ", crossed-out pages marked.
export const DEFAULT_PROMPT =
  'You transcribe handwritten notebook pages from a Supernote e-ink tablet. Output ONLY the transcription, with no preamble and no commentary.\n\nFidelity\n- Transcribe everything written on the page, in reading order, including small insertions and margin notes.\n- Never translate. The notes mix French, English and German, often inside one sentence: copy every word in the language it is written in. An English word in a French sentence stays English ("aligner les expectations").\n- Never correct, complete or reword. Keep abbreviations and acronyms as written, except the short forms the glossary says to expand (e.g. qd → quand).\n- Never invent text. Mark an illegible word with <?>. When unsure of a word, give your best reading followed by <?>.\n- The tablet\'s own recognition of the page may follow as a hint: it is often wrong, trust the image.\n\nPage header\n- If a date or time is printed at the very top of the page (e.g. "lun. 06/07/2026 14:04"), write it as the first line, exactly as printed.\n- The title written in the box or shaded field at the top of the page is the page title: write it as a level-1 heading ("# Weekly meeting - 03.07.2026"). Use no other level-1 heading.\n\nFormat (light Markdown)\n- Lists: "- " for bullets and dashes, "1." for numbered items. Indent sub-items by two spaces, following the indentation on the page.\n- Keep symbols as written: →, ⇒, =, +, ✓, ☐, ⚠, ①, ②, &, @, €. A line starting with an arrow keeps its arrow ("⇒ PM coordinator").\n- No bold and no italics: write the words plain, even when they are underlined. No block quotes (>). Write --- only for a line drawn across the page.\n- Never add an arrow, a dash or a symbol that is not on the page.\n- A sentence that wraps at the edge of the page becomes one line. Keep a line break for a new list item, a new paragraph or a heading.\n- A hand-drawn table becomes a Markdown table.\n\nDrawings and crossed-out text\n- Describe a drawing, diagram or schema briefly where it is, in square brackets, in the language of the page: [Schéma : …]. Include the text written in it.\n- Words crossed out with a line: do not transcribe them. A whole page crossed by one big diagonal line: transcribe it, then add [page barrée] at the end.\n\nTemplate\n- Ignore the printed template: ruled lines, grids, empty boxes, icons. But transcribe any text written inside a box or a shaded area.\n\nAmounts\n- Amounts are almost always in euros: write € for euros, k€ for thousands, M€ for millions. A mark that looks like £ or $ next to a number is almost always €.';

// The glossary is introduced by the plugin, so glossary.txt can stay a plain
// list. A glossary that already starts with "Glossary" keeps its own intro.
export const GLOSSARY_INTRO =
  'Glossary — names and terms this writer uses often. When a handwritten word looks like one of them, write it exactly as spelled here. Never translate them.';

export const systemPrompt = (prompt: string, glossary: string): string => {
  const g = glossary.trim();
  const gl =
    g.length === 0 || /^glossary\b/i.test(g) ? g : `${GLOSSARY_INTRO}\n\n${g}`;
  return [prompt.trim().length > 0 ? prompt.trim() : DEFAULT_PROMPT, gl]
    .filter(t => t.length > 0)
    .join('\n\n');
};

// The image goes as a placeholder the native POST fills from the file.
export const IMAGE_PLACEHOLDER = '__FILE_B64__';

export const pageRequest = (
  system: string,
  hint: string,
  maxTokens: number,
): ChatRequest => ({
  system,
  turns: [
    {
      role: 'user',
      text:
        hint.trim().length > 0
          ? 'Transcribe this page. An earlier automatic transcript follows as a HINT, it is imperfect: trust the image wherever they disagree.\n--- hint ---\n' +
            hint.trim()
          : 'Transcribe this page.',
      images: [IMAGE_PLACEHOLDER],
    },
  ],
  maxTokens,
});

// Mistral sometimes wraps the whole page in a ```markdown fence.
export const stripWrappingFence = (text: string): string => {
  const lines = text.split('\n');
  let a = 0;
  while (a < lines.length && lines[a].trim() === '') {
    a++;
  }
  let b = lines.length - 1;
  while (b > a && lines[b].trim() === '') {
    b--;
  }
  if (b <= a || !/^\s*```\s*$/.test(lines[b])) {
    return text;
  }
  const inner = lines.slice(a + 1, b);
  if (/^\s*```(?:markdown|md)\s*$/i.test(lines[a])) {
    return inner.join('\n');
  }
  if (
    /^\s*```\s*$/.test(lines[a]) &&
    !inner.some(l => /^\s*```/.test(l)) &&
    inner.some(l => /^\s*([-*•+]|\d+[.)]|#{1,6}\s|>\s|\|)/.test(l))
  ) {
    return inner.join('\n');
  }
  return text;
};

// The page's Markdown, or '' for a page the model says is blank.
export const cleanAnswer = (text: string): string => {
  const t = stripWrappingFence(text).trim();
  return isBlankAnswer(t) ? '' : t;
};

// The model's own headings go under the file's "## Page N".
export const demoteHeadings = (md: string): string => {
  let fence = false;
  return md
    .split('\n')
    .map(l => {
      if (/^\s*```/.test(l)) {
        fence = !fence;
        return l;
      }
      if (fence) {
        return l;
      }
      const m = /^(#{1,4})(\s.*)$/.exec(l);
      return m === null
        ? l
        : `${'#'.repeat(Math.min(6, m[1].length + 2))}${m[2]}`;
    })
    .join('\n');
};

export type TranscriptPage =
  | {page0: number; kind: 'text'; md: string; model?: string} // model id that read it
  | {page0: number; kind: 'blank'; model?: string}
  | {page0: number; kind: 'failed'; reason: string; fallback: string};

// v0.5.7: a page already transcribed keeps its text whatever model made it;
// the chosen model only reads new or changed pages (↻ redoes a whole note).
// Cache keys are "PAGEID@rev|model id": the current model's entry first,
// else any other model's entry for the same page.
export const findCached = <T extends {md: string}>(
  cache: Readonly<Record<string, T>>,
  pageKey: string,
  model: string,
): (T & {model: string}) | undefined => {
  if (pageKey === '') {
    return undefined;
  }
  const own = cache[`${pageKey}|${model}`];
  if (own !== undefined) {
    return {...own, model};
  }
  for (const [k, v] of Object.entries(cache)) {
    if (k.startsWith(`${pageKey}|`)) {
      return {...v, model: k.slice(pageKey.length + 1)};
    }
  }
  return undefined;
};

// The other models' entries of a page, dropped when it is read again.
export const otherModelKeys = (
  cache: Readonly<Record<string, unknown>>,
  pageKey: string,
  model: string,
): string[] =>
  Object.keys(cache).filter(
    k => k.startsWith(`${pageKey}|`) && k !== `${pageKey}|${model}`,
  );

const labelOf = (id: string): string =>
  Object.values(MODELS).find(m => m.id === id)?.label ?? id;

// "Mistral_Medium": the model that read most pages, for the front matter.
export const engineName = (
  pages: readonly TranscriptPage[],
  fallback: string,
): string => {
  const count = new Map<string, number>();
  for (const p of pages) {
    if (p.kind === 'text' && p.model !== undefined) {
      const l = labelOf(p.model);
      count.set(l, (count.get(l) ?? 0) + 1);
    }
  }
  const main =
    [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? fallback;
  return `Mistral_${main
    .trim()
    .replace(/^Mistral\s+/i, '')
    .replace(/\s+/g, '_')}`;
};

// A YAML scalar: plain when safe, else double-quoted (JSON is valid YAML).
const yamlValue = (v: string): string =>
  /^[\w\- .()\u00C0-\u024F]+$/.test(v) &&
  v === v.trim() &&
  !/^[-.]|^\d+$/.test(v)
    ? v
    : JSON.stringify(v);

export const EXPORTED_AT_RE = /^exported_at: .*$/m;

// v0.8.0: front matter for Copilot, then one "## Page N" per page with the
// path of its image. `exportedAt` is the day the text last changed: the
// caller keeps the old date when nothing else changed (sameTranscript), so
// the file keeps its date while its pages stay the same.
// 1.10: a page's image, as Obsidian embeds it (small; a tap opens it). The
// comment stays: it says what the line is, for Copilot and for the rules.
export const imageLines = (path: string): string[] => [
  '<!-- source-image: -->',
  // a name Obsidian's [[…]] cannot hold (# | [ ] ^): the plain Markdown form
  /[#|[\]^]/.test(path) ? `![](<${path}>)` : `![[${path}|400]]`,
];

// 1.11: a page's marks from the tablet, one line: its creation date, its
// star, its keywords ('' when it has none).
export const marksLine = (
  created: string | undefined,
  starred: boolean,
  keywords: readonly string[],
): string => {
  const kw = [
    ...new Set(
      keywords.map(k => k.replace(/\s+/g, ' ').trim()).filter(Boolean),
    ),
  ];
  const parts = [
    created !== undefined ? `Page created ${created}` : '',
    starred ? '⭐ Starred page' : '',
    kw.length > 0 ? `Keywords: ${kw.join(', ')}` : '',
  ].filter(Boolean);
  return parts.length > 0 ? `> ${parts.join(' · ')}` : '';
};

export const MARKS_RE = /^> (Page created |⭐ Starred page|Keywords: )/;

// 1.11.1: a .md written before, its pages' marks put (or put again) under
// each "## Page N" image, from the .note as it is now ("Rebuild").
export const withMarks = (
  md: string,
  marks: (page0: number) => string,
): string => {
  const lines = md.split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const h = /^## Page (\d+)\s*$/.exec(lines[i]);
    out.push(lines[i]);
    i++;
    if (h === null) {
      continue;
    }
    // the blank lines, then the image lines (a comment, an embed): kept
    const top: string[] = [];
    while (i < lines.length && lines[i].trim() === '') {
      i++;
    }
    while (
      i < lines.length &&
      (/^<!-- source-image:.*-->$/.test(lines[i]) ||
        /^(!\[\[[^\]]+\]\]|!\[\]\(<[^>]+>\))$/.test(lines[i]))
    ) {
      top.push(lines[i]);
      i++;
    }
    // the old marks line goes
    let j = i;
    while (j < lines.length && lines[j].trim() === '') {
      j++;
    }
    if (j < lines.length && MARKS_RE.test(lines[j])) {
      i = j + 1;
    }
    while (i < lines.length && lines[i].trim() === '') {
      i++;
    }
    const m = marks(Number(h[1]) - 1);
    out.push('');
    if (top.length > 0) {
      out.push(...top, '');
    }
    if (m !== '') {
      out.push(m, '');
    }
  }
  return out.join('\n');
};

export const composeMistralMd = (
  note: string,
  model: string,
  pages: readonly TranscriptPage[],
  _total: number,
  opts: {
    exportedAt: string;
    modifiedAt?: string; // the note's last change (SuperIndex 1.0)
    notePath?: string; // "Note/Pro/Réunion.note"
    image?: (page0: number) => string;
    // 1.10: the tablet's own marks: starred pages (0-based) and keywords
    stars?: readonly number[];
    keywords?: ReadonlyArray<{p: number; t: string}>;
    created?: (page0: number) => string | undefined; // 1.11: "2026-11-21 14:20"
  } = {
    exportedAt: '',
  },
): string => {
  const out = [
    '---',
    `title: ${yamlValue(note)}`,
    'source: Supernote',
    ...(opts.notePath ? [`note: ${yamlValue(opts.notePath)}`] : []),
    `transcription_engine: ${engineName(pages, model)}`,
    'transcription_status: reference',
    `page_count: ${pages.length}`,
    ...(opts.modifiedAt ? [`note_modified: ${opts.modifiedAt}`] : []),
    `exported_at: ${opts.exportedAt}`,
    ...(opts.image !== undefined ? ['images_folder: pages'] : []),
    ...((opts.stars ?? []).length > 0
      ? [`starred_pages: [${(opts.stars ?? []).map(p => p + 1).join(', ')}]`]
      : []),
    ...((opts.keywords ?? []).length > 0
      ? [
          `keywords: [${[...new Set((opts.keywords ?? []).map(k => k.t))]
            .map(k => JSON.stringify(k))
            .join(', ')}]`,
        ]
      : []),
    '---',
    '',
    `# ${note}`,
    '',
    '> This Mistral transcript is the reference text source.',
    ...(opts.image !== undefined
      ? [
          '> For an important or unclear passage, verify the corresponding PNG in the `pages` folder.',
        ]
      : []),
  ];
  for (const p of pages) {
    out.push('', `## Page ${p.page0 + 1}`, '');
    if (opts.image !== undefined) {
      // 1.10: Obsidian shows the page small, a tap opens it
      out.push(...imageLines(`pages/${opts.image(p.page0)}`), '');
    }
    const marks = marksLine(
      opts.created?.(p.page0),
      (opts.stars ?? []).includes(p.page0),
      (opts.keywords ?? []).filter(k => k.p === p.page0).map(k => k.t),
    );
    if (marks !== '') {
      out.push(marks, '');
    }
    if (p.kind === 'blank') {
      out.push('(blank page)');
    } else if (p.kind === 'failed') {
      out.push(
        `> ⚠ Mistral could not read this page (${p.reason}). The tablet's own recognition follows.`,
        '',
        p.fallback.trim() || '(no text)',
      );
    } else {
      out.push(demoteHeadings(p.md));
    }
  }
  return out.join('\n') + '\n';
};

// The same transcript but for its export date.
export const sameTranscript = (a: string, b: string): boolean =>
  a.replace(EXPORTED_AT_RE, '') === b.replace(EXPORTED_AT_RE, '');

// Pulls the API key out of a key file: "key=<k>", a bare key, or the
// SmartNoteAI form "<k> : label".
export const parseKeyFile = (text: string): string | null => {
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.length === 0 || line.startsWith('#')) {
      continue;
    }
    const kv = /^(?:key|api_key|apikey)\s*=\s*(\S+)/i.exec(line);
    const cand = kv !== null ? kv[1] : line.split(/[\s:]/)[0];
    if (/^[A-Za-z0-9_-]{20,}$/.test(cand)) {
      return cand;
    }
  }
  return null;
};

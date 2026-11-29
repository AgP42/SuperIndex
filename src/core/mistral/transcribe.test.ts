import {
  findCached,
  otherModelKeys,
  ocrBody,
  ocrMarkdown,
  cleanAnswer,
  composeMistralMd,
  sameTranscript,
  demoteHeadings,
  modelSpec,
  pageRequest,
  parseKeyFile,
  systemPrompt,
  DEFAULT_PROMPT,
  GLOSSARY_INTRO,
  IMAGE_PLACEHOLDER,
} from './transcribe';
import {buildBody} from './mistral';

describe('modelSpec', () => {
  it('maps the choices; Large sends low reasoning', () => {
    expect(modelSpec('ministral', '').id).toBe('ministral-14b-2512');
    expect(modelSpec('large', '').extra).toEqual({reasoning_effort: 'low'});
    expect(modelSpec('custom', ' pixtral-12b ').id).toBe('pixtral-12b');
  });
});

describe('the request', () => {
  it('puts the default prompt and the glossary in the system message', () => {
    expect(systemPrompt('', 'Velaro, ÖBB')).toBe(
      `${DEFAULT_PROMPT}\n\n${GLOSSARY_INTRO}\n\nVelaro, ÖBB`,
    );
    expect(systemPrompt('Mine', '')).toBe('Mine');
  });
  it('sends the hint when there is one, and the image as a placeholder', () => {
    const body = buildBody(
      pageRequest('SYS', 'texte tablette', 4000),
      'mistral-large-latest',
      {reasoning_effort: 'low'},
    ) as any;
    expect(body.reasoning_effort).toBe('low');
    expect(body.messages[1].content[0].text).toContain(
      '--- hint ---\ntexte tablette',
    );
    expect(body.messages[1].content[1].image_url.url).toBe(
      `data:image/png;base64,${IMAGE_PLACEHOLDER}`,
    );
    expect(
      (buildBody(pageRequest('SYS', '  ', 4000), 'm') as any).messages[1]
        .content[0].text,
    ).toBe('Transcribe this page.');
  });
});

describe('answers and files', () => {
  it('cleans a fenced answer and a blank-page sentence', () => {
    expect(cleanAnswer('```markdown\n# T\n- a\n```')).toBe('# T\n- a');
    expect(cleanAnswer('The page is blank.')).toBe('');
  });
  it('demotes headings outside code', () => {
    expect(demoteHeadings('# A\n```\n# x\n```\n## B')).toBe(
      '### A\n```\n# x\n```\n#### B',
    );
  });
  const pages = [
    {page0: 0, kind: 'text' as const, md: '# Titre\n- **un** point'},
    {page0: 1, kind: 'blank' as const},
    {
      page0: 2,
      kind: 'failed' as const,
      reason: 'HTTP 429',
      fallback: 'texte tablette',
    },
  ];
  it('writes the .md with its front matter, page headings and images', () => {
    const md = composeMistralMd('Réunion', 'Ministral 14B', pages, 3, {
      exportedAt: '2026-11-16',
      image: p => `Réunion_p${String(p + 1).padStart(3, '0')}.png`,
    });
    expect(md.startsWith('---\ntitle: Réunion\nsource: Supernote\n')).toBe(
      true,
    );
    expect(md).toContain('transcription_engine: Mistral_Ministral_14B\n');
    expect(md).toContain('transcription_status: reference\npage_count: 3\n');
    expect(md).toContain('exported_at: 2026-11-16\nimages_folder: pages\n---');
    expect(md).toContain('\n# Réunion\n\n> This Mistral transcript');
    expect(md).toContain(
      '## Page 1\n\n<!-- source-image: -->\n![[pages/Réunion_p001.png|400]]\n\n### Titre\n- **un** point',
    );
    expect(md).toContain(
      '## Page 2\n\n<!-- source-image: -->\n![[pages/Réunion_p002.png|400]]\n\n(blank page)',
    );
    expect(md).toContain('could not read this page (HTTP 429)');
  });
  it('leaves out the images when no PNG is exported', () => {
    const md = composeMistralMd('Weekly 2', 'Mistral Medium', pages, 3, {
      exportedAt: '2026-11-16',
    });
    expect(md).toContain('title: Weekly 2\n');
    const odd = composeMistralMd('A: b', 'M', pages, 3, {exportedAt: 'x'});
    expect(odd).toContain('title: "A: b"\n');
    expect(md).not.toContain('images_folder');
    expect(md).not.toContain('source-image');
    expect(md).not.toContain('`pages` folder');
  });
  it('sees a transcript as unchanged when only its date differs', () => {
    const at = (d: string): string =>
      composeMistralMd('R', 'M', pages, 3, {exportedAt: d});
    expect(sameTranscript(at('2026-11-01'), at('2026-11-16'))).toBe(true);
    expect(sameTranscript(at('2026-11-01'), at('2026-11-16') + 'x')).toBe(
      false,
    );
  });
  it("gives the note's path and its last change in the header", () => {
    const md = composeMistralMd('R', 'M', pages, 3, {
      exportedAt: '2026-11-22',
      modifiedAt: '2026-11-21 22:12',
      notePath: 'Note/Pro/R.note',
    });
    expect(md).toContain('note: "Note/Pro/R.note"');
    expect(md).toContain('note_modified: 2026-11-21 22:12');
    expect(md.indexOf('note_modified')).toBeLessThan(md.indexOf('exported_at'));
  });
});

describe('parseKeyFile', () => {
  it('reads the three shapes', () => {
    const k = 'abcdefghijklmnopqrstuvwxyz012345';
    expect(parseKeyFile(`key=${k}`)).toBe(k);
    expect(parseKeyFile(`# c\n${k}\n`)).toBe(k);
    expect(parseKeyFile(`${k} : Supernote key`)).toBe(k);
    expect(parseKeyFile('nothing here')).toBeNull();
  });
});

describe('OCR 4', () => {
  it('is an ocr model with its own request and answer', () => {
    expect(modelSpec('ocr4', '').kind).toBe('ocr');
    expect((ocrBody('mistral-ocr-latest') as any).document.image_url).toBe(
      `data:image/png;base64,${IMAGE_PLACEHOLDER}`,
    );
    expect(
      ocrMarkdown({
        pages: [
          {
            markdown: '# T\n![img-0.jpeg](img-0.jpeg)\n[tbl-0](tbl-0)',
            tables: [{id: 'tbl-0', content: '| a | b |'}],
          },
        ],
      }),
    ).toBe('# T\n| a | b |');
    expect(ocrMarkdown({})).toBe('');
  });
});

describe('glossary intro', () => {
  it('is added by the plugin unless the glossary has its own', () => {
    expect(systemPrompt('P', 'Glossary: mine')).toBe('P\n\nGlossary: mine');
    expect(systemPrompt('P', '')).toBe('P');
  });
});

describe('pages kept across models (v0.5.7)', () => {
  const cache = {
    'P1@a|ministral-14b-2512': {md: 'old', at: 1},
    'P2@b|mistral-medium-latest': {md: 'new', at: 2},
  };
  it('takes the current model first, else any model', () => {
    expect(findCached(cache, 'P2@b', 'mistral-medium-latest')).toEqual({
      md: 'new',
      at: 2,
      model: 'mistral-medium-latest',
    });
    expect(findCached(cache, 'P1@a', 'mistral-medium-latest')).toEqual({
      md: 'old',
      at: 1,
      model: 'ministral-14b-2512',
    });
    expect(findCached(cache, 'P1@z', 'mistral-medium-latest')).toBeUndefined();
    expect(findCached(cache, '', 'm')).toBeUndefined();
    expect(otherModelKeys(cache, 'P1@a', 'mistral-medium-latest')).toEqual([
      'P1@a|ministral-14b-2512',
    ]);
  });
});

describe('stars and keywords (1.10)', () => {
  const pages = [
    {page0: 0, kind: 'text' as const, md: 'one'},
    {page0: 1, kind: 'text' as const, md: 'two'},
    {page0: 2, kind: 'text' as const, md: 'three'},
  ];
  it('lists them in the front matter and on their pages', () => {
    const md = composeMistralMd('Project', 'M', pages, 3, {
      exportedAt: 'x',
      stars: [0, 2],
      created: (p: number) => (p === 0 ? '2026-11-21 14:20' : undefined),
      keywords: [
        {p: 0, t: 'budget'},
        {p: 2, t: 'Cairo "metro"'},
        {p: 0, t: 'ENR'},
      ],
    });
    expect(md).toContain('starred_pages: [1, 3]\n');
    expect(md).toContain('keywords: ["budget", "Cairo \\"metro\\"", "ENR"]\n');
    expect(md).toContain(
      '## Page 1\n\n> Page created 2026-11-21 14:20 · ⭐ Starred page · Keywords: budget, ENR\n',
    );
    expect(md).not.toContain('## Page 2\n\n>');
  });
});

describe('marks put again by Rebuild (1.11.1)', () => {
  const {withMarks} = require('./transcribe');
  it('adds, replaces and removes the marks line under each page image', () => {
    const md = [
      '# N',
      '',
      '## Page 1',
      '',
      '<!-- source-image: -->',
      '![[pages/N_p001.png|400]]',
      '',
      'one',
      '',
      '## Page 2',
      '',
      '<!-- source-image: -->',
      '![[pages/N_p002.png|400]]',
      '',
      '> ⭐ Starred page',
      '',
      'two',
      '',
      '## Page 3',
      '',
      'three',
      '',
    ].join('\n');
    const out = withMarks(md, (p: number) =>
      p === 0
        ? '> Page created 2026-11-21 14:20'
        : p === 2
        ? '> Page created 2026-11-22 09:00'
        : '',
    );
    expect(out).toContain(
      '![[pages/N_p001.png|400]]\n\n> Page created 2026-11-21 14:20\n\none',
    );
    expect(out).toContain('![[pages/N_p002.png|400]]\n\ntwo'); // star gone
    expect(out).toContain(
      '## Page 3\n\n> Page created 2026-11-22 09:00\n\nthree',
    );
    expect(
      withMarks(out, (p: number) =>
        p === 0
          ? '> Page created 2026-11-21 14:20'
          : p === 2
          ? '> Page created 2026-11-22 09:00'
          : '',
      ),
    ).toBe(out);
  });
});

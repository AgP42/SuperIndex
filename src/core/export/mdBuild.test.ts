import {
  DEFAULT_RULES,
  applyLines,
  applyRules,
  parseMdModel,
  renderMd,
} from './mdBuild';
import {composeMistralMd} from '../mistral/transcribe';
import {docMd} from '../docs/docs';
import {transcriptMd} from '../audio/voxtral';

const note = composeMistralMd(
  'Réunion',
  'Mistral Medium',
  [
    {
      page0: 0,
      kind: 'text',
      md: '### Titre\n\n- **un** point\n\n```\n## not a page\n```',
      model: 'm',
    },
    {page0: 1, kind: 'blank'},
    {page0: 2, kind: 'text', md: 'fin', model: 'm'},
  ],
  3,
  {
    exportedAt: '2026-11-23',
    modifiedAt: '2026-11-22 10:00',
    notePath: 'Note/Pro/Réunion.note',
    image: p => `Réunion_p00${p + 1}.png`,
  },
);
const doc = docMd({
  name: 'Rapport',
  path: 'Document/Rapport.pdf',
  kind: 'pdf',
  modified: '2026-11-20 10:00',
  exportedAt: '2026-11-22',
  engine: 'mistral-ocr-latest',
  pages: [
    {p: 0, md: 'one'},
    {p: 1, md: ''},
  ],
});
const rec = (sectionS: number): string =>
  transcriptMd({
    name: 'REC',
    sources: ['REC.wav'],
    model: 'voxtral',
    recorded: new Date(2026, 10, 19, 14, 27),
    durationS: 400,
    sectionS,
    tr: {
      text: '',
      language: 'en',
      seconds: 400,
      segments: [
        {start: 0, end: 1, text: 'So.', speaker: 'speaker_1'},
        {start: 310, end: 312, text: 'Later.', speaker: 'speaker_2'},
      ],
    },
  });

describe('Build the .md (1.3)', () => {
  it("leaves every builder's file unchanged with the default rules", () => {
    for (const md of [note, doc, rec(300), rec(0)]) {
      expect(applyRules(md, DEFAULT_RULES)).toBe(md);
    }
  });
  it('reads the sections, not a heading inside a code block', () => {
    const m = parseMdModel(note);
    expect(m.title).toBe('Réunion');
    expect(m.sections.map(s => s.head)).toEqual(['Page 1', 'Page 2', 'Page 3']);
    expect(m.intro.length).toBe(2);
  });
  it('leaves out fields, the intro, blank pages and image links', () => {
    const out = applyRules(note, {
      ...DEFAULT_RULES,
      off: ['exported_at', 'images_folder'],
      intro: false,
      blank: false,
      images: false,
    });
    expect(out).toContain('title: Réunion\n');
    expect(out).not.toContain('exported_at');
    expect(out).not.toContain('> This');
    expect(out).not.toContain('Page 2');
    expect(out).not.toContain('source-image');
    expect(out).toContain('## Page 1\n\n##### Titre');
    expect(out).toContain('## Page 3\n\nfin\n');
  });
  it('drops only the image line of the intro without images', () => {
    const out = applyRules(note, {...DEFAULT_RULES, images: false});
    expect(out).toContain('> This Mistral transcript');
    expect(out).not.toContain('PNG');
  });
  it('fills a template', () => {
    const out = renderMd(
      parseMdModel(doc),
      DEFAULT_RULES,
      '# {{title}}\nFrom {{document}} ({{type}}), {{page_count}} pages\n\n{{body}}',
    );
    expect(
      out.startsWith(
        '# Rapport\nFrom Document/Rapport.pdf (pdf), 2 pages\n\n## Page 1',
      ),
    ).toBe(true);
    expect(out.endsWith('\n')).toBe(true);
  });
  it('keeps a recording without sections', () => {
    const out = applyRules(rec(0), {...DEFAULT_RULES, off: ['speakers']});
    expect(out).toContain('**Speaker 1** (00:00): So.');
    expect(out).not.toContain('speakers:');
  });
  it('a fence left open does not swallow the next pages', () => {
    const m = parseMdModel(
      '# T\n\n## Page 1\n\n```\nopen\n\n## Page 2\n\n(blank page)\n',
    );
    expect(m.sections.map(s => s.head)).toEqual(['Page 1', 'Page 2']);
  });
  it('treats the line breaks inside a paragraph by the rule', () => {
    const page = [
      '- item one',
      '  wrapped',
      '',
      'line a',
      'line b',
      '',
      '| a | b |',
      '| c | d |',
    ];
    expect(applyLines(page, 'asis')).toEqual(page);
    expect(applyLines(page, 'join')).toEqual([
      '- item one wrapped',
      '',
      'line a line b',
      '',
      '| a | b |',
      '| c | d |',
    ]);
    expect(applyLines(page, 'keep')).toEqual([
      '- item one  ',
      '  wrapped',
      '',
      'line a  ',
      'line b',
      '',
      '| a | b |',
      '| c | d |',
    ]);
    expect(applyLines(page, 'split')).toEqual([
      '- item one  ',
      '  wrapped',
      '',
      'line a',
      '',
      'line b',
      '',
      '| a | b |',
      '| c | d |',
    ]);
  });
  it("knows a recording's speaker headings as sections", () => {
    const m = parseMdModel(
      '# R\n\n## 03:12 · Speaker 2\n\n```\n\n## 1:02:03 · Budget\n\nok\n',
    );
    expect(m.sections.map(s => s.head)).toEqual([
      '03:12 · Speaker 2',
      '1:02:03 · Budget',
    ]);
  });
  it('leaves math, ~~~ code and pipe tables alone', () => {
    const page = [
      '$$',
      '\\frac{a}{b}',
      '$$',
      '',
      'a | b',
      'c | d',
      '',
      '~~~',
      'x',
      'y',
      '~~~',
    ];
    expect(applyLines(page, 'split')).toEqual(page);
    expect(applyLines(page, 'join')).toEqual(page);
  });
});

describe('templates keep the body as it is (1.3.19)', () => {
  it('never squeezes the blank lines inside the body', () => {
    const md =
      '---\ntitle: "T"\n---\n\n# T\n\n## Page 1\n\n```\na\n\n\n\nb\n```\n';
    const out = applyRules(
      md,
      DEFAULT_RULES,
      '{{front}}\n\n\n\n# {{title}}\n\n{{body}}\n',
    );
    expect(out).toContain('a\n\n\n\nb');
    expect(out).not.toContain('---\n\n\n');
  });
});

describe('template lines with empty fields (1.8.3)', () => {
  const {applyRules, DEFAULT_RULES} = require('./mdBuild');
  it('drops a line whose fields are all empty', () => {
    const md =
      '---\ntitle: "R"\nrecorded: 2026-11-19 14:27\n---\n\n# R\n\n## 00:00\n\ntext\n';
    const out = applyRules(
      md,
      DEFAULT_RULES,
      '# {{title}}\n> Recorded {{recorded}}\n> Notes: {{note}}\n\n{{body}}\n',
    );
    expect(out).toContain('> Recorded 2026-11-19 14:27');
    expect(out).not.toContain('Notes:');
    expect(out).toContain('## 00:00');
  });
});

describe('page images, Obsidian style (1.10)', () => {
  const {applyRules, DEFAULT_RULES} = require('./mdBuild');
  const old =
    '# N\n\n## Page 1\n\n<!-- source-image: pages/N_p001.png -->\n\ntext\n';
  it('brings an older file to the embed form', () => {
    expect(applyRules(old, DEFAULT_RULES)).toContain(
      '## Page 1\n\n<!-- source-image: -->\n![[pages/N_p001.png|400]]\n\ntext',
    );
  });
  it('leaves both lines out when the images are off', () => {
    const out = applyRules(old, {...DEFAULT_RULES, images: false});
    expect(out).toContain('## Page 1\n\ntext');
    expect(out).not.toContain('![[');
    expect(out).not.toContain('source-image');
  });
});

describe('a blank page with its marks line (1.11.1)', () => {
  const {applyRules, DEFAULT_RULES} = require('./mdBuild');
  it('is still dropped when blank pages are dropped', () => {
    const md =
      '# N\n\n## Page 1\n\n> Page created 2026-11-21 14:20\n\n(blank page)\n\n## Page 2\n\ntext\n';
    const out = applyRules(md, {...DEFAULT_RULES, blank: false});
    expect(out).not.toContain('## Page 1');
    expect(out).toContain('## Page 2');
  });
});

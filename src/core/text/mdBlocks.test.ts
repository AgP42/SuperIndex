import {headings, inlineRuns, pagesToMd, parseMd} from './mdBlocks';

describe('parseMd', () => {
  it('keeps text between two rules at the top (1.3.6)', () => {
    const d = parseMd('---\nIntro text\n---\n\nBody\n');
    expect(JSON.stringify(d.blocks)).toContain('Intro text');
    expect(parseMd('---\ntitle: "A"\n---\n# A\n').meta.title).toBe('A');
  });
  it("counts only a '## Page N' as a page (1.3.5)", () => {
    const d = parseMd('## Page 1\n\n### Page 3 agenda\n\ntext\n\n## Page 3\n');
    expect(
      d.blocks
        .filter(b => b.t === 'h' && b.page !== null)
        .map(b => b.t === 'h' && b.page),
    ).toEqual([1, 3]);
  });
  it('reads the front matter, page headings and drops HTML comments', () => {
    const d = parseMd(
      '---\ntitle: "Réunion"\nexported_at: 2026-11-22\n---\n\n# Réunion\n\n## Page 2\n\n<!-- source-image: pages/x.png -->\n\nUne ligne\nqui continue.\n\n- point **un**\n1. premier\n> cité\n\n| a | b |\n|---|---|\n| 1 | 2 |\n',
    );
    expect(d.meta).toEqual({title: 'Réunion', exported_at: '2026-11-22'});
    expect(d.blocks).toEqual([
      {t: 'h', level: 1, text: 'Réunion', page: null},
      {t: 'h', level: 2, text: 'Page 2', page: 2},
      {t: 'p', text: 'Une ligne qui continue.'},
      {t: 'li', text: 'point **un**', marker: '•', indent: 0},
      {t: 'li', text: 'premier', marker: '1.', indent: 0},
      {t: 'quote', text: 'cité'},
      {
        t: 'table',
        rows: [
          ['a', 'b'],
          ['1', '2'],
        ],
      },
    ]);
  });
});

describe('inlineRuns', () => {
  it('keeps bold, flattens the rest', () => {
    expect(inlineRuns('a **b** `c` [d](http://x)')).toEqual([
      {s: 'a ', bold: false},
      {s: 'b', bold: true},
      {s: ' c d', bold: false},
    ]);
  });
});

describe('pagesToMd', () => {
  it('orders the pages and marks blank ones', () => {
    const md = pagesToMd('N', [
      {p: 1, text: 'deux'},
      {p: 0, text: ''},
    ]);
    const d = parseMd(md);
    expect(
      d.blocks
        .filter(b => b.t === 'h')
        .map(b => (b as {page: number | null}).page),
    ).toEqual([null, 1, 2]);
    expect(md).toContain('(blank page)');
  });
});

describe('reader 1.2', () => {
  it('keeps code blocks and hard line breaks', () => {
    const d = parseMd(
      'a  \nb\nc\n\n```\nx  y\n# not a title\n```\n## Chapter 2 ##',
    );
    expect(d.blocks).toEqual([
      {t: 'p', text: 'a\nb c'},
      {t: 'pre', text: 'x  y\n# not a title'},
      {t: 'h', level: 2, text: 'Chapter 2', page: null},
    ]);
  });
  it('shows escaped characters as they are', () => {
    expect(inlineRuns('\\# one \\*two\\* 3\\.')).toEqual([
      {s: '# one *two* 3.', bold: false},
    ]);
  });
  it('lists the headings', () => {
    expect(headings(parseMd('# A\ntext\n## Page 1\n### c'))).toEqual([
      {i: 0, level: 1, text: 'A'},
      {i: 2, level: 2, text: 'Page 1'},
      {i: 3, level: 3, text: 'c'},
    ]);
  });
});

describe('sectionOf / blocksToPlain (1.3)', () => {
  const {parseMd: parse, sectionOf, blocksToPlain} = require('./mdBlocks');
  const doc = parse(
    '---\ntitle: X\n---\n# X\n\n> intro\n\n## Page 1\n\nHello **you**\n\n- a\n- b\n\n## Page 2\n\n### Sub\n\nTwo\n',
  );
  const idx = (text: string): number =>
    doc.blocks.findIndex((b: {text?: string}) => b.text === text);
  it('takes the page around a block, sub-headings included', () => {
    const s = sectionOf(doc, idx('Two'));
    expect(s.title).toBe('Page 2');
    expect(blocksToPlain(s.blocks)).toBe('Page 2\n\nSub\n\nTwo');
  });
  it('stops at the next page', () => {
    const s = sectionOf(doc, idx('Hello **you**'));
    expect(blocksToPlain(s.blocks)).toBe('Page 1\n\nHello you\n\n• a\n\n• b');
  });
  it('before the first page: the whole document', () => {
    expect(sectionOf(doc, 0).title).toBe('X');
    expect(sectionOf(doc, 0).blocks.length).toBe(doc.blocks.length);
  });
});

describe('correcting one section (1.7)', () => {
  const {sectionAt, sectionBody, replaceSection} = require('./mdBlocks');
  const md = [
    '# Note',
    '',
    '## Page 1',
    '',
    '<!-- source-image: pages/N_p001.png -->',
    '',
    'Hello Alcie',
    '',
    '## Page 2',
    '',
    'Second',
    '',
  ].join('\n');

  it('finds the section a block is in, and its body without hidden lines', () => {
    const doc = parseMd(md);
    const last = doc.blocks.length - 1;
    expect(sectionAt(doc, last)).toEqual({title: 'Page 2', nth: 0});
    expect(sectionAt(doc, 0)).toBeNull();
    expect(sectionBody(md, 'Page 1', 0)).toBe('Hello Alcie');
  });

  it('replaces one body, keeping its hidden lines and the next section', () => {
    const out = replaceSection(md, 'Page 1', 0, 'Hello Alice');
    expect(out).toContain(
      '<!-- source-image: pages/N_p001.png -->\n\nHello Alice\n\n## Page 2',
    );
    expect(sectionBody(out, 'Page 2', 0)).toBe('Second');
    expect(replaceSection(md, 'Page 9', 0, 'x')).toBeNull();
  });
});

describe('the marks line is not edited (1.10)', () => {
  const {sectionBody, replaceSection} = require('./mdBlocks');
  const md =
    '## Page 1\n\n<!-- source-image: -->\n![[pages/a.png|400]]\n\n> ⭐ Starred page · Keywords: x\n\nHello\n';
  it('keeps the image and marks lines out of the body, and in place', () => {
    expect(sectionBody(md, 'Page 1', 0)).toBe('Hello');
    const out = replaceSection(md, 'Page 1', 0, 'Hi');
    expect(out).toContain(
      '<!-- source-image: -->\n![[pages/a.png|400]]\n\n> ⭐ Starred page · Keywords: x\n\nHi',
    );
  });
});

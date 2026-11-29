import {
  linkMd,
  marksText,
  withPageInfo,
  pageHeading,
  type PageInfo,
} from './pageInfo';
import {applyRules, DEFAULT_RULES} from '../export/mdBuild';
import {sectionBody, replaceSection, parseMd} from '../text/mdBlocks';

const base: PageInfo = {
  starred: false,
  keywords: [],
  titled: false,
  links: [],
};

const md = [
  '# 00-Tasks',
  '',
  '## Page 4',
  '',
  '<!-- source-image: -->',
  '![[pages/00-Tasks_p004.png|400]]',
  '',
  '> Page created 2026-11-07 09:54',
  '',
  '### To Do This week',
  '',
  '- OKR status',
  '',
  '### Later',
  '',
  '- other',
  '',
  '## Page 5',
  '',
  '<!-- source-image: -->',
  '![[pages/00-Tasks_p005.png|400]]',
  '',
  '> Page created 2026-07-08 09:31',
  '',
  'links page',
  '',
].join('\n');

const info = (p: number): PageInfo =>
  p === 3
    ? {
        ...base,
        created: '2026-11-07 09:54',
        modified: '2026-11-29 18:09',
        titled: true,
        titleWords: 'Odo OKR',
      }
    : {
        ...base,
        created: '2026-07-08 09:31',
        links: [
          linkMd({kind: 'note', file: 'Project_B_Mistral', name: 'Project_B'}),
          linkMd({
            kind: 'note',
            file: 'Project_B_Mistral',
            name: 'Project_B',
            page: 24,
          }),
          linkMd({kind: 'self', page: 2}),
          linkMd({
            kind: 'web',
            url: 'https://google.com',
            text: 'https://google.com',
          }),
        ],
      };

describe('page info in the .md (1.12)', () => {
  const out = withPageInfo(md, info);

  it('puts the title, the dates, the links and the block id', () => {
    expect(out).toContain(
      [
        '## Page 4 - To Do This week',
        '',
        '<!-- source-image: -->',
        '![[pages/00-Tasks_p004.png|400]] ^p4',
        '',
        '> Page created 2026-11-07 09:54 · Last modified 2026-11-29 18:09',
        '',
        '- OKR status',
        '',
        '### Later',
      ].join('\n'),
    );
    expect(out).toContain(
      '> Links: [[Project_B_Mistral|Project_B]] · [[Project_B_Mistral#^p24|Project_B, page 24]] · [[#^p2|page 2]] · [https://google.com](https://google.com)\n\nlinks page',
    );
    expect(out).toContain('## Page 5\n');
  });

  it('gives the same file when applied again', () => {
    expect(withPageInfo(out, info)).toBe(out);
  });

  it('puts the title back in the page when the tablet has none any more', () => {
    const back = withPageInfo(out, p => ({...info(p), titled: false}));
    expect(back).toContain(
      '## Page 4\n\n<!-- source-image: -->\n![[pages/00-Tasks_p004.png|400]] ^p4\n\n> Page created 2026-11-07 09:54 · Last modified 2026-11-29 18:09\n\n### To Do This week\n\n- OKR status',
    );
  });

  it("uses the tablet's reading when Mistral has no heading", () => {
    const plain = md
      .replace('### To Do This week\n\n', '')
      .replace('### Later\n\n', '');
    expect(withPageInfo(plain, info)).toContain('## Page 4 - Odo OKR\n');
  });

  it('keeps the block id when the rules drop the images', () => {
    const r = applyRules(out, {...DEFAULT_RULES, images: false});
    expect(r).toContain(
      '## Page 4 - To Do This week\n\n> Page created 2026-11-07 09:54 · Last modified 2026-11-29 18:09\n\n^p4\n\n- OKR status',
    );
    expect(applyRules(out, DEFAULT_RULES)).toBe(out);
  });

  it('a change the day of the creation is not shown', () => {
    expect(
      marksText({
        ...base,
        created: '2026-11-07 09:54',
        modified: '2026-11-07 18:00',
      }),
    ).toBe('> Page created 2026-11-07 09:54');
  });

  it('the reader shows the labels, and corrections keep the hidden lines', () => {
    const doc = parseMd(out);
    const texts = doc.blocks.map(b => ('text' in b ? b.text : '')).join('\n');
    expect(texts).toContain('Project_B, page 24');
    expect(texts).not.toContain('^p');
    expect(sectionBody(out, 'Page 4 - To Do This week', 0)).toBe(
      '- OKR status\n\n### Later\n\n- other',
    );
    const ed = replaceSection(out, 'Page 4 - To Do This week', 0, '- done');
    expect(ed).toContain('![[pages/00-Tasks_p004.png|400]] ^p4');
    expect(ed).toContain('Last modified 2026-11-29 18:09\n\n- done');
    expect(pageHeading('Page 4 - To Do This week')).toEqual({
      page: 4,
      title: 'To Do This week',
    });
  });

  it('a private or missing target is its name only', () => {
    expect(linkMd({kind: 'plain', name: 'Journal', why: 'private'})).toBe(
      'Journal (private)',
    );
  });
});

describe('the title is only a heading at the top of the page (1.12)', () => {
  it('leaves a heading further down in the text', () => {
    const one = '## Page 1\n\nintro\n\n### Mid heading\n\nmore\n';
    const r = withPageInfo(one, () => ({
      ...base,
      titled: true,
      titleWords: 'Top',
    }));
    expect(r).toContain('## Page 1 - Top\n');
    expect(r).toContain('intro\n\n### Mid heading\n\nmore');
  });
});

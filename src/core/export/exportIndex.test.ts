import {buildExportIndex} from './exportIndex';

const T0 = new Date(2026, 10, 14, 15, 2).getTime();
const OLD = new Date(2026, 10, 10, 14, 32).getTime();
const pdf = {
  dir: '/E/Pro/Project_5/pages',
  scale: 1,
  maxMb: 5,
  parts: [
    {
      file: 'Project_5_2026-11-10_1432_part1_p1-37.pdf',
      part: 1,
      start0: 0,
      pages: Array(37).fill('x@1'),
      at: OLD,
    },
    {
      file: 'Project_5_2026-11-14_1502_part2_p38-40.pdf',
      part: 2,
      start0: 37,
      pages: Array(3).fill('x@1'),
      at: T0 + 5000,
    },
  ],
};

describe('buildExportIndex', () => {
  const md = buildExportIndex(
    [{path: '/N/Pro/Project_5.note', pdf}],
    '/E',
    T0,
    ['/E/Pro/Project_5/pages/Project_5_2026-11-10_1432_part2_p38-39.pdf'],
    T0 + 9000,
  );
  it('lists what changed in the last export, and what it replaced', () => {
    expect(md).toContain('## Changed in the last export (2026-11-14 15:02)');
    expect(md).toContain(
      '- `Pro/Project_5/pages/Project_5_2026-11-14_1502_part2_p38-40.pdf` — Project_5, pages 38-40',
    );
    expect(md).not.toContain(
      '- `Pro/Project_5/pages/Project_5_2026-11-10_1432_part1_p1-37.pdf`',
    );
    expect(md).toContain('### Replaced (now outdated)');
    expect(md).toContain(
      '- `Pro/Project_5/pages/Project_5_2026-11-10_1432_part2_p38-39.pdf`',
    );
  });
  it('starts with the instructions for Copilot', () => {
    expect(
      md.startsWith(
        '# Export index — for Copilot\n\n## Instructions for Microsoft Copilot\n\n1. Use this index',
      ),
    ).toBe(true);
    expect(md).toContain('5. Do not create another complete transcript.');
    expect(md).toContain('Pages folder: `Pro/Project_5/pages/`');
  });
  it('lists every current part with its pages and date', () => {
    expect(md).toContain('### Project_5 — Pro/Project_5 — 40 pages');
    expect(md).toContain(
      '| `Project_5_2026-11-10_1432_part1_p1-37.pdf` | 1-37 | 2026-11-10 14:32 |',
    );
  });
  it('says when nothing changed', () => {
    expect(
      buildExportIndex(
        [{path: '/N/Pro/Project_5.note', pdf}],
        '/E',
        T0 + 60_000,
        [],
        T0 + 70_000,
      ),
    ).toContain('Nothing: every page was unchanged.');
  });
});

describe('buildExportIndex with page images (v0.3.9)', () => {
  const png = {
    dir: '/E/Pro/Project_5/pages',
    scale: 1,
    white: true,
    pages: [
      {file: 'Project_5_p001.png', key: 'a', at: OLD},
      {file: 'Project_5_p002.png', key: 'b', at: T0 + 1000},
    ],
  };
  const md = buildExportIndex(
    [{path: '/N/Pro/Project_5.note', png}],
    '/E',
    T0,
    [],
    T0 + 9000,
    [
      {
        from: '/E/Pro/Project_5/pages/Project_5_p002.png',
        to: '/E/Pro/Project_5/pages/Project_5_p003.png',
      },
    ],
  );
  it('lists the changed page images and the renamed ones', () => {
    expect(md).toContain(
      '- `Pro/Project_5/pages/Project_5_p002.png` — Project_5, page 2',
    );
    expect(md).not.toContain('- `Pro/Project_5/pages/Project_5_p001.png`');
    expect(md).toContain(
      '- `Pro/Project_5/pages/Project_5_p002.png` → `Pro/Project_5/pages/Project_5_p003.png`',
    );
  });
  it('describes the notebook folder', () => {
    expect(md).toContain('### Project_5 — Pro/Project_5 — 2 pages');
    expect(md).toContain('2 page images');
  });
});

describe('buildExportIndex with text files (v0.5.1)', () => {
  it('lists each notebook text files and the rewritten transcripts first', () => {
    const md = buildExportIndex(
      [
        {
          path: '/N/Pro/Project_5.note',
          texts: [
            '/E/Pro/Project_5/Project_5_Mistral.md',
            '/E/Pro/Project_5/Project_5_SupernoteOCR.txt',
          ],
        },
      ],
      '/E',
      T0,
      [],
      T0 + 9000,
      [],
      ['/E/Pro/Project_5/Project_5_Mistral.md'],
    );
    expect(md).toContain('### Project_5 — Pro/Project_5');
    expect(md).toContain(
      'Text: `Project_5_Mistral.md`, `Project_5_SupernoteOCR.txt`',
    );
    expect(md).toContain(
      '- `Pro/Project_5/Project_5_Mistral.md` — transcript rewritten (a page changed)',
    );
    expect(md).toContain("Open the notebook's `_Mistral.md` transcript first.");
  });
});

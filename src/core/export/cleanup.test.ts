import {makeNameParser, planCleanup, type FoundFile} from './cleanup';

const parse = makeNameParser('{note}_{datetime}');
const file = (name: string, dir = '/E'): FoundFile => ({
  dir,
  name,
  parsed: parse(name)!,
});
const names = (fs: FoundFile[]): string[] =>
  fs.map(f => `${f.dir}/${f.name}`).sort();

describe('makeNameParser', () => {
  it('reads note, date, time, suffix and format', () => {
    expect(parse('Réunion_2026-11-10_1432.pdf')).toMatchObject({
      when: '2026-11-10_1432',
      n: 1,
      ext: 'pdf',
      stem: 'Réunion_2026-11-10_1432',
    });
    expect(parse('Réunion_2026-11-10_1432 (2).txt')).toMatchObject({
      n: 2,
      ext: 'txt',
      stem: 'Réunion_2026-11-10_1432 (2)',
    });
    expect(parse('Réunion_2026-11-10_1432_p03.png')).toMatchObject({
      ext: 'png',
      page0: 2,
      stem: 'Réunion_2026-11-10_1432',
    });
  });
  it('gives the same identity to the same note only', () => {
    expect(parse('A_B_2026-11-10_1432.pdf')!.identity).toBe(
      parse('A_B_2026-11-12_0900.pdf')!.identity,
    );
    expect(parse('A_2026-11-10_1432.pdf')!.identity).not.toBe(
      parse('B_2026-11-10_1432.pdf')!.identity,
    );
  });
  it('tells a partial export from a full one', () => {
    expect(parse('A_p3-5_2026-11-10_1432.pdf')!.identity).not.toBe(
      parse('A_2026-11-12_0900.pdf')!.identity,
    );
    expect(parse('A_p3-5_2026-11-10_1432.pdf')!.identity).toBe(
      parse('A_p3-5_2026-11-12_0900.pdf')!.identity,
    );
  });
  it('ignores names that do not follow the template', () => {
    expect(parse('Mon export.pdf')).toBeNull();
    expect(parse('README_COPILOT.md')).toBeNull();
    expect(parse('Réunion_2026-11-10_1432.docx')).toBeNull();
  });
  it('reads a template with {pages}, with and without pages', () => {
    const p = makeNameParser('{note}_{pages}_{date}');
    expect(p('A_p3-5_2026-11-10.pdf')!.identity).not.toBe(
      p('A_2026-11-10.pdf')!.identity,
    );
    expect(p('A_2026-11-10.pdf')).toMatchObject({when: '2026-11-10_'});
  });
});

describe('planCleanup', () => {
  it('keeps only the newest export of each note and format, whatever its pages', () => {
    const fs = [
      file('A_2026-11-10_1432.pdf'),
      file('A_2026-11-12_0900.pdf'),
      file('A_2026-11-11_0800.pdf'),
      file('B_2026-11-01_0000.pdf'),
    ];
    expect(names(planCleanup(fs))).toEqual([
      '/E/A_2026-11-10_1432.pdf',
      '/E/A_2026-11-11_0800.pdf',
    ]);
  });
  it('treats the parts of a split PDF as one export', () => {
    expect(parse('A_2026-11-10_1432_part2_p38-90.pdf')).toMatchObject({
      ext: 'pdf',
      stem: 'A_2026-11-10_1432',
      when: '2026-11-10_1432',
    });
    const fs = [
      file('A_2026-11-10_1432_part1_p1-37.pdf'),
      file('A_2026-11-10_1432_part2_p38-90.pdf'),
      file('A_2026-11-12_0900.pdf'),
    ];
    expect(names(planCleanup(fs))).toEqual([
      '/E/A_2026-11-10_1432_part1_p1-37.pdf',
      '/E/A_2026-11-10_1432_part2_p38-90.pdf',
    ]);
    const newer = [
      file('A_2026-11-10_1432.pdf'),
      file('A_2026-11-12_0900_part1_p1-37.pdf'),
      file('A_2026-11-12_0900_part2_p38.pdf'),
    ];
    expect(names(planCleanup(newer))).toEqual(['/E/A_2026-11-10_1432.pdf']);
  });
  it('treats a PNG set as one export', () => {
    const fs = [
      file('A_2026-11-10_1432_p01.png'),
      file('A_2026-11-10_1432_p02.png'),
      file('A_2026-11-12_0900_p01.png'),
    ];
    expect(names(planCleanup(fs))).toEqual([
      '/E/A_2026-11-10_1432_p01.png',
      '/E/A_2026-11-10_1432_p02.png',
    ]);
  });
  it('never mixes formats, folders or page ranges; (2) is newer within a minute', () => {
    const fs = [
      file('A_2026-11-10_1432.txt'),
      file('A_2026-11-10_1432 (2).txt'),
      file('A_2026-11-10_1432.pdf'),
      file('A_2026-11-09_1432.pdf', '/E/Pro'),
      file('A_p5_2026-11-01_1000.pdf'),
    ];
    expect(names(planCleanup(fs))).toEqual(['/E/A_2026-11-10_1432.txt']);
  });
});

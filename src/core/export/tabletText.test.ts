import {mdToTabletText, tabletTextPath} from './tabletText';

describe('a transcript as text for the tablet (1.12.3)', () => {
  it('drops the YAML and the Markdown marks, keeps the text', () => {
    const md = [
      '---',
      'title: "Recording 2026-12-04 11:09"',
      '---',
      '',
      '# Recording 2026-12-04 11:09',
      '',
      '> Recorded 2026-12-04 11:09 · 15:37',
      '',
      '## 00:03 · Speaker 1',
      '',
      '**Hello** [ESBO 11](<../x.md#p18>) and [[A_Mistral|A]].',
      '',
    ].join('\n');
    expect(mdToTabletText(md)).toBe(
      [
        'RECORDING 2026-12-04 11:09',
        '',
        'Recorded 2026-12-04 11:09 · 15:37',
        '',
        '== 00:03 · Speaker 1 ==',
        '',
        'Hello ESBO 11 and A.',
        '',
      ].join('\n'),
    );
    expect(tabletTextPath('/N/Audio/x_Voxtral.md')).toBe(
      '/N/Audio/x_Voxtral.txt',
    );
  });
});

it('keeps spoken text with < and >', () => {
  expect(mdToTabletText('# T\n\nx < 5 and y > 3\n')).toBe(
    'T\n\nx < 5 and y > 3\n',
  );
});

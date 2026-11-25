import {pageTypedText} from './typedText';

const box = (text: string, top: number, type = 500) => ({
  type,
  textBox: {
    textContentFull: text,
    textRect: {left: 0, right: 100, top, bottom: top + 20},
  },
});

describe('pageTypedText', () => {
  it('reads text boxes top to bottom', () => {
    expect(
      pageTypedText([
        box('second', 300),
        box('Réunion Projet', 10, 501),
        {type: 0},
      ]),
    ).toEqual(['Réunion Projet', 'second']);
  });

  it('reads a converted heading and keeps a duplicate once', () => {
    const title = {
      type: 100,
      title: {textContentFull: 'Réunion  Projet', Y: 5},
    };
    expect(pageTypedText([title, box('réunion projet', 8)])).toEqual([
      'Réunion Projet',
    ]);
  });

  it('ignores ink-only headings, empty boxes and other elements', () => {
    expect(
      pageTypedText([
        {type: 100, title: {controlTrailNums: [1]}},
        box('  ', 0),
        {type: 200},
        null,
      ]),
    ).toEqual([]);
  });

  it('keeps line breaks inside a box', () => {
    expect(pageTypedText([box('a\r\n  b \n\n', 0)])).toEqual(['a\nb']);
  });
});

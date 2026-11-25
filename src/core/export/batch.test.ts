import {exportUnits, noteStatus, sanitizeLog} from './batch';

describe('noteStatus', () => {
  it('is new without a record', () => {
    expect(noteStatus(undefined, '0:100', 5)).toBe('new');
  });
  it('compares signatures when both exist, whatever the dates', () => {
    expect(noteStatus({sig: '0:100;1:200', at: 10}, '0:100;1:200', 99)).toBe(
      'same',
    );
    expect(noteStatus({sig: '0:100;1:200', at: 10}, '0:100;1:300', 5)).toBe(
      'changed',
    );
    expect(noteStatus({sig: '0:100', at: 10}, '0:100;1:300', 5)).toBe(
      'changed',
    );
  });
  it('falls back on the file date without a signature', () => {
    expect(noteStatus({sig: '', at: 10}, '0:100', 11)).toBe('changed');
    expect(noteStatus({sig: '0:100', at: 10}, '', 9)).toBe('same');
  });
});

describe('sanitizeLog', () => {
  it('keeps valid records only', () => {
    expect(
      sanitizeLog({
        '/a.note': {sig: 'x', at: 1},
        '/b.note': {sig: 2},
        '/c.note': null,
      }),
    ).toEqual({'/a.note': {sig: 'x', at: 1}});
    expect(sanitizeLog('nope')).toEqual({});
    const pdf = {
      dir: '/E',
      scale: 1,
      maxMb: 5,
      parts: [
        {file: 'a.pdf', part: 1, start0: 0, pages: ['x@1'], at: 2},
        {file: 3},
      ],
    };
    expect(
      sanitizeLog({'/a.note': {sig: 'x', at: 1, pdf}})['/a.note'].pdf?.parts,
    ).toEqual([{file: 'a.pdf', part: 1, start0: 0, pages: ['x@1'], at: 2}]);
  });
});

describe('exportUnits', () => {
  const s = {png: false, mistralMd: true};
  it('counts the reading, the renders and Mistral, plus one', () => {
    expect(exportUnits(s, 10)).toBe(21);
    expect(exportUnits({...s, png: true}, 10)).toBe(31);
  });
  it('counts only the reading for a private note', () => {
    expect(exportUnits(s, 10, true)).toBe(11);
  });
});

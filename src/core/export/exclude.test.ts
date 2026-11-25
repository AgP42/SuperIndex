import {isExcluded, newAndModified, toggleExclusion} from './exclude';

describe('exclusions', () => {
  const ex = ['/N/Perso/Brouillons', '/N/Pro/Old.note'];
  it('covers a folder and everything under it, and single notes', () => {
    expect(isExcluded('/N/Perso/Brouillons/a.note', ex)).toBe(true);
    expect(isExcluded('/N/Perso/Brouillons2/a.note', ex)).toBe(false);
    expect(isExcluded('/N/Pro/Old.note', ex)).toBe(true);
    expect(isExcluded('/N/Pro/New.note', ex)).toBe(false);
  });
  it('toggles: a folder absorbs the entries inside it', () => {
    expect(toggleExclusion('/N/Pro', ex)).toEqual([
      '/N/Perso/Brouillons',
      '/N/Pro',
    ]);
    expect(toggleExclusion('/N/Pro/Old.note', ex)).toEqual([
      '/N/Perso/Brouillons',
    ]);
    expect(toggleExclusion('/N/Perso/Brouillons/a.note', ex)).toEqual(ex);
  });
  it('keeps new and changed notes that are not excluded', () => {
    const notes = [
      {path: '/N/Pro/New.note', status: 'new' as const},
      {path: '/N/Pro/Old.note', status: 'changed' as const},
      {path: '/N/Pro/Same.note', status: 'same' as const},
    ];
    expect(newAndModified(notes, ex).map(n => n.path)).toEqual([
      '/N/Pro/New.note',
    ]);
  });
});

import {summarizeCache} from './cacheSummary';

describe('summarizeCache (1.13)', () => {
  const price = (m: string): number | undefined =>
    m === 'medium' ? 0.005 : m === 'ocr' ? 0.004 : undefined;

  it('counts a page saved again once, blanks for free', () => {
    const r = summarizeCache(
      {
        pages: {
          'P1@100|medium': {md: 'a', at: 1},
          'P1@200|medium': {md: 'a', at: 5}, // re-saved: same reading
          'P2@100|medium': {md: 'B', at: 2, orig: 'b'},
          'P3@100|medium': {md: '', at: 3},
          'P4@100|ocr': {md: 'd', at: 4},
        },
      },
      price,
    );
    expect(r).toMatchObject({
      pagesRead: 4,
      textPages: 3,
      corrected: 1,
      lastAt: 5,
      redoLeft: null,
    });
    expect(r.eur).toBeCloseTo(0.014);
  });

  it('an unpriced model: no cost; a redo: what is left', () => {
    const r = summarizeCache(
      {pages: {'P1@1|custom': {md: 'a', at: 1}}, redo: {ids: ['P1']}},
      price,
    );
    expect(r.eur).toBeNull();
    expect(r.redoLeft).toBe(1);
    expect(summarizeCache({pages: {}, redo: {}}, price).redoLeft).toBe('all');
  });
});

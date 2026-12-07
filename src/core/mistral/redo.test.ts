import {closeRedo, idOf, inRedo, openRedo, redoDone, redoFailed} from './redo';

describe('redo (1.13)', () => {
  const pages = {
    'P1@100|m': {md: 'a', at: 1},
    'P2@100|m': {md: 'b', at: 1, orig: 'B'}, // corrected by hand
    'P3@100|m': {md: 'c', at: 1},
  };
  const keys = ['P1@100', 'P2@100', 'P3@100'];

  it('takes every page but the corrected ones, unless asked', () => {
    expect(openRedo({at: 1}, keys, pages).ids).toEqual(['P1', 'P3']);
    expect(openRedo({at: 1, corrected: true}, keys, pages).ids).toEqual([
      'P1',
      'P2',
      'P3',
    ]);
  });

  it('forgets a page deleted since, keeps a page saved again', () => {
    const r = openRedo({at: 1, ids: ['P1', 'P9']}, ['P1@200', ''], pages);
    expect(r.ids).toEqual(['P1']);
    expect(inRedo(r, 'P1@300')).toBe(true);
    expect(inRedo(r, '')).toBe(false);
  });

  it('after a Stop, only the pages not read yet are left', () => {
    const r = openRedo({at: 1}, keys, pages);
    redoDone(r, 'P1@100');
    const back = JSON.parse(JSON.stringify(r));
    expect(back.ids).toEqual(['P3']);
    redoDone(back, 'P3@100');
    expect(closeRedo(back)).toBeUndefined();
    expect(closeRedo({at: 1})).toEqual({at: 1}); // not settled yet
    expect(idOf('P1@100')).toBe('P1');
  });

  it('a page corrected under an older key stays out', () => {
    const r = openRedo({at: 1}, ['P2@200'], {
      'P2@100|m': {md: 'B', at: 1, orig: 'b'},
    });
    expect(r.ids).toEqual([]);
    // written on since: read fresh, the old correction no longer counts
    const r2 = openRedo({at: 1}, ['P2@300'], {
      'P2@100|m': {md: 'B', at: 1, orig: 'b'},
      'P2@300|m': {md: 'new', at: 9},
    });
    expect(r2.ids).toEqual(['P2']);
  });

  it('a page that fails is tried twice, then left with its reading', () => {
    const r = openRedo({at: 1}, keys, pages);
    redoFailed(r, 'P1@100');
    expect(r.ids).toEqual(['P1', 'P3']);
    redoFailed(r, 'P1@100');
    expect(r.ids).toEqual(['P3']);
    expect(r.tries).toEqual({});
  });
});

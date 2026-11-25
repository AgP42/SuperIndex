import {
  pagePngName,
  planPngs,
  previousImage,
  type PngManifest,
} from './pngPlan';

const name = (p: number): string => pagePngName('N', p, 3);
const NOW = {dir: '/E/N', scale: 1, white: true};
const man = (keys: string[]): PngManifest => ({
  ...NOW,
  pages: keys.map((key, p) => ({file: name(p), key, at: 1})),
});
const disk = (...files: string[]): Set<string> => new Set(files);

describe('pagePngName', () => {
  it('pads to 3 digits at least', () => {
    expect(pagePngName('Réunion', 11, 40)).toBe('Réunion_p012.png');
    expect(pagePngName('R', 0, 1200)).toBe('R_p0001.png');
  });
});

describe('planPngs', () => {
  it('first export: renders everything', () => {
    expect(planPngs(undefined, ['a', 'b'], NOW, name, disk())).toEqual({
      keep: [],
      moves: [],
      render: [0, 1],
      remove: [],
    });
  });

  it('unchanged pages keep their files; an edited page is rendered', () => {
    const old = man(['a', 'b', 'c']);
    const plan = planPngs(
      old,
      ['a', 'b2', 'c'],
      NOW,
      name,
      disk(name(0), name(1), name(2)),
    );
    expect(plan).toEqual({keep: [0, 2], moves: [], render: [1], remove: []});
  });

  it('a page inserted at the front: the others are renamed, not rendered', () => {
    const old = man(['a', 'b']);
    const plan = planPngs(
      old,
      ['new', 'a', 'b'],
      NOW,
      name,
      disk(name(0), name(1)),
    );
    expect(plan.render).toEqual([0]);
    expect(plan.moves).toEqual([
      {page: 1, from: 'N_p001.png', to: 'N_p002.png'},
      {page: 2, from: 'N_p002.png', to: 'N_p003.png'},
    ]);
    expect(plan.remove).toEqual([]);
  });

  it('a deleted page: the files after it move up, the last file goes', () => {
    const old = man(['a', 'b', 'c']);
    const plan = planPngs(
      old,
      ['a', 'c'],
      NOW,
      name,
      disk(name(0), name(1), name(2)),
    );
    expect(plan.keep).toEqual([0]);
    expect(plan.moves).toEqual([
      {page: 1, from: 'N_p003.png', to: 'N_p002.png'},
    ]);
    expect(plan.remove).toEqual([]); // N_p002 is overwritten by the move; N_p003 was moved
    const plan2 = planPngs(
      old,
      ['a', 'b'],
      NOW,
      name,
      disk(name(0), name(1), name(2)),
    );
    expect(plan2.remove).toEqual(['N_p003.png']);
  });

  it('a changed quality or a missing file renders again', () => {
    const old = man(['a', 'b']);
    expect(
      planPngs(
        old,
        ['a', 'b'],
        {...NOW, scale: 2},
        name,
        disk(name(0), name(1)),
      ).render,
    ).toEqual([0, 1]);
    expect(planPngs(old, ['a', 'b'], NOW, name, disk(name(0))).render).toEqual([
      1,
    ]);
  });

  it('a page without a key is always rendered', () => {
    expect(
      planPngs(man(['', 'b']), ['', 'b'], NOW, name, disk(name(0), name(1)))
        .render,
    ).toEqual([0]);
  });
});

describe('previousImage (1.4.1)', () => {
  const NOW = {dir: '/E/pages', scale: 1, white: true};
  const old: PngManifest = {
    ...NOW,
    pages: [
      {file: 'N_p001.png', key: 'P1@10', at: 1000},
      {file: 'N_p002.png', key: 'P2@20', at: 1000},
    ],
  };
  const nm = (p: number): string => `N_p00${p + 1}.png`;
  it('finds the same page saved at a new place', () => {
    expect(previousImage(old, ['P1@10', 'P2@99'], 1, nm, NOW, 900)).toEqual({
      file: 'N_p002.png',
      key: 'P2@20',
    });
  });
  it('nothing for an unchanged page, another page, or a page moved', () => {
    expect(previousImage(old, ['P1@10', 'P2@20'], 1, nm, NOW, 900)).toBeNull();
    expect(previousImage(old, ['P1@10', 'P9@1'], 1, nm, NOW, 900)).toBeNull();
    expect(previousImage(old, ['P2@99', 'P1@10'], 0, nm, NOW, 900)).toBeNull();
    expect(previousImage(undefined, ['P1@11'], 0, nm, NOW, 900)).toBeNull();
    expect(previousImage(old, ['', ''], 0, nm, NOW, 900)).toBeNull();
  });
  it('never an image written after the record (an export stopped after it)', () => {
    expect(
      previousImage(old, ['P1@10', 'P2@99'], 1, nm, NOW, 1000 + 60_000),
    ).toBeNull();
    expect(
      previousImage(old, ['P1@10', 'P2@99'], 1, nm, NOW, undefined),
    ).toBeNull();
    expect(previousImage(old, ['P1@10', 'P2@99'], 1, nm, NOW, 0)).toBeNull();
  });
  it('never from another folder or other settings', () => {
    const moved = {...NOW, dir: '/F/pages'};
    expect(
      previousImage(old, ['P1@10', 'P2@99'], 1, nm, moved, 900),
    ).toBeNull();
    const x2 = {...NOW, scale: 2};
    expect(previousImage(old, ['P1@10', 'P2@99'], 1, nm, x2, 900)).toBeNull();
  });
});

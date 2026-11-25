import {groupParts, groupStem} from './group';

const f = (name: string, seconds: number | null, dir = '/mic/TX_MIC001') => ({
  path: `${dir}/${name}`,
  name,
  size: 1,
  mtime: 0,
  seconds,
});

describe('groupParts', () => {
  it('joins the 30-minute parts of one meeting, three at most', () => {
    const g = groupParts([
      f('TX01_MIC001_20261119_143001.wav', 1800),
      f('TX01_MIC001_20261119_140001.wav', 1800),
      f('TX01_MIC001_20261119_150001.wav', 1800),
      f('TX01_MIC001_20261119_153001.wav', 600),
    ]);
    expect(g.map(x => x.files.length)).toEqual([3, 1]);
    expect(g[0].seconds).toBe(5400);
    expect(groupStem(g[0])).toBe('2026-11-19_1400');
  });
  it('joins parts in different folders, as the DJI Mic stores them', () => {
    const g = groupParts([
      f('TX01_MIC051_20261119_142701_edit.wav', 1800, '/mic/TX_MIC051'),
      f('TX01_MIC052_20261119_145701_edit.wav', 120, '/mic/TX_MIC052'),
    ]);
    expect(g.map(x => x.files.length)).toEqual([2]);
    expect(g[0].seconds).toBe(1920);
  });
  it('keeps apart a gap, another transmitter, or an unknown length', () => {
    const g = groupParts([
      f('TX01_MIC001_20261119_140001.wav', 1800),
      f('TX01_MIC001_20261119_150001.wav', 1800),
      f('TX02_MIC001_20261119_153001.wav', 600),
      f('rec_20261120_090000.m4a', null),
      f('rec_20261120_093000.m4a', null),
    ]);
    expect(g.map(x => x.files.length)).toEqual([1, 1, 1, 1, 1]);
  });
});

import {isCopyState, mergeCopyState} from './copyState';

describe('mergeCopyState', () => {
  it('brings back what the backup knew, this install winning, then checks', () => {
    const backup = {
      copied: {'/a': {size: 1, mtime: 1}, '/b': {size: 2, mtime: 2}},
      denied: {'/z': {size: 1, mtime: 1}},
      cardId: 'old',
    };
    const local = {copied: {'/b': {size: 3, mtime: 3}}, cardId: 'new'};
    expect(mergeCopyState(backup, local)).toEqual({
      copied: {'/a': {size: 1, mtime: 1}, '/b': {size: 3, mtime: 3}},
      denied: {},
      cardId: 'new',
      verifyNext: true,
    });
  });

  it('restores everything after a reinstall, to be checked first', () => {
    const backup = {copied: {'/a': {size: 1, mtime: 1}}, cardId: 'x'};
    expect(mergeCopyState(backup, {})).toEqual({
      ...backup,
      denied: {},
      verifyNext: true,
    });
  });

  it('recognizes a copy state', () => {
    expect(isCopyState({copied: {}})).toBe(true);
    expect(isCopyState({copied: null})).toBe(false);
    expect(isCopyState(null)).toBe(false);
  });
});

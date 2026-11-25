import {fnv} from './hash';

describe('fnv', () => {
  it('is FNV-1a 32 bit (file names depend on it)', () => {
    expect(fnv('')).toBe('811c9dc5');
    expect(fnv('a')).toBe('e40c292c');
  });
});

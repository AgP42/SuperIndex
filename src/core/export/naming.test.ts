import {partStem} from './naming';

describe('partStem', () => {
  it('names a part with its number and first-last note pages', () => {
    expect(partStem('A_2026-11-14_1200', 1, [0, 1, 2, 36])).toBe(
      'A_2026-11-14_1200_part1_p1-37',
    );
    expect(partStem('A_2026-11-14_1200', 3, [99])).toBe(
      'A_2026-11-14_1200_part3_p100',
    );
  });
});

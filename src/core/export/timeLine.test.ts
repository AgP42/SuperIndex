import {timeLine} from './timeLine';

const T = 1_000_000;

describe('timeLine', () => {
  it('shows the time spent while nothing is estimated', () => {
    expect(timeLine({leftS: null, leftAt: 0, since: T}, T + 42_000)).toBe(
      '42 s elapsed',
    );
    expect(timeLine({leftS: null, leftAt: 0, since: 0}, T)).toBe('Starting…');
  });
  it('counts down between two estimates', () => {
    expect(
      timeLine({leftS: 600, leftAt: T, since: T - 60_000}, T + 120_000),
    ).toBe('~8 min left · 3 min elapsed');
  });
  it('says almost done once the estimate is spent', () => {
    expect(timeLine({leftS: 10, leftAt: T, since: T}, T + 30_000)).toBe(
      'almost done · 30 s elapsed',
    );
  });
  it('writes hours', () => {
    expect(timeLine({leftS: 3900, leftAt: T, since: T}, T + 1000)).toBe(
      '~1 h 05 left · 1 s elapsed',
    );
  });
});

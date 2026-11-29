import {
  pageIdTime,
  pageKeyTime,
  parseDateFilter,
  recordingTime,
  stampOf,
} from './pageDate';

describe('page dates (1.11)', () => {
  it('reads the creation time in a page id', () => {
    const t = pageIdTime('P20261121142036123');
    expect(stampOf(t as number)).toBe('2026-11-21 14:20');
    expect(stampOf(pageKeyTime('P20261121142036@4567') as number)).toBe(
      '2026-11-21 14:20',
    );
    expect(pageIdTime('Pxyz')).toBeNull();
    expect(
      stampOf(recordingTime('/a/2026-11-19_1427_Voxtral.md') as number),
    ).toBe('2026-11-19 14:27');
  });

  it('reads d: filters', () => {
    const now = new Date(2026, 10, 29, 10, 0);
    const day = (y: number, m: number, d: number) =>
      new Date(y, m - 1, d).getTime();
    expect(parseDateFilter('2026-11-21', now)).toEqual({
      from: day(2026, 11, 21),
      to: day(2026, 11, 22),
    });
    expect(parseDateFilter('21/11', now)).toEqual({
      from: day(2026, 11, 21),
      to: day(2026, 11, 22),
    });
    expect(parseDateFilter('2026-11', now)).toEqual({
      from: day(2026, 11, 1),
      to: day(2026, 12, 1),
    });
    expect(parseDateFilter('2026-11-01..2026-11-15', now)).toEqual({
      from: day(2026, 11, 1),
      to: day(2026, 11, 16),
    });
    expect(parseDateFilter('today', now)).toEqual({
      from: day(2026, 11, 29),
      to: day(2026, 11, 30),
    });
    expect(parseDateFilter('week', now)?.from).toBe(day(2026, 11, 23));
    expect(parseDateFilter('31/02', now)).toBeNull();
    expect(parseDateFilter('budget', now)).toBeNull();
  });

  it('counts calendar days when the clocks change', () => {
    const r = parseDateFilter('2026-10-25') as {from: number; to: number};
    expect(new Date(r.to).getDate()).toBe(26);
    expect(new Date(r.to).getHours()).toBe(0);
  });
});

// Pure (1.11): when a page was created. The tablet names every page
// "P" + its creation time, local, to the second ("P20261121142036…"), and
// keeps that id when the page moves: every page has it, old ones too.

export const pageIdTime = (id: string | undefined): number | null => {
  const m = /^P(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(id ?? '');
  if (m === null) {
    return null;
  }
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  return Number.isNaN(d.getTime()) || +m[1] < 2015 ? null : d.getTime();
};

const p2 = (n: number): string => String(n).padStart(2, '0');

// "2026-11-21 14:20"
export const stampOf = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(
    d.getHours(),
  )}:${p2(d.getMinutes())}`;
};

// A page key ("PAGEID@rev") → its creation time.
export const pageKeyTime = (key: string): number | null =>
  pageIdTime(key.slice(0, Math.max(0, key.indexOf('@'))) || key);

// A recording's transcript ("…/2026-11-19_1427_Voxtral.md") → its start.
export const recordingTime = (path: string): number | null => {
  const m = /(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})_Voxtral\.md$/.exec(path);
  return m === null
    ? null
    : new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
};

// "d:" in a search: a day, a month, a year, a range, or a word, as
// [from, to) in ms. null when it is not a date.
export const parseDateFilter = (
  v: string,
  now = new Date(),
): {from: number; to: number} | null => {
  const t = v.trim().toLowerCase();
  const day = (y: number, m: number, d: number): Date | null => {
    const x = new Date(y, m - 1, d);
    return x.getFullYear() === y && x.getMonth() === m - 1 && x.getDate() === d
      ? x
      : null;
  };
  // days counted on the calendar (a day is 23 or 25 h when the clocks change)
  const at = (shift: number): number =>
    new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + shift,
    ).getTime();
  const days = (d: Date): {from: number; to: number} => ({
    from: d.getTime(),
    to: new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime(),
  });
  if (t === 'today' || t === "aujourd'hui") {
    return {from: at(0), to: at(1)};
  }
  if (t === 'yesterday' || t === 'hier') {
    return {from: at(-1), to: at(0)};
  }
  if (t === 'week' || t === 'semaine') {
    return {from: at(-6), to: at(1)};
  }
  if (t === 'month' || t === 'mois') {
    return {from: at(-29), to: at(1)};
  }
  const range = /^(.+?)\.\.(.+)$/.exec(t);
  if (range !== null) {
    const a = parseDateFilter(range[1], now);
    const b = parseDateFilter(range[2], now);
    return a !== null && b !== null && a.from < b.to
      ? {from: a.from, to: b.to}
      : null;
  }
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m !== null) {
    const d = day(+m[1], +m[2], +m[3]);
    return d === null ? null : days(d);
  }
  m = /^(\d{1,2})[/.](\d{1,2})(?:[/.](\d{4}))?$/.exec(t); // 21/11, 21/11/2026
  if (m !== null) {
    const d = day(m[3] ? +m[3] : now.getFullYear(), +m[2], +m[1]);
    return d === null ? null : days(d);
  }
  m = /^(\d{4})-(\d{1,2})$/.exec(t); // a month
  if (m !== null && +m[2] >= 1 && +m[2] <= 12) {
    return {
      from: new Date(+m[1], +m[2] - 1, 1).getTime(),
      to: new Date(+m[1], +m[2], 1).getTime(),
    };
  }
  m = /^(\d{4})$/.exec(t); // a year
  if (m !== null) {
    return {
      from: new Date(+m[1], 0, 1).getTime(),
      to: new Date(+m[1] + 1, 0, 1).getTime(),
    };
  }
  return null;
};

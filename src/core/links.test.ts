import {matchCandidates, mdPageText, parseStamp, clipWords} from './links';

describe('links (audio ↔ note)', () => {
  it('parses the iso and fr stamps', () => {
    const iso = parseStamp('Réunion — 2026-11-25 14:32 — Bob');
    expect(iso).not.toBeNull();
    expect(new Date(iso!.ms).getHours()).toBe(14);
    expect(new Date(iso!.ms).getMinutes()).toBe(32);
    expect(parseStamp('2026-11-25T09:05')).not.toBeNull();
    const fr = parseStamp('dim. 25/11/2026 14:32');
    expect(fr).not.toBeNull();
    expect(new Date(fr!.ms).getMonth()).toBe(10); // November
    expect(new Date(fr!.ms).getDate()).toBe(25);
    expect(parseStamp('2026-13-40 99:99')).toBeNull();
    expect(parseStamp('see you tomorrow')).toBeNull();
    expect(parseStamp('2026-11-25')).toBeNull(); // no time: not a stamp
  });

  it('matches only notes stamped within the window, best first', () => {
    const start = new Date(2026, 10, 25, 14, 30).getTime();
    const notes = [
      {
        path: '/Note/A.note',
        pages: [
          {p: 0, text: '2026-11-25 14:20 — title'},
          {p: 1, text: 'suite'},
        ],
      },
      {
        path: '/Note/B.note',
        pages: [{p: 2, text: '2026-11-25 14:44 — other meeting'}],
      },
      {
        path: '/Note/C.note',
        pages: [{p: 0, text: '2026-11-24 14:30 — yesterday'}],
      },
      {path: '/Note/D.note', pages: [{p: 0, text: 'no stamp here'}]},
    ];
    const c = matchCandidates(start, notes, 15);
    expect(c.map(x => x.path)).toEqual(['/Note/A.note', '/Note/B.note']);
    expect(c[0].page).toBe(0);
    expect(c[0].deltaMin).toBeCloseTo(10, 1);
    expect(c[1].deltaMin).toBeCloseTo(14, 1);
    expect(matchCandidates(null, notes, 15)).toEqual([]);
    expect(matchCandidates(start, notes, 5)).toEqual([]); // A is 10 min away
  });

  it('keeps the closest stamp of a note', () => {
    const start = new Date(2026, 10, 25, 14, 30).getTime();
    const notes = [
      {
        path: '/Note/A.note',
        pages: [
          {p: 0, text: '2026-11-25 14:10'},
          {p: 3, text: '2026-11-25 14:28'},
        ],
      },
    ];
    const c = matchCandidates(start, notes, 15);
    expect(c.length).toBe(1);
    expect(c[0].page).toBe(3);
  });

  it('reads one page of a transcript .md', () => {
    const md = [
      '---',
      'title: "Réunion"',
      '---',
      '',
      '# Réunion',
      '',
      '## Page 1',
      '',
      'Participants: Alice, Bob',
      'Ordre du jour: budget',
      '',
      '## Page 2',
      '',
      'décisions…',
    ].join('\n');
    expect(mdPageText(md, 0)).toContain('Participants: Alice, Bob');
    expect(mdPageText(md, 0)).not.toContain('décisions');
    expect(mdPageText(md, 1)).toContain('décisions');
    expect(mdPageText('no pages at all', 0)).toBe('no pages at all');
  });

  it('clips long texts to a word budget', () => {
    const long = Array.from({length: 3000}, (_, i) => `w${i}`).join(' ');
    const c = clipWords(long, 1500);
    expect(c.split(' ').length).toBe(1501); // 1500 words + the ellipsis
    expect(c.endsWith('…')).toBe(true);
    expect(clipWords('short text', 1500)).toBe('short text');
  });
});

import {
  matchCandidates,
  mdPageText,
  parseStamp,
  clipWords,
  pickedPage,
  writtenCandidates,
} from './links';
import {pageIdTime} from './util/pageDate';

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

describe('a stamp written during the recording (1.12.2)', () => {
  it('counts, within the recording only', () => {
    // 4 Dec: a 51-min meeting from 12:09, the page stamped at 12:27
    const start = new Date(2026, 11, 4, 12, 9).getTime();
    const notes = [
      {path: '/n/Project_B.note', pages: [{p: 30, text: 'x 2026-12-04 12:27 y'}]},
    ];
    expect(matchCandidates(start, notes, 15)).toEqual([]);
    expect(matchCandidates(start, notes, 15, 51 * 60_000)).toHaveLength(1);
    expect(matchCandidates(start, notes, 15, 10 * 60_000)).toEqual([]);
  });

  it('a stamp near the start wins over one later in a long recording', () => {
    const start = new Date(2026, 11, 4, 9, 0).getTime();
    const notes = [
      {path: '/n/A.note', pages: [{p: 0, text: '2026-12-04 09:02'}]},
      {path: '/n/B.note', pages: [{p: 0, text: '2026-12-04 11:00'}]},
    ];
    const c = matchCandidates(start, notes, 15, 3 * 3600_000);
    expect(c.map(x => x.path)).toEqual(['/n/A.note']);
  });
});

describe('a note chosen by hand (1.13.3)', () => {
  const start = new Date(2026, 11, 7, 8, 31).getTime();
  const notes = [
    {
      path: '/n/A.note',
      ids: [
        {p: 0, id: 'P20261201100000abc'},
        {p: 4, id: 'P20261207083500abc'}, // during the recording
      ],
    },
    {path: '/n/B.note', ids: [{p: 2, id: 'P20261207150000abc'}]},
    {path: '/n/C.note', ids: [{p: 1, id: 'P20261206083100abc'}]}, // the day before
  ];
  it('offers the pages written that day, closest first', () => {
    const c = writtenCandidates(start, 12 * 60000, notes, pageIdTime);
    expect(c.map(x => [x.path, x.page])).toEqual([
      ['/n/A.note', 4],
      ['/n/B.note', 2],
    ]);
    expect(c[0].deltaMin).toBe(0);
    expect(c[0].pageId).toBe('P20261207083500abc');
    expect(writtenCandidates(null, 0, notes, pageIdTime)).toEqual([]);
  });
  it('a note picked by name: its page closest in time, else its last', () => {
    expect(pickedPage(start, 0, notes[0], pageIdTime).page).toBe(4);
    const noTime = {
      path: '/n/D.note',
      ids: [
        {p: 0, id: 'x'},
        {p: 3, id: 'y'},
      ],
    };
    expect(pickedPage(start, 0, noTime, pageIdTime).page).toBe(3);
    expect(
      pickedPage(start, 0, {path: '/n/E.note', ids: []}, pageIdTime).page,
    ).toBe(0);
  });
});

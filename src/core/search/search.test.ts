import {fold, isActive, parseQuery} from './query';
import {
  foldKeep,
  searchNames,
  searchText,
  snippet,
  type TextDoc,
} from './search';

const doc = (path: string, ...texts: string[]): TextDoc => ({
  path,
  pages: texts.map((text, p) => ({
    key: `id${p}@${p}`,
    p,
    text,
    folded: foldKeep(text),
  })),
});
const hitsOf = (q: string, docs: TextDoc[]): string[] =>
  searchText(parseQuery(q), docs).groups.flatMap(g =>
    g.hits.map(h => `${g.path}#${h.p}`),
  );

describe('parseQuery', () => {
  it('reads words, phrases, whole words, alternatives, negations and filters', () => {
    const q = parseQuery(
      'orion "Design Review" =SAP a|b !old n:Weekly f:"Team & Admin"',
    );
    expect(q.terms).toEqual([
      {alts: ['orion'], whole: false, neg: false},
      {alts: ['design review'], whole: false, neg: false},
      {alts: ['sap'], whole: true, neg: false},
      {alts: ['a', 'b'], whole: false, neg: false},
      {alts: ['old'], whole: false, neg: true},
    ]);
    expect(q.note).toEqual(['weekly']);
    expect(q.folder).toEqual(['team & admin']);
  });
  it('needs two characters', () => {
    expect(isActive(parseQuery('a'))).toBe(false);
    expect(isActive(parseQuery('ab'))).toBe(true);
    expect(isActive(parseQuery('!ab'))).toBe(false);
    expect(isActive(parseQuery('n:fa'))).toBe(true);
  });
  it('folds case and accents', () => {
    expect(fold('Réunion ÉTÉ')).toBe('reunion ete');
  });
});

describe('searchText', () => {
  const docs = [
    doc('/N/Pro/Weekly.note', 'Overall : ORION 11 et odo', 'Réunion avec Sam'),
    doc('/N/Pro/Project.note', 'ASAP planning', 'SAP migration ORION'),
  ];
  it('matches without case or accents', () => {
    expect(hitsOf('reunion', docs)).toEqual(['/N/Pro/Weekly.note#1']);
    expect(hitsOf('orion', docs)).toEqual([
      '/N/Pro/Project.note#1',
      '/N/Pro/Weekly.note#0',
    ]);
  });
  it('whole word, negation, alternatives, note filter', () => {
    expect(hitsOf('=sap', docs)).toEqual(['/N/Pro/Project.note#1']);
    expect(hitsOf('sap', docs)).toEqual([
      '/N/Pro/Project.note#0',
      '/N/Pro/Project.note#1',
    ]);
    expect(hitsOf('orion !sap', docs)).toEqual(['/N/Pro/Weekly.note#0']);
    expect(hitsOf('sam|asap', docs)).toEqual([
      '/N/Pro/Project.note#0',
      '/N/Pro/Weekly.note#1',
    ]);
    expect(hitsOf('orion n:week', docs)).toEqual(['/N/Pro/Weekly.note#0']);
  });
  it('stops at the limit and says so', () => {
    const many = [doc('/N/a.note', ...Array.from({length: 10}, () => 'orion'))];
    const r = searchText(parseQuery('orion'), many, 4);
    expect(r.total).toBe(10);
    expect(r.truncated).toBe(true);
    expect(r.groups[0].hits).toHaveLength(4);
  });
});

describe('snippet', () => {
  it('marks every match, keeping the original accents', () => {
    const t = 'La réunion ORION : orion et Réunion';
    const segs = snippet(parseQuery('reunion orion'), t, foldKeep(t));
    expect(segs.filter(s => s.hit).map(s => s.s)).toEqual([
      'réunion',
      'ORION',
      'orion',
      'Réunion',
    ]);
    expect(segs.map(s => s.s).join('')).toBe(t);
  });
  it('centres a far match and adds ellipses', () => {
    const t = `${'mot '.repeat(80)}ORION ${'fin '.repeat(80)}`;
    const segs = snippet(parseQuery('orion'), t, foldKeep(t));
    const s = segs.map(x => x.s).join('');
    expect(s.startsWith('… ')).toBe(true);
    expect(s.endsWith(' …')).toBe(true);
    expect(segs.some(x => x.hit && x.s === 'ORION')).toBe(true);
  });
});

describe('searchNames', () => {
  const rel = (p: string): string => p.replace(/^\/s\//, '');
  const names = [
    {path: '/s/Note/Pro/ORION Program', dir: true},
    {path: '/s/Note/Pro/ORION Program/kick-off.note', dir: false},
    {path: '/s/Note/Pro/ORION Program/ORION risques.note', dir: false},
    {path: '/s/Document/Specs ORION.pdf', dir: false},
  ];
  it('finds folders and files whose own name matches', () => {
    expect(
      searchNames(parseQuery('orion'), names, rel).map(n => n.path),
    ).toEqual([
      '/s/Note/Pro/ORION Program',
      '/s/Note/Pro/ORION Program/ORION risques.note',
      '/s/Document/Specs ORION.pdf',
    ]);
  });
  it('a term may match the folders once the name matches another', () => {
    expect(
      searchNames(parseQuery('program kick'), names, rel).map(n => n.path),
    ).toEqual(['/s/Note/Pro/ORION Program/kick-off.note']);
  });
  it('f: alone lists the files of the folder', () => {
    expect(
      searchNames(parseQuery('f:"orion program"'), names, rel).map(n => n.path),
    ).toEqual([
      '/s/Note/Pro/ORION Program/kick-off.note',
      '/s/Note/Pro/ORION Program/ORION risques.note',
    ]);
  });
});

describe('review fixes (v0.7)', () => {
  it('quoted alternatives are an OR', () => {
    const q = parseQuery('"a b"|"c d" e|f');
    expect(q.terms).toEqual([
      {alts: ['a b', 'c d'], whole: false, neg: false},
      {alts: ['e', 'f'], whole: false, neg: false},
    ]);
  });
});

describe('search by date (1.11)', () => {
  const {parseQuery} = require('./query');
  const {searchText, searchNames, foldKeep} = require('./search');
  const page = (key: string, p: number, text: string) => ({
    key,
    p,
    text,
    folded: foldKeep(text),
  });
  const docs = [
    {
      path: '/n/Weekly.note',
      pages: [
        page('P20261121142036@1', 0, 'budget review'),
        page('P20261122090000@2', 1, 'travel plan'),
      ],
    },
    {
      path: '/a/2026-11-21_1430_Voxtral.md',
      audio: true,
      pages: [page('x', 0, 'hello budget')],
    },
  ];
  it('lists the pages created that day, alone or with words', () => {
    const all = searchText(parseQuery('d:2026-11-21'), docs);
    expect(all.total).toBe(2);
    expect(all.groups[0].hits[0].snippet[0].s).toMatch(
      /^2026-11-2\d \d\d:\d\d · $/,
    );
    expect(searchText(parseQuery('d:2026-11-21 travel'), docs).total).toBe(0);
    expect(searchText(parseQuery('d:2026-11 travel'), docs).total).toBe(1);
    expect(
      searchNames(
        parseQuery('d:2026-11-21'),
        [{path: '/n/x', dir: false}],
        (x: string) => x,
      ),
    ).toEqual([]);
  });

  it('1.12: a page changed that day, with the reason', () => {
    const changed = [
      {
        path: '/n/ToDo.note',
        pages: [
          {
            ...page('P20261030132403@9', 1, 'update obsidian'),
            mod: new Date(2026, 10, 7, 9, 46).getTime(),
          },
        ],
      },
    ];
    const r = searchText(parseQuery('d:2026-11-07'), changed);
    expect(r.total).toBe(1);
    expect(r.groups[0].hits[0].snippet[0].s).toBe(
      'Last modified 2026-11-07 09:46 · ',
    );
    expect(
      searchText(parseQuery('d:2026-10-30'), changed).groups[0].hits[0]
        .snippet[0].s,
    ).toMatch(/^Created 2026-10-30 13:24 · $/);
  });
});

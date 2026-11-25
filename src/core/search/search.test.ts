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

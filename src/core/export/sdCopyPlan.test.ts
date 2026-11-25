import {adopted, ghostsOf, planSdCopy, sdTarget} from './sdCopyPlan';

const ROOT = '/storage/emulated/0';
const DEST = '/storage/1234-ABCD/SuperIndex-Notes';
const t = (p: string): string => sdTarget(p, ROOT, DEST);

describe('sdCopyPlan', () => {
  it('mirrors the internal path under the card folder', () => {
    expect(t('/storage/emulated/0/Note/Pro/A.note')).toBe(
      '/storage/1234-ABCD/SuperIndex-Notes/Note/Pro/A.note',
    );
  });

  const a = {path: `${ROOT}/Note/A.note`, size: 100, mtime: 5};
  const b = {path: `${ROOT}/Document/B.note`, size: 200, mtime: 7};

  it('copies everything the first time', () => {
    expect(planSdCopy([a, b], {}, () => undefined, t)).toEqual([a, b]);
  });

  it('skips unchanged notes still on the card', () => {
    const copied = {
      [a.path]: {size: 100, mtime: 5},
      [b.path]: {size: 200, mtime: 7},
    };
    const card = (p: string): number | undefined =>
      p === t(a.path) ? 100 : p === t(b.path) ? 200 : undefined;
    expect(planSdCopy([a, b], copied, card, t)).toEqual([]);
  });

  it('copies a modified note', () => {
    const copied = {[a.path]: {size: 100, mtime: 4}};
    expect(planSdCopy([a], copied, () => 100, t)).toEqual([a]);
  });

  it('copies again when the copy is missing or has another size', () => {
    const copied = {[a.path]: {size: 100, mtime: 5}};
    expect(planSdCopy([a], copied, () => undefined, t)).toEqual([a]);
    expect(planSdCopy([a], copied, () => 99, t)).toEqual([a]);
  });
});

describe('changedSince', () => {
  const {changedSince, isDenied} = require('./sdCopyPlan');
  const a = {path: '/x/a', size: 1, mtime: 1};
  const b = {path: '/x/b', size: 2, mtime: 2};
  it('keeps new and changed files, skips refused ones until they change', () => {
    expect(changedSince([a, b], {'/x/a': {size: 1, mtime: 1}})).toEqual([b]);
    expect(changedSince([a, b], {}, {'/x/b': {size: 2, mtime: 2}})).toEqual([
      a,
    ]);
    expect(changedSince([a, b], {}, {'/x/b': {size: 2, mtime: 1}})).toEqual([
      a,
      b,
    ]);
  });
  it('recognizes a refusal of the system', () => {
    expect(
      isDenied(
        'SecurityException: Plugin [x] is not allowed to access sdcard path outside whitelist: /storage/emulated/0/a.zip',
      ),
    ).toBe(true);
    expect(isDenied('EOFException: null')).toBe(false);
  });
});

describe('adopting what moved (1.2)', () => {
  const t = (p: string): string => `/card${p}`;
  const a = {path: '/E/x.md', size: 10, mtime: 1};
  const b = {path: '/N/y.note', size: 20, mtime: 1};
  const card = (p: string): number | undefined =>
    ({'/card/E/x.md': 10, '/card/N/y.note': 20}[p]);
  it('adopts a never-copied file already there, only where allowed', () => {
    const todo = planSdCopy([a, b], {}, card, t, p => p.startsWith('/E/'));
    expect(todo).toEqual([b]);
    expect(adopted([a, b], todo, {})).toEqual({
      '/E/x.md': {size: 10, mtime: 1},
    });
  });
  it('copies it when the size on the card differs', () => {
    expect(
      planSdCopy([{...a, size: 11}], {}, card, t, () => true),
    ).toHaveLength(1);
  });
});

describe('ghostsOf', () => {
  it('finds what is on neither the tablet nor the backup', () => {
    const copied = {
      '/i/a': {size: 1, mtime: 1}, // on the tablet
      '/i/b': {size: 1, mtime: 1}, // only on the backup: a stale copy
      '/i/c': {size: 1, mtime: 1}, // nowhere: a ghost
    };
    expect(ghostsOf(copied, new Set(['/i/a']), src => src === '/i/b')).toEqual([
      '/i/c',
    ]);
  });
});

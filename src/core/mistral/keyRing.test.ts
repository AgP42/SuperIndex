import {
  activeKey,
  EMPTY_RING,
  pickKey,
  putKey,
  readRing,
  removeKey,
  renameKey,
  viewOf,
} from './keyRing';

const K1 = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaa1111';
const K2 = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbb2222';

describe('keyRing', () => {
  it('takes the single key of an older plugin as "Main"', () => {
    const r = readRing(null, `${K1}\n`);
    expect(activeKey(r)).toEqual({name: 'Main', key: K1});
    expect(readRing(null, null)).toEqual(EMPTY_RING);
  });
  it('adds, names, switches and removes keys', () => {
    let r = putKey(EMPTY_RING, 1, 'Perso', K1)!;
    expect(r.active).toBe(1); // the first key saved is used
    r = putKey(r, 0, '  ', K2)!;
    expect(r.slots[0]?.name).toBe('Key 1');
    expect(r.active).toBe(1); // adding does not switch
    r = pickKey(r, 0);
    expect(activeKey(r)?.key).toBe(K2);
    expect(pickKey(r, 2)).toBe(r); // an empty slot cannot be used
    r = renameKey(r, 0, 'Pro');
    r = removeKey(r, 0);
    expect(activeKey(r)?.name).toBe('Perso'); // falls back to a saved one
    expect(putKey(r, 2, 'x', 'not a key')).toBeNull();
  });
  it('never takes a key, or a piece of it, as a name', () => {
    expect(putKey(EMPTY_RING, 0, K2, K1)?.slots[0]?.name).toBe('Key 1');
    expect(putKey(EMPTY_RING, 1, K1.slice(0, 12), K1)?.slots[1]?.name).toBe(
      'Key 2',
    );
    expect(putKey(EMPTY_RING, 0, 'Perso', K1)?.slots[0]?.name).toBe('Perso');
  });
  it('reads back what it saved, and shows only the end of a key', () => {
    const r = putKey(EMPTY_RING, 2, 'Crédits', K2)!;
    const back = readRing(JSON.parse(JSON.stringify(r)), K1);
    expect(back).toEqual(r);
    expect(viewOf(back).slots[2]).toEqual({name: 'Crédits', tail: '2222'});
    expect(JSON.stringify(viewOf(back))).not.toContain(K2);
  });
});

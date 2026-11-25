// 3. Mistral keys: a damaged file is never taken for "no key"; Start again
// only ever replaces a file that is really damaged (kept aside).
import {PRIV, setupDevice} from '../testing/fakeDevice';

const K1 = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaa1111';
const RING = `${PRIV}/mistral-keys.json`;
const ring = (key: string): string =>
  JSON.stringify({active: 0, slots: [{name: 'Perso', key}, null, null]});

describe('Mistral keys', () => {
  it('reads the ring and uses the key ticked', async () => {
    const dev = setupDevice();
    dev.write(RING, ring(K1));
    const m = require('../mistralNative');
    expect(await m.getApiKey()).toEqual({key: K1, source: 'Perso'});
  });

  it('a read that fails: no key now, and Start again leaves the file', async () => {
    const dev = setupDevice();
    dev.write(RING, ring(K1));
    dev.unreadable.add(RING);
    const m = require('../mistralNative');
    expect(await m.listKeys()).toBeNull();
    expect(await m.resetKeys()).toBe('not damaged');
    dev.unreadable.clear();
    expect(dev.read(RING)).toBe(ring(K1));
    expect((await m.getApiKey())?.key).toBe(K1);
  });

  it('a damaged file: an error, then Start again keeps it aside', async () => {
    const dev = setupDevice();
    dev.write(RING, '{"slots": [ {"name"');
    const m = require('../mistralNative');
    expect(await m.listKeys()).toBeNull(); // never "no key": nothing saved
    expect(await m.saveKey(1, 'Pro', K1)).toBe(false);
    expect(dev.read(RING)).toBe('{"slots": [ {"name"');
    expect(await m.resetKeys()).toBe('done');
    expect(dev.read(`${RING}.bad`)).toBe('{"slots": [ {"name"');
    expect(await m.saveKey(1, 'Pro', K1)).toBe(true);
    expect((await m.getApiKey())?.source).toBe('Pro');
  });

  it('never takes a key pasted in the name field', async () => {
    setupDevice();
    const m = require('../mistralNative');
    expect(await m.saveKey(0, K1, K1)).toBe(true);
    expect((await m.listKeys())?.slots[0]?.name).toBe('Key 1');
  });
});

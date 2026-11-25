// 4. The cache backup belongs to the install that made it: after a
// reinstall, the new (nearly empty) install must import it before it may
// write into it.
import {PRIV, setupDevice} from '../testing/fakeDevice';

const BAK = '/storage/emulated/0/MyStyle/Plugins/SuperIndex/backup';
const NOTE = '/storage/emulated/0/Note/a.note';
const cache = (pages: number): string =>
  JSON.stringify({
    path: NOTE,
    pages: Object.fromEntries(
      Array.from({length: pages}, (_, i) => [
        `P${i}@1|m`,
        {md: `page ${i}`, at: 1, p: i},
      ]),
    ),
  });

// A backup made by an install before (another install id).
const oldBackup = (dev: ReturnType<typeof setupDevice>): void => {
  dev.write(
    `${BAK}/backup.json`,
    JSON.stringify({at: 5, notes: 1, pages: 3, version: 2, owner: 'before'}),
  );
  dev.write(`${BAK}/transcripts/n1.json`, cache(3));
  dev.write(
    `${BAK}/exported.json`,
    JSON.stringify({[NOTE]: {sig: 's', at: 4}}),
  );
};

describe('cache backup after a reinstall', () => {
  it('refuses to write over the backup of the install before', async () => {
    const dev = setupDevice();
    oldBackup(dev);
    const b = require('../backup');
    expect((await b.needsImport())?.own).toBe(true);
    await expect(b.exportBackup()).rejects.toThrow('import it first');
    // untouched
    expect(dev.read(`${BAK}/exported.json`)).toContain(NOTE);
    expect(dev.read(`${BAK}/transcripts/n1.json`)).toBe(cache(3));
  });

  it('imports it, then may write into it', async () => {
    const dev = setupDevice();
    oldBackup(dev);
    const b = require('../backup');
    const r = await b.importBackup();
    expect(r.pages).toBe(3);
    // back in the plugin (under its own name for the note)
    expect(
      [...dev.files.keys()].some(k => k.startsWith(`${PRIV}/transcripts/`)),
    ).toBe(true);
    expect(await b.needsImport()).toBeNull();
    const info = await b.exportBackup();
    expect(info.pages).toBe(3);
    expect(dev.read(`${BAK}/transcripts/n1.json`)).toBeDefined();
  });

  it('its own backup: written as usual, nothing new is not rewritten', async () => {
    const dev = setupDevice();
    dev.write(`${PRIV}/transcripts/n1.json`, cache(2));
    const b = require('../backup');
    const first = await b.exportBackup();
    expect(first.changed).toBe(true);
    const at = dev.files.get(`${BAK}/backup.json`)!.mtime;
    const again = await b.exportBackup();
    expect(again.changed).toBe(false);
    expect(dev.files.get(`${BAK}/backup.json`)!.mtime).toBe(at);
  });
});

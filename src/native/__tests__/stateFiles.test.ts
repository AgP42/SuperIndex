// 1. State files: a read that fails is never taken for an empty file; a
// damaged one is kept aside and taken back from its backup copy.
import {PRIV, setupDevice} from '../testing/fakeDevice';

const BAK = '/storage/emulated/0/MyStyle/Plugins/SuperIndex/backup';

describe('readStateJson', () => {
  it('absent: null; unreadable: an error, never empty', async () => {
    const dev = setupDevice();
    const {readStateJson} = require('../fs');
    expect(await readStateJson(`${PRIV}/docs.json`)).toBeNull();
    dev.write(`${PRIV}/docs.json`, '{"a":1}');
    dev.unreadable.add(`${PRIV}/docs.json`);
    await expect(readStateJson(`${PRIV}/docs.json`)).rejects.toThrow(
      'could not read',
    );
  });

  it('damaged: kept as .bad, its backup copy taken and written back', async () => {
    const dev = setupDevice();
    const {readStateJson, stateBackup} = require('../fs');
    dev.write(`${PRIV}/exported.json`, '{"cut in the mid');
    dev.write(`${BAK}/exported.json`, '{"/n.note":{"sig":"s","at":1}}');
    const o = await readStateJson(
      `${PRIV}/exported.json`,
      stateBackup('exported.json'),
    );
    expect(o).toEqual({'/n.note': {sig: 's', at: 1}});
    expect(dev.read(`${PRIV}/exported.json.bad`)).toBe('{"cut in the mid');
    expect(dev.read(`${PRIV}/exported.json`)).toBe(
      '{"/n.note":{"sig":"s","at":1}}',
    );
  });

  it('the export memory: unreadable stops the export, never forgets it', async () => {
    const dev = setupDevice();
    dev.write(`${PRIV}/exported.json`, '{"/n.note":{"sig":"s","at":1}}');
    dev.unreadable.add(`${PRIV}/exported.json`);
    const {readExportLog} = require('../exportLog');
    await expect(readExportLog()).rejects.toThrow();
    dev.unreadable.clear();
    expect(Object.keys(await readExportLog())).toEqual(['/n.note']);
  });
});

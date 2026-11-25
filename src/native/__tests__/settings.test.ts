// 2. Settings: after a reinstall (or a damaged file) they come back from the
// backup, and nothing is exported until the user confirms them.
import {PRIV, setupDevice} from '../testing/fakeDevice';

const BAK = '/storage/emulated/0/MyStyle/Plugins/SuperIndex/backup';

describe('settings after a reinstall', () => {
  it('come back from the backup, blocked until confirmed', async () => {
    const dev = setupDevice();
    dev.write(
      `${BAK}/settings.json`,
      JSON.stringify({excluded: ['/storage/emulated/0/Note/Private']}),
    );
    const st = require('../settings');
    const s = await st.readSettings();
    expect(s.excluded).toEqual(['/storage/emulated/0/Note/Private']);
    expect(st.settingsBroken()).toBe(true); // nothing exported or copied
    // written back with the flag: a restart does not lift it
    expect(JSON.parse(dev.read(`${PRIV}/settings.json`)!).review).toBe(true);
    await st.confirmSettings();
    expect(st.settingsBroken()).toBe(false);
  });

  it('a first launch (no backup): the defaults, not blocked', async () => {
    setupDevice();
    const st = require('../settings');
    await st.readSettings();
    expect(st.settingsBroken()).toBe(false);
  });

  it('damaged: kept as .bad, the defaults held until confirmed', async () => {
    const dev = setupDevice();
    dev.write(`${PRIV}/settings.json`, '{"excluded": [');
    const st = require('../settings');
    const s = await st.readSettings();
    expect(s.excluded).toEqual([]);
    expect(st.settingsBroken()).toBe(true);
    expect(dev.read(`${PRIV}/settings.json.bad`)).toBe('{"excluded": [');
  });

  it('unreadable: in memory only, never written over', async () => {
    const dev = setupDevice();
    dev.write(`${PRIV}/settings.json`, '{"png": false}');
    dev.unreadable.add(`${PRIV}/settings.json`);
    const st = require('../settings');
    await st.readSettings();
    expect(st.settingsBroken()).toBe(true);
    await st.updateSettings({png: true});
    expect(dev.read(`${PRIV}/settings.json`)).toBe('{"png": false}');
  });
});

describe('backup folder names (1.4.2)', () => {
  it('a leading dot hides the folder on the tablet: allowed', () => {
    setupDevice();
    const {folderName} = require('../settings');
    expect(folderName('.Supernote-Backup', 'D')).toBe('.Supernote-Backup');
    expect(folderName('Supernote-Backup', 'D')).toBe('Supernote-Backup');
    // never only dots, a path, or nothing
    expect(folderName('.', 'D')).toBe('D');
    expect(folderName('..', 'D')).toBe('D');
    expect(folderName('../x', 'D')).toBe('D');
    expect(folderName('a/b', 'D')).toBe('D');
    expect(folderName('', 'D')).toBe('D');
  });
});

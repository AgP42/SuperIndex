// 1.7: one change package, completed by every change.
import {INTERNAL, setupDevice} from '../testing/fakeDevice';

const FULL = `${INTERNAL}/EXPORT/SuperIndex/EXPORT_FULL`;
const CH = `${INTERNAL}/EXPORT/SuperIndex/EXPORT_CHANGES`;

describe('the change package (1.7)', () => {
  it('copies the files, merges the same change saved again, follows the PC settings', async () => {
    const dev = setupDevice();
    const {DEFAULTS} = require('../settings');
    const pkg = require('../changePackage');
    const s = {...DEFAULTS};
    dev.write(`${FULL}/Notes/Pro/A/A_x_Voxtral.md`, 'v1');
    await pkg.addToPackage(
      s,
      'Recording updated',
      [`${FULL}/Notes/Pro/A/A_x_Voxtral.md`],
      [],
    );
    dev.write(`${FULL}/Notes/Pro/A/A_x_Voxtral.md`, 'v2');
    await pkg.addToPackage(
      s,
      'Recording updated',
      [`${FULL}/Notes/Pro/A/A_x_Voxtral.md`],
      [`${FULL}/Notes/Audio/x_Voxtral.md`],
    );
    expect(dev.read(`${CH}/Notes/Pro/A/A_x_Voxtral.md`)).toBe('v2');
    const p = JSON.parse(dev.read(`${CH}/.pending.json`) as string);
    expect(p.runs).toHaveLength(1);
    expect(p.runs[0].deleted).toEqual(['Notes/Audio/x_Voxtral.md']);
    // the PC settings saved later: the waiting .bat says them at once
    await pkg.refreshPackage({
      ...s,
      pcRoot: 'Notes/Pro',
      pcFolder: 'C:\\PC\\Notes',
    });
    const bat = dev.read(`${CH}/APPLY_CHANGES.bat`) as string;
    expect(bat).toContain('set "TARGET=C:\\PC\\Notes"');
    expect(bat).not.toContain('Notes\\Audio'); // outside Notes/Pro
  });
});

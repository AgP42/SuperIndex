// 1.11.2: a note moved to another folder leaves no export behind.
import {INTERNAL, PRIV, setupDevice} from '../testing/fakeDevice';

const FULL = `${INTERNAL}/EXPORT/SuperIndex/EXPORT_FULL`;
const OLD = `${INTERNAL}/Note/Pro/Projects/Project_A.note`;
const NEW = `${INTERNAL}/Note/Pro/Projects/Archive/Project_A.note`;
const oldDir = `${FULL}/Notes/Pro/Projects/Project_A`;
const newDir = `${FULL}/Notes/Pro/Projects/Archive/Project_A`;

const entry = (dir: string) => ({
  sig: 's',
  at: 1,
  texts: [`${dir}/Project_A_Mistral.md`],
  png: {
    dir: `${dir}/pages`,
    scale: 1,
    white: true,
    pages: [{file: 'Project_A_p001.png', key: 'P1@1', at: 1}],
  },
});

const setup = (log: Record<string, unknown>) => {
  const dev = setupDevice();
  const {DEFAULTS} = require('../settings');
  dev.write(`${PRIV}/exported.json`, JSON.stringify(log));
  return {dev, s: {...DEFAULTS}, gone: require('../goneNotes')};
};

describe('notes no longer on the tablet (1.11.2)', () => {
  it('removes the export of a moved note, keeps the one where it is now', async () => {
    const {dev, s, gone} = setup({[OLD]: entry(oldDir), [NEW]: entry(newDir)});
    dev.write(NEW, 'note');
    for (const d of [oldDir, newDir]) {
      dev.write(`${d}/Project_A_Mistral.md`, '# x');
      dev.write(`${d}/pages/Project_A_p001.png`, 'png');
    }
    const r = await gone.forgetGoneNotes(s);
    expect(r.names).toEqual(['Project_A']);
    expect(r.files).toEqual([
      `${oldDir}/Project_A_Mistral.md`,
      `${oldDir}/pages/Project_A_p001.png`,
    ]);
    expect(dev.read(`${oldDir}/Project_A_Mistral.md`)).toBeUndefined();
    expect(dev.read(`${oldDir}/pages/Project_A_p001.png`)).toBeUndefined();
    expect(dev.read(`${newDir}/Project_A_Mistral.md`)).toBe('# x');
    const log = JSON.parse(dev.read(`${PRIV}/exported.json`) as string);
    expect(Object.keys(log)).toEqual([NEW]);
    // the PC deletes it too
    const p = JSON.parse(
      dev.read(
        `${INTERNAL}/EXPORT/SuperIndex/EXPORT_CHANGES/.pending.json`,
      ) as string,
    );
    expect(p.runs[0].deleted).toEqual([
      'Notes/Pro/Projects/Project_A/Project_A_Mistral.md',
      'Notes/Pro/Projects/Project_A/pages/Project_A_p001.png',
    ]);
    // a backup imported later does not bring it back
    const {mergeExportLog} = require('../exportLog');
    expect(await mergeExportLog({[OLD]: entry(oldDir)})).toBe(0);
  });

  it('keeps a note whose export could not be deleted', async () => {
    const {dev, s, gone} = setup({[OLD]: entry(oldDir)});
    dev.write(`${INTERNAL}/Note/Other.note`, 'note');
    dev.write(`${oldDir}/Project_A_Mistral.md`, '# x');
    dev.native.deleteFile = async () => ({
      success: false,
      code: 'DELETE_FAILED',
    });
    expect((await gone.forgetGoneNotes(s)).names).toEqual([]);
    const log = JSON.parse(dev.read(`${PRIV}/exported.json`) as string);
    expect(Object.keys(log)).toEqual([OLD]);
  });

  it('believes no answer and not too many at once', async () => {
    const many: Record<string, unknown> = {};
    for (let i = 0; i < 8; i++) {
      many[`${INTERNAL}/Note/N${i}.note`] = entry(`${FULL}/Notes/N${i}`);
    }
    const {dev, s, gone} = setup(many);
    dev.write(`${INTERNAL}/Note/Other.note`, 'note'); // the root is seen
    expect((await gone.forgetGoneNotes(s)).names).toEqual([]);
    const log = JSON.parse(dev.read(`${PRIV}/exported.json`) as string);
    expect(Object.keys(log)).toHaveLength(8);
  });
});

// 5. SD card clean-up: only what the plugin copied, ghosts forgotten only
// from a whole listing of the card still there, every file checked on the
// tablet again before it moves, the bin emptied.
import {CARD, INTERNAL, PRIV, setupDevice} from '../testing/fakeDevice';

const ROOT = `${CARD}/SuperExport-Backup`; // the default backup folder
const A = `${INTERNAL}/Note/a.note`; // still on the tablet
const OLD = `${INTERNAL}/Note/old.note`; // deleted on the tablet
const GHOST = `${INTERNAL}/Note/ghost.note`; // gone from both sides
const OTHER = `${ROOT}/Note/other-tablet.note`; // never copied by this plugin

const setup = () => {
  const dev = setupDevice();
  dev.write(A, 'a');
  dev.write(`${ROOT}/Note/a.note`, 'a');
  dev.write(`${ROOT}/Note/old.note`, 'old');
  dev.write(OTHER, 'x');
  dev.write(`${ROOT}/.superexport-backup.json`, '{"id":"c1"}');
  const copied = {
    [A]: {size: 1, mtime: 1},
    [OLD]: {size: 3, mtime: 1},
    [GHOST]: {size: 5, mtime: 1},
  };
  dev.write(`${PRIV}/sdcopy.json`, JSON.stringify({copied, cardId: 'c1'}));
  return dev;
};
const memory = (dev: ReturnType<typeof setup>) =>
  Object.keys(JSON.parse(dev.read(`${PRIV}/sdcopy.json`)!).copied);

describe('SD card clean-up', () => {
  it('proposes only what the plugin copied and the tablet no longer has', async () => {
    const dev = setup();
    const sd = require('../sdCopy');
    const c = await sd.checkSdClean();
    expect(c.stale.map((x: {src: string}) => x.src)).toEqual([OLD]);
    // the ghost is forgotten (whole listing, card still there), nothing moved
    expect(memory(dev)).toEqual([A, OLD]);
    expect(dev.read(`${ROOT}/Note/old.note`)).toBe('old');
    expect(dev.read(OTHER)).toBe('x');
  });

  it('a card pulled out: an error, the memory untouched', async () => {
    const dev = setup();
    dev.cardIn = false;
    // the tablet still lists the card (pulled out during the check)
    dev.native.listStorageVolumes = async () => ({
      success: true,
      roots: [INTERNAL, CARD],
      appDirs: [],
      volumes: [],
    });
    const sd = require('../sdCopy');
    await expect(sd.checkSdClean()).rejects.toThrow();
    expect(memory(dev)).toEqual([A, OLD, GHOST]);
  });

  it('a file back on the tablet since the check stays where it is', async () => {
    const dev = setup();
    const sd = require('../sdCopy');
    const c = await sd.checkSdClean();
    dev.write(OLD, 'back'); // restored before "Move to the bin"
    const r = await sd.sdCleanToBin(c, () => undefined);
    expect(r).toEqual({moved: 0, failed: 0, kept: 1});
    expect(dev.read(`${ROOT}/Note/old.note`)).toBe('old');
  });

  it('moves to the bin, forgets it as copied, then empties the bin', async () => {
    const dev = setup();
    const sd = require('../sdCopy');
    const c = await sd.checkSdClean();
    const r = await sd.sdCleanToBin(c, () => undefined);
    expect(r).toEqual({moved: 1, failed: 0, kept: 0});
    expect(dev.read(`${ROOT}/Note/old.note`)).toBeUndefined();
    const inBin = [...dev.files.keys()].filter(k =>
      k.startsWith(`${ROOT}/_Deleted/`),
    );
    expect(inBin).toHaveLength(1);
    expect(inBin[0]).toMatch(/\/_Deleted\/[\d_-]+\/Note\/old\.note$/);
    expect(memory(dev)).toEqual([A]);
    expect((await sd.sdBinInfo())?.files).toBe(1);
    const e = await sd.emptySdBin(() => undefined);
    expect(e).toEqual({deleted: 1, failed: 0});
    expect((await sd.sdBinInfo())?.files).toBe(0);
    // what the tablet has and another tablet's files are untouched
    expect(dev.read(`${ROOT}/Note/a.note`)).toBe('a');
    expect(dev.read(OTHER)).toBe('x');
  });
});

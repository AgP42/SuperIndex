// 1.13: Settings → Manage transcripts → Notes: read a note again.
import {INTERNAL, PRIV, setupDevice} from '../testing/fakeDevice';

const NOTE = `${INTERNAL}/Note/Pro/Weekly.note`;

const setup = async () => {
  const dev = setupDevice();
  const {DEFAULTS} = require('../settings');
  const mn = require('../manageNotes');
  const mistral = require('../mistralNative');
  const flags = require('../redoFlags');
  const s = {...DEFAULTS, mistralMd: true};
  dev.write(NOTE, 'note');
  await mistral.writeTranscriptCache({
    path: NOTE,
    pages: {
      'P1@1|mistral-medium-latest': {md: 'a', at: 1},
      'P2@1|mistral-medium-latest': {md: 'B', at: 2, orig: 'b'},
    },
  });
  return {dev, s, mn, mistral, flags};
};

describe('Manage transcripts · notes (1.13)', () => {
  it('lists the note with its pages and cost', async () => {
    const {s, mn} = await setup();
    const rows = await mn.listNoteTranscripts(s);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: 'Weekly',
      state: 'tablet',
      pagesRead: 2,
      corrected: 1,
      redoLeft: null,
    });
    expect(mn.redoEstimate(s, rows[0], false).pages).toBe(1);
  });

  it('transcribe again: saved with the readings, marked for Do all, cancelled', async () => {
    const {s, mn, mistral, flags} = await setup();
    expect(await mn.requestRedo(s, NOTE, false)).toBe('ok');
    expect((await mistral.readTranscriptCache(NOTE)).redo).toMatchObject({
      at: expect.any(Number),
    });
    expect((await flags.readRedoFlags()).has(NOTE)).toBe(true);
    expect((await mn.listNoteTranscripts(s))[0].redoLeft).toBe('all');
    expect(await mn.requestRedo(s, NOTE, true)).toBe('already');
    expect(await mn.cancelRedo(NOTE)).toBe('ok');
    expect((await mistral.readTranscriptCache(NOTE)).redo).toBeUndefined();
    expect((await flags.readRedoFlags()).has(NOTE)).toBe(false);
    // the readings are untouched
    expect(
      Object.keys((await mistral.readTranscriptCache(NOTE)).pages),
    ).toHaveLength(2);
  });

  it('refuses a private note, a note gone, Mistral off', async () => {
    const {dev, s, mn} = await setup();
    expect(await mn.requestRedo({...s, excluded: [NOTE]}, NOTE, false)).toBe(
      'private',
    );
    expect(await mn.requestRedo({...s, mistralMd: false}, NOTE, false)).toBe(
      'no mistral',
    );
    dev.files.delete(NOTE);
    expect(await mn.requestRedo(s, NOTE, false)).toBe('gone');
    expect(dev.read(`${PRIV}/redo-notes.json`)).toBeUndefined();
  });

  describe('delete (1.13.2)', () => {
    const DIR = `${INTERNAL}/EXPORT/SuperIndex/EXPORT_FULL/Notes/Pro/Weekly`;
    const MD = `${DIR}/Weekly_Mistral.md`;
    const withExport = async () => {
      const x = await setup();
      x.dev.write(
        `${PRIV}/exported.json`,
        JSON.stringify({
          [NOTE]: {
            sig: 's',
            at: 1,
            texts: [MD],
            png: {
              dir: `${DIR}/pages`,
              scale: 1,
              white: true,
              pages: [{file: 'Weekly_p001.png', key: 'P1@1', at: 1}],
            },
          },
        }),
      );
      x.dev.write(MD, '# w');
      x.dev.write(`${DIR}/pages/Weekly_p001.png`, 'png');
      return x;
    };

    it('Delete: the export goes, the readings too, the whole note read again', async () => {
      const {dev, s, mn, mistral, flags} = await withExport();
      expect(await mn.deleteNoteTranscript(s, NOTE)).toBe('ok');
      expect(dev.read(MD)).toBeUndefined();
      expect(dev.read(`${DIR}/pages/Weekly_p001.png`)).toBeUndefined();
      const c = await mistral.readTranscriptCache(NOTE);
      expect(c.pages).toEqual({});
      expect(c).toMatchObject({fresh: true, redo: {corrected: true}});
      expect((await flags.readRedoFlags()).has(NOTE)).toBe(true);
      // never filled from another note's readings
      const ad = require('../adoptReadings');
      expect((await ad.adoptReadings(NOTE, ['P1@1'], [])).pages).toBe(0);
      const log = JSON.parse(dev.read(`${PRIV}/exported.json`) as string);
      expect(log[NOTE]).toBeUndefined();
    });

    it('Delete and exclude: private, nothing of its text left', async () => {
      const {dev, s, mn, mistral} = await withExport();
      const settings = require('../settings');
      expect(await mn.deleteAndExclude(s, NOTE)).toBe('ok');
      expect((await settings.readSettings()).excluded).toEqual([NOTE]);
      expect(dev.read(MD)).toBeUndefined();
      const f = await mistral.transcriptCacheFile(NOTE);
      expect(dev.read(f)).toBeUndefined();
      expect(
        [...dev.files.keys()].filter(k => k.includes('/transcripts/')),
      ).toEqual([]);
    });

    it('a note gone: its readings deleted; one on the tablet: kept', async () => {
      const {dev, mn, mistral} = await setup();
      expect(await mn.deleteGoneReadings(NOTE)).toBe('on tablet');
      dev.files.delete(NOTE);
      expect(await mn.deleteGoneReadings(NOTE)).toBe('ok');
      expect(
        Object.keys((await mistral.readTranscriptCache(NOTE)).pages),
      ).toHaveLength(0);
    });
  });
});

// 1.13: Settings → Manage transcripts → Recordings: the audio kept by the
// plugin, transcribe again, delete the audio only, the files no recording
// uses.
import {CARD, INTERNAL, PRIV, setupDevice} from '../testing/fakeDevice';

const AAC = `${CARD}/SuperIndex-Audio/2026-11`;

const rec = (stem: string, extra: object = {}) => ({
  id: `${INTERNAL}/DJI/${stem}.wav`,
  stem,
  sources: [
    {
      path: `${INTERNAL}/DJI/${stem}.wav`,
      name: `${stem}.wav`,
      size: 9,
      mtime: 1,
    },
  ],
  start: 1,
  seconds: 600,
  upload: `${AAC}/${stem}.aac`,
  kept: `${AAC}/${stem}.aac`,
  state: 'done',
  preparedAt: 1,
  ...extra,
});

const setup = (recs: Array<ReturnType<typeof rec>>) => {
  const dev = setupDevice();
  const {DEFAULTS} = require('../settings');
  const m = require('../audioManage');
  const store = require('../audioStore');
  dev.write(
    `${PRIV}/audio.json`,
    JSON.stringify({
      ignored: {},
      recs: Object.fromEntries(recs.map(r => [r.id, r])),
    }),
  );
  recs.forEach(r => dev.write(r.upload, 'aac'));
  return {dev, s: {...DEFAULTS}, m, store};
};

describe('Manage transcripts · recordings (1.13)', () => {
  it('lists each recording with its audio, and the audio no one uses', async () => {
    const {dev, m} = setup([
      rec('2026-11-19_0915', {silent: true}),
      rec('2026-11-20_1000', {deleted: true}),
    ]);
    dev.write(`${AAC}/old.aac`, 'aac');
    dev.write(`${INTERNAL}/DJI/2026-11-19_0915.wav`, 'wav'); // the mic's
    const d = await m.listStoredAudio();
    expect(
      d.recs.map((r: {stem: string; state: string}) => [r.stem, r.state]),
    ).toEqual([
      ['2026-11-19_0915', 'nothing heard'],
      ['2026-11-20_1000', 'deleted'],
    ]);
    expect(d.recs[0].audio).toBe(`${AAC}/2026-11-19_0915.aac`);
    expect(d.stray.map((x: {path: string}) => x.path)).toEqual([
      `${AAC}/old.aac`,
    ]);
    await expect(m.deleteStray(`${AAC}/2026-11-19_0915.aac`)).rejects.toThrow();
    await m.deleteStray(`${AAC}/old.aac`);
    expect(dev.read(`${AAC}/old.aac`)).toBeUndefined();
  });

  it('transcribe again: a recording where nothing was heard goes back to Do all', async () => {
    const {s, m} = setup([rec('2026-11-19_0915', {silent: true})]);
    await m.transcribeAgain(s, '2026-11-19_0915');
    const audio = require('../audio');
    expect(
      (await audio.preparedRecs()).map((r: {stem: string}) => r.stem),
    ).toEqual(['2026-11-19_0915']);
  });

  it('transcribe again refuses when the audio is gone', async () => {
    const {dev, s, m} = setup([rec('2026-11-19_0915', {deleted: true})]);
    dev.files.delete(`${AAC}/2026-11-19_0915.aac`);
    await expect(m.transcribeAgain(s, '2026-11-19_0915')).rejects.toThrow(
      /gone/,
    );
  });

  it('delete the audio only: the transcript stays, the mic file too', async () => {
    const md = `${INTERNAL}/Note/Audio/2026-11-19_0915_Voxtral.txt`;
    const {dev, m, store} = setup([rec('2026-11-19_0915', {md})]);
    dev.write(md, 't');
    dev.write(`${INTERNAL}/DJI/2026-11-19_0915.wav`, 'wav');
    await m.deleteAudioOnly('2026-11-19_0915');
    expect(dev.read(`${AAC}/2026-11-19_0915.aac`)).toBeUndefined();
    expect(dev.read(md)).toBe('t');
    expect(dev.read(`${INTERNAL}/DJI/2026-11-19_0915.wav`)).toBe('wav');
    const r = Object.values((await store.readAudioState()).recs)[0] as {
      kept: string | null;
      state: string;
    };
    expect(r).toMatchObject({kept: null, state: 'done'});
  });
});

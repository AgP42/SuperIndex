// 1.6: a recording's transcript deleted from the reader, everywhere, and
// either never sent again, or transcribed again by the next Do all.
import {CARD, INTERNAL, PRIV, setupDevice} from '../testing/fakeDevice';

const setup = async (before17 = false) => {
  const dev = setupDevice();
  const {DEFAULTS} = require('../settings');
  const audio = require('../audio');
  const store = require('../audioStore');
  const {fullPath} = require('../mdRules');
  const s = {...DEFAULTS};
  const md = `${INTERNAL}/Note/Audio/2026-11-19_0915_Voxtral.md`;
  const aac = `${CARD}/SuperIndex-Audio/2026-11/2026-11-19_0915.aac`;
  const link = {note: `${INTERNAL}/Note/Pro/Weekly.note`, notePage: 2};
  const rec = {
    id: `${INTERNAL}/DJI/a.wav`,
    stem: '2026-11-19_0915',
    sources: [],
    start: 1,
    seconds: 1605,
    upload: aac,
    kept: aac,
    state: 'done',
    preparedAt: 1,
    md,
  };
  // 1.7: the copy sits next to its linked note (and its place is kept);
  // linked before 1.7 (no place kept): still in Notes/Audio
  const copy = before17
    ? audio.audioExportCopy(s, md)
    : audio.audioExportCopy(s, md, link);
  dev.write(
    `${PRIV}/audio.json`,
    JSON.stringify({
      ignored: {},
      recs: {[rec.id]: rec},
      links: {[rec.stem]: link},
      ...(before17 ? {} : {copies: {[rec.stem]: copy}}),
    }),
  );
  dev.write(md, '# t');
  dev.write(copy, '# t');
  dev.write(`${PRIV}/audiotext/${rec.stem}.json`, '{}');
  dev.write(await fullPath(md), '# t');
  dev.write(aac, 'aac');
  return {dev, s, audio, store, md, aac, rec, copy};
};

describe('deleteTranscript (1.6)', () => {
  it('deletes it everywhere and never sends it again', async () => {
    const {dev, s, audio, store, md, aac, rec, copy} = await setup();
    await audio.deleteTranscript(s, rec.stem, 'forever', true);
    expect(dev.read(md)).toBeUndefined();
    expect(dev.read(copy)).toBeUndefined();
    // the PC copy deletes it too: in the change package
    const pending = JSON.parse(
      dev.read(
        `${INTERNAL}/EXPORT/SuperIndex/EXPORT_CHANGES/.pending.json`,
      ) as string,
    );
    expect(pending.runs[0].deleted).toEqual([
      'Notes/Pro/Weekly/Weekly_2026-11-19_0915_Voxtral.md',
    ]);
    expect(
      dev.read(
        `${INTERNAL}/EXPORT/SuperIndex/EXPORT_CHANGES/APPLY_CHANGES.bat`,
      ),
    ).toContain('Weekly_2026-11-19_0915_Voxtral.md');
    expect(dev.read(`${PRIV}/audiotext/${rec.stem}.json`)).toBeUndefined();
    expect(dev.read(aac)).toBeUndefined();
    const st = await store.readAudioState();
    expect(st.recs[rec.id]).toMatchObject({state: 'done', deleted: true});
    expect(st.links).toEqual({});
    expect((await audio.preparedRecs()).length).toBe(0);
  });

  it('"again" keeps the audio and hands it to the next Do all', async () => {
    const {dev, s, audio, store, md, aac, rec} = await setup();
    await audio.deleteTranscript(s, rec.stem, 'again', true);
    expect(dev.read(md)).toBeUndefined();
    expect(dev.read(aac)).toBe('aac'); // kept, whatever was ticked
    const st = await store.readAudioState();
    expect(st.recs[rec.id].deleted).toBeUndefined();
    expect(
      (await audio.preparedRecs()).map((r: {stem: string}) => r.stem),
    ).toEqual([rec.stem]);
  });

  it('deletes the copy of a recording linked before 1.7 (in Notes/Audio)', async () => {
    const {dev, s, audio, rec, copy} = await setup(true);
    expect(copy).toContain('/Notes/Audio/2026-11-19_0915_Voxtral.md');
    await audio.deleteTranscript(s, rec.stem, 'forever');
    expect(dev.read(copy)).toBeUndefined();
  });
});

describe('forgetRecording (1.12.4)', () => {
  it('a transcribed one: transcript and audio gone, never brought back', async () => {
    const {dev, s, audio, store, md, aac, rec, copy} = await setup();
    await store.updateAudioState((a: {checks: Record<string, string>}) => {
      a.checks[rec.stem] = 'several';
    });
    await audio.forgetRecording(s, rec.stem);
    expect(dev.read(md)).toBeUndefined();
    expect(dev.read(copy)).toBeUndefined();
    expect(dev.read(aac)).toBeUndefined();
    const st = await store.readAudioState();
    expect(st.recs[rec.id]).toMatchObject({state: 'done', deleted: true});
    expect(st.checks).toEqual({});
    expect((await audio.findRecordings(s)).done).toEqual([]);
  });

  it('one not transcribed yet: its .aac goes, Do all never sends it', async () => {
    const {dev, s, audio, store, md, aac, rec} = await setup();
    dev.write(
      `${PRIV}/audio.json`,
      JSON.stringify({
        ignored: {},
        recs: {[rec.id]: {...rec, state: 'prepared', md: undefined}},
        checks: {[rec.stem]: 'none'},
      }),
    );
    dev.write(`${PRIV}/audioparts/${rec.stem}.json`, '{}');
    await audio.forgetRecording(s, rec.stem);
    expect(dev.read(aac)).toBeUndefined();
    expect(dev.read(`${PRIV}/audioparts/${rec.stem}.json`)).toBeUndefined();
    expect(dev.read(md)).toBe('# t'); // not its own: untouched
    expect((await audio.preparedRecs()).length).toBe(0);
    expect((await store.readAudioState()).checks).toEqual({});
  });
});

describe('audio state (1.12.4)', () => {
  it('keeps "No note" and the one-time pass through later writes', async () => {
    const {store, rec} = await setup();
    const {setAudioLink} = require('../noteLinks');
    await setAudioLink(rec.stem, null);
    await store.updateAudioState((a: {relinked?: boolean}) => {
      a.relinked = true;
    });
    await store.updateAudioState(() => undefined);
    const st = await store.readAudioState();
    expect(st.unlinked).toEqual({[rec.stem]: true});
    expect(st.relinked).toBe(true);
  });
});

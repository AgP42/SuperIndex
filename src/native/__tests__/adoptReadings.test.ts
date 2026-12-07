// 1.13.1: a note moved or renamed keeps what Mistral read of it.
import {INTERNAL, setupDevice} from '../testing/fakeDevice';

const OLD = `${INTERNAL}/Note/Pro/Project_A.note`;
const NEW = `${INTERNAL}/Note/Archive/Project_A.note`;
const M = 'mistral-medium-latest';

const setup = async () => {
  setupDevice();
  const mistral = require('../mistralNative');
  const ad = require('../adoptReadings');
  await mistral.writeTranscriptCache({
    path: OLD,
    pages: {
      [`P1@10|${M}`]: {md: 'one', at: 1},
      [`P2@10|${M}`]: {md: 'TWO', at: 2, orig: 'two', mod: 5},
      [`P3@10|${M}`]: {md: 'three', at: 3},
    },
    cut: {[`P4@10|${M}`]: 2},
  });
  return {mistral, ad};
};

describe('adoptReadings (1.13.1)', () => {
  it('takes the readings of the same pages, same ink, from the old place', async () => {
    const {mistral, ad} = await setup();
    // P3 written on since (another rev): read again, paid
    const r = await ad.adoptReadings(
      NEW,
      ['P1@10', 'P2@10', 'P3@99', 'P4@10', ''],
      [],
    );
    expect(r).toEqual({pages: 2, from: [OLD]});
    const c = await mistral.readTranscriptCache(NEW);
    expect(c.pages[`P2@10|${M}`]).toEqual({
      md: 'TWO',
      at: 2,
      orig: 'two',
      mod: 5,
      p: 1, // its page in this note
    });
    expect(c.pages[`P3@99|${M}`]).toBeUndefined();
    // P2's marks come with it; a page only cut twice there is not taken
    expect(c.cut).toBeUndefined();
    // the old place keeps them (nothing deleted)
    expect(
      Object.keys((await mistral.readTranscriptCache(OLD)).pages),
    ).toHaveLength(3);
    // nothing more to take the second time
    expect(await ad.adoptReadings(NEW, ['P1@10'], [])).toEqual({
      pages: 0,
      from: [],
    });
  });

  it('never reads a private note, never fills one', async () => {
    const {ad} = await setup();
    expect(await ad.adoptReadings(NEW, ['P1@10'], [OLD])).toEqual({
      pages: 0,
      from: [],
    });
    ad.forgetReadingsIndex();
    expect(
      await ad.adoptReadings(NEW, ['P1@10'], [`${INTERNAL}/Note/Archive`]),
    ).toEqual({pages: 0, from: []});
  });

  it('a copy read in the same run takes the readings written meanwhile', async () => {
    const {mistral, ad} = await setup();
    const COPY = `${INTERNAL}/Note/Pro/Copy.note`;
    const NEWP = `${INTERNAL}/Note/Pro/Fresh.note`;
    // the index is built (nothing for P9 yet)
    expect((await ad.adoptReadings(NEWP, ['P9@1'], [])).pages).toBe(0);
    // Mistral reads P9 for the note
    await mistral.writeTranscriptCache({
      path: NEWP,
      pages: {[`P9@1|${M}`]: {md: 'nine', at: 9}},
    });
    expect(await ad.adoptReadings(COPY, ['P9@1'], [])).toEqual({
      pages: 1,
      from: [NEWP],
    });
  });
});

// 1.5.4: a note linked to a recording, then made private, is never read
// again for the topics (rule 2: excluded notes are totally excluded).
import {INTERNAL, setupDevice} from '../testing/fakeDevice';

describe('notePageText (1.5.4)', () => {
  it('reads the linked page, and nothing once the note is private', async () => {
    const dev = setupDevice();
    const {DEFAULTS} = require('../settings');
    const {transcriptFile} = require('../reader');
    const {notePageText} = require('../noteLinks');
    const note = `${INTERNAL}/Note/Pro/Meeting.note`;
    const s = {...DEFAULTS};
    dev.write(transcriptFile(s, note), '## Page 1\n\nAgenda with Alice\n');
    expect(await notePageText(s, note, 0)).toContain('Alice');
    const priv = {...s, excluded: [`${INTERNAL}/Note/Pro`]};
    expect(await notePageText(priv, note, 0)).toBeNull();
  });
});

describe('links that follow their page (1.6)', () => {
  const setup = async () => {
    const dev = setupDevice();
    const {DEFAULTS} = require('../settings');
    const lt = require('../localText');
    const nl = require('../noteLinks');
    const store = require('../audioStore');
    const a = `${INTERNAL}/Note/Pro/Meeting.note`;
    const b = `${INTERNAL}/Note/Pro/Meeting avec Alex.note`;
    dev.write(a, 'ink');
    dev.write(b, 'ink');
    const page = (p: number, text: string) => ({text, at: 1, p});
    await lt.writeLocalText({
      path: a,
      private: false,
      pages: {'P1@10': page(45, '2026-11-25 14:30 Weekly, Alice and Karim')},
    });
    await lt.writeLocalText({path: b, private: false, pages: {}});
    return {dev, s: {...DEFAULTS}, lt, nl, store, a, b, page};
  };

  it('links the only stamped page by itself, then follows it to another note', async () => {
    const {s, lt, nl, store, a, b, page} = await setup();
    const start = new Date(2026, 10, 25, 14, 32).getTime();
    const l = await nl.linkByItself(s, 'rec1', start);
    expect(l).toMatchObject({note: a, notePage: 45, pageId: 'P1', auto: true});
    // the page goes to the other note, page 18 (its PAGEID stays)
    await lt.writeLocalText({path: a, private: false, pages: {}});
    await lt.writeLocalText({
      path: b,
      private: false,
      pages: {'P1@99': page(17, '2026-11-25 14:30 Weekly, Alice and Karim')},
    });
    expect(await nl.followLinks(s)).toEqual(['rec1']);
    expect(await nl.audioLink('rec1')).toMatchObject({note: b, notePage: 17});
    // gone everywhere: the link stays, the recording is to check
    await lt.writeLocalText({path: b, private: false, pages: {}});
    expect(await nl.followLinks(s)).toEqual([]);
    expect((await store.readAudioState()).checks).toEqual({rec1: 'lost'});
  });

  it('never links nor follows into a private note', async () => {
    const {s, nl, store} = await setup();
    const priv = {...s, excluded: [`${INTERNAL}/Note/Pro`]};
    const start = new Date(2026, 10, 25, 14, 32).getTime();
    expect(await nl.linkByItself(priv, 'rec2', start)).toBeNull();
    expect((await store.readAudioState()).checks).toEqual({rec2: 'none'});
  });
});

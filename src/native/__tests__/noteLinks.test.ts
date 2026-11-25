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

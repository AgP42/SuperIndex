// 1.7: a correction made in the reader is the same everywhere.
import {INTERNAL, setupDevice} from '../testing/fakeDevice';

describe('corrections in the reader (1.7)', () => {
  it('a note page: its .md, the page Mistral read, and the change package', async () => {
    const dev = setupDevice();
    const {DEFAULTS} = require('../settings');
    const {transcriptFile} = require('../reader');
    const mn = require('../mistralNative');
    const {editNoteSection} = require('../edits');
    const s = {...DEFAULTS};
    const note = `${INTERNAL}/Note/Pro/Weekly.note`;
    const md = transcriptFile(s, note);
    dev.write(
      md,
      '# Weekly\n\n## Page 1\n\n<!-- source-image: pages/Weekly_p001.png -->\n\n### Budget\n\nAlcie said\n\n## Page 2\n\nnext\n',
    );
    await mn.writeTranscriptCache({
      path: note,
      pages: {
        'P1@5|m': {md: '# Budget\n\nAlcie said', at: 1, p: 0},
        'P2@6|m': {md: 'next', at: 1, p: 1},
      },
    });
    const out = await editNoteSection(
      s,
      note,
      'Page 1',
      '### Budget\n\nAlice said',
    );
    expect(out).toContain(
      '<!-- source-image: pages/Weekly_p001.png -->\n\n### Budget\n\nAlice said\n\n## Page 2',
    );
    expect(dev.read(md)).toBe(out);
    // the page kept by the plugin, its heading back up two levels
    const c = await mn.readTranscriptCache(note);
    expect(c.pages['P1@5|m'].md).toBe('# Budget\n\nAlice said');
    expect(c.pages['P2@6|m'].md).toBe('next');
    const pending = JSON.parse(
      dev.read(
        `${INTERNAL}/EXPORT/SuperIndex/EXPORT_CHANGES/.pending.json`,
      ) as string,
    );
    expect(pending.runs[0].written).toEqual([
      'Notes/Pro/Weekly/Weekly_Mistral.md',
    ]);
    await expect(editNoteSection(s, note, '05:00', 'x')).rejects.toThrow(
      'only a page',
    );
  });
});

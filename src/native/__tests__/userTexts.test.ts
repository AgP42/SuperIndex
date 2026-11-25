// 1.5.3: the reference texts (glossaries, prompts) live in the plugin's private
// dir, cached in memory; the MyStyle copies move only via import/export.
import {PRIV, setupDevice} from '../testing/fakeDevice';

const MYSTYLE = '/storage/emulated/0/MyStyle/Plugins/SuperIndex';

describe('user texts (1.5.3)', () => {
  it('migrates the <= 1.5.2 MyStyle files into the private dir on first load', async () => {
    const dev = setupDevice();
    dev.write(`${MYSTYLE}/glossary.txt`, 'Alice\nBob\n');
    dev.write(`${MYSTYLE}/prompt.md`, 'my prompt\n');
    const ut = require('../userTexts');
    await ut.loadUserTexts();
    expect(dev.read(`${PRIV}/handwritten-glossary.txt`)).toBe('Alice\nBob\n');
    expect(dev.read(`${PRIV}/handwritten-prompt.md`)).toBe('my prompt\n');
    expect(await ut.getUserText(ut.USER_TEXTS.handwrittenGlossary)).toBe(
      'Alice\nBob\n',
    );
    expect(await ut.getUserText(ut.USER_TEXTS.audioGlossary)).toBe('');
  });

  it('keeps the private file as the reference; import/export move the MyStyle copy', async () => {
    const dev = setupDevice();
    const ut = require('../userTexts');
    await ut.loadUserTexts();
    await ut.setUserText(ut.USER_TEXTS.audioGlossary, 'Voxtral');
    expect(dev.read(`${PRIV}/audio-glossary.txt`)).toBe('Voxtral\n');
    expect(await ut.getUserText(ut.USER_TEXTS.audioGlossary)).toBe('Voxtral'); // cache
    expect(await ut.exportUserText(ut.USER_TEXTS.audioGlossary)).toBe(true);
    expect(dev.read(`${MYSTYLE}/audio-glossary.txt`)).toBe('Voxtral\n');
    // the PC edits the MyStyle copy; Import brings it back
    dev.write(`${MYSTYLE}/audio-glossary.txt`, 'Voxtral\nDJI\n');
    expect(await ut.importUserText(ut.USER_TEXTS.audioGlossary)).toBe(
      'imported',
    );
    expect(await ut.getUserText(ut.USER_TEXTS.audioGlossary)).toBe(
      'Voxtral\nDJI',
    );
    expect(dev.read(`${PRIV}/audio-glossary.txt`)).toBe('Voxtral\nDJI\n');
    expect(await ut.importUserText(ut.USER_TEXTS.audioGlossary)).toBe('same');
    expect(await ut.importUserText(ut.USER_TEXTS.audioPrompt)).toBe('missing');
  });

  it('notifies the listeners on save (and not after unsubscribe)', async () => {
    setupDevice();
    const ut = require('../userTexts');
    await ut.loadUserTexts();
    let n = 0;
    const unsub = ut.subscribeUserTexts(() => n++);
    await ut.setUserText(ut.USER_TEXTS.handwrittenPrompt, 'x');
    expect(n).toBe(1);
    unsub();
    await ut.setUserText(ut.USER_TEXTS.handwrittenPrompt, 'y');
    expect(n).toBe(1);
  });
});

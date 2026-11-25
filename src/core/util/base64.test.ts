import {utf8FromBytes} from './base64';

const utf8ToBytes = (s: string): Uint8Array =>
  new Uint8Array(Buffer.from(s, 'utf8'));

describe('utf8FromBytes', () => {
  it('decodes UTF-8 with accents + emoji', () => {
    for (const s of ['hello', 'é', '😀', 'Tu es précis 🙂 — bref!', '']) {
      expect(utf8FromBytes(utf8ToBytes(s))).toBe(s);
    }
  });
  it('skips a leading BOM', () => {
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8ToBytes('hi')]);
    expect(utf8FromBytes(withBom)).toBe('hi');
  });
});

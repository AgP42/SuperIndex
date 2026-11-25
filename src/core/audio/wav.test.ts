import {parseWavHeader} from './wav';

const header = (opts: {
  rate: number;
  ch: number;
  bits: number;
  tag: number;
  data: number;
  pad?: number;
}) => {
  const b = new Uint8Array(44 + (opts.pad ?? 0));
  const dv = new DataView(b.buffer);
  const put = (o: number, s: string) =>
    [...s].forEach((c, i) => (b[o + i] = c.charCodeAt(0)));
  put(0, 'RIFF');
  put(8, 'WAVE');
  let o = 12;
  if (opts.pad) {
    put(o, 'bext');
    dv.setUint32(o + 4, opts.pad - 8, true);
    o += opts.pad;
  }
  put(o, 'fmt ');
  dv.setUint32(o + 4, 16, true);
  dv.setUint16(o + 8, opts.tag, true);
  dv.setUint16(o + 10, opts.ch, true);
  dv.setUint32(o + 12, opts.rate, true);
  dv.setUint16(o + 22, opts.bits, true);
  put(o + 24, 'data');
  dv.setUint32(o + 28, opts.data, true);
  return b;
};

describe('parseWavHeader', () => {
  it('reads a header whose sound starts after 32 KB of metadata (DJI)', () => {
    const b = header({
      rate: 48000,
      ch: 1,
      bits: 32,
      tag: 3,
      data: 192000 * 60,
      pad: 32724,
    });
    expect(b.length).toBe(32768);
    expect(parseWavHeader(b, b.length + 192000 * 60)?.seconds).toBe(60);
  });
  it('reads a DJI float 48 kHz mono file', () => {
    const w = parseWavHeader(
      header({rate: 48000, ch: 1, bits: 32, tag: 3, data: 192000 * 1800}),
      44 + 192000 * 1800,
    );
    expect(w).toMatchObject({rate: 48000, channels: 1, bits: 32, float: true});
    expect(w?.seconds).toBe(1800);
  });
  it('skips other chunks and trusts the file size when the length is unknown', () => {
    const b = header({
      rate: 16000,
      ch: 2,
      bits: 16,
      tag: 1,
      data: 0xffffffff,
      pad: 32,
    });
    const w = parseWavHeader(b, b.length + 64000 * 10);
    expect(w?.dataOffset).toBe(b.length);
    expect(w?.seconds).toBe(10);
  });
  it('refuses something else', () => {
    expect(parseWavHeader(new Uint8Array(44), 44)).toBeNull();
  });
});

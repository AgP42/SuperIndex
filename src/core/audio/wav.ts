// Pure: a WAV file's header, from its first bytes (read with readFileRange).
// Enough to know a recording's length without reading it all.

export type WavInfo = {
  rate: number;
  channels: number;
  bits: number;
  float: boolean;
  dataOffset: number;
  dataLen: number; // bytes of sound
  seconds: number;
};

const u16 = (b: Uint8Array, o: number): number => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number): number =>
  (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const tag = (b: Uint8Array, o: number): string =>
  String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

// `head` = the file's first bytes (4 KB is plenty), `size` = the file size
// (a DJI file may say 0 or 0xFFFFFFFF for the data length).
export const parseWavHeader = (
  head: Uint8Array,
  size: number,
): WavInfo | null => {
  if (head.length < 12 || tag(head, 0) !== 'RIFF' || tag(head, 8) !== 'WAVE') {
    return null;
  }
  let o = 12;
  let fmt: {
    rate: number;
    channels: number;
    bits: number;
    float: boolean;
  } | null = null;
  while (o + 8 <= head.length) {
    const id = tag(head, o);
    const len = u32(head, o + 4);
    if (id === 'fmt ' && o + 8 + 16 <= head.length) {
      let fmtTag = u16(head, o + 8);
      if (fmtTag === 0xfffe && len >= 26 && o + 8 + 26 <= head.length) {
        fmtTag = u16(head, o + 8 + 24);
      }
      fmt = {
        channels: u16(head, o + 10),
        rate: u32(head, o + 12),
        bits: u16(head, o + 22),
        float: fmtTag === 3,
      };
    } else if (id === 'data') {
      if (fmt === null) {
        return null;
      }
      const dataOffset = o + 8;
      const dataLen =
        len === 0 || len === 0xffffffff || dataOffset + len > size
          ? Math.max(0, size - dataOffset)
          : len;
      const frame = fmt.channels * (fmt.bits / 8);
      return {
        ...fmt,
        dataOffset,
        dataLen,
        seconds: frame > 0 && fmt.rate > 0 ? dataLen / frame / fmt.rate : 0,
      };
    }
    o += 8 + len + (len % 2);
  }
  return null;
};

// Pure base64 decoder for binary bytes (PNG, .note blocks) —
// no Buffer (not in RN), no atob/btoa dependency.
const BASE64_TABLE =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

// Reverse lookup: char code → 6-bit value (-1 = not a base64 char).
const REV: number[] = (() => {
  const r = new Array(128).fill(-1);
  for (let i = 0; i < BASE64_TABLE.length; i++) {
    r[BASE64_TABLE.charCodeAt(i)] = i;
  }
  return r;
})();

// Decode standard base64 (padding and embedded whitespace tolerated;
// any other foreign character is skipped). Used for the RECOGNTEXT
// blocks stored inside .note files.
export const base64ToBytes = (b64: string): Uint8Array => {
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < b64.length; i++) {
    const v = b64.charCodeAt(i) < 128 ? REV[b64.charCodeAt(i)] : -1;
    if (v === -1) {
      continue; // '=', whitespace, or junk
    }
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
};

// UTF-8 decode bytes to a JS string (skips a leading BOM). Needed for
// settings.json, whose search history holds accents/emoji — the
// key-file's byte-wise ASCII decode would mangle those.
export const utf8FromBytes = (bytes: Uint8Array): string => {
  let out = '';
  let i = 0;
  const n = bytes.length;
  if (n >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    i = 3;
  }
  while (i < n) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if (b0 < 0xe0) {
      const b1 = bytes[i++] & 0x3f;
      out += String.fromCharCode(((b0 & 0x1f) << 6) | b1);
    } else if (b0 < 0xf0) {
      const b1 = bytes[i++] & 0x3f;
      const b2 = bytes[i++] & 0x3f;
      out += String.fromCharCode(((b0 & 0x0f) << 12) | (b1 << 6) | b2);
    } else {
      const b1 = bytes[i++] & 0x3f;
      const b2 = bytes[i++] & 0x3f;
      const b3 = bytes[i++] & 0x3f;
      const cp = (((b0 & 0x07) << 18) | (b1 << 12) | (b2 << 6) | b3) - 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
};

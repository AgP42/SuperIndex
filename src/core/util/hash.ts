// Pure: FNV-1a of a string, 8 hex digits. Names the plugin's files per note
// or document (transcript cache, the tablet's reading, full .md copies):
// never change it, or every file kept so far would be lost.
export const fnv = (s: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
};

// Pure: the Mistral API keys (1.3.8): up to 3, each with the user's own name,
// one in use. Kept only in the plugin's private folder (never in MyStyle,
// never in a backup).
import {parseKeyFile} from './transcribe';

export const KEY_SLOTS = 3;

export type KeySlot = {name: string; key: string};
export type KeyRing = {active: number; slots: Array<KeySlot | null>};

export const EMPTY_RING: KeyRing = {
  active: 0,
  slots: Array(KEY_SLOTS).fill(null),
};

// A name is shown and written in the journal: never a key pasted in the
// wrong field, nor a piece of the key.
const cleanName = (n: unknown, i: number, key = ''): string => {
  const t = typeof n === 'string' ? n.trim().slice(0, 24) : '';
  const unsafe = parseKeyFile(t) !== null || (t.length >= 8 && key.includes(t));
  return t !== '' && !unsafe ? t : `Key ${i + 1}`;
};

// The ring as saved; an older plugin's single key (mistral-key.txt) becomes
// the first one, "Main".
export const readRing = (json: unknown, oldKeyFile: string | null): KeyRing => {
  const o = json as {active?: unknown; slots?: unknown} | null;
  const slots: Array<KeySlot | null> = Array(KEY_SLOTS).fill(null);
  if (o !== null && typeof o === 'object' && Array.isArray(o.slots)) {
    o.slots.slice(0, KEY_SLOTS).forEach((x: unknown, i: number) => {
      const s = x as {name?: unknown; key?: unknown} | null;
      const k =
        s !== null && typeof s === 'object'
          ? parseKeyFile(String(s.key ?? ''))
          : null;
      slots[i] = k !== null ? {name: cleanName(s?.name, i, k), key: k} : null;
    });
  } else {
    const k = oldKeyFile !== null ? parseKeyFile(oldKeyFile) : null;
    if (k !== null) {
      slots[0] = {name: 'Main', key: k};
    }
  }
  const a = typeof o?.active === 'number' ? Math.floor(o.active) : 0;
  return {active: fixActive(slots, a), slots};
};

// The key in use: the chosen one, else the first saved.
const fixActive = (slots: Array<KeySlot | null>, a: number): number => {
  if (a >= 0 && a < KEY_SLOTS && slots[a] !== null) {
    return a;
  }
  const first = slots.findIndex(x => x !== null);
  return first >= 0 ? first : 0;
};

export const activeKey = (r: KeyRing): KeySlot | null =>
  r.slots[r.active] ?? null;

export const putKey = (
  r: KeyRing,
  i: number,
  name: string,
  raw: string,
): KeyRing | null => {
  const k = parseKeyFile(raw);
  if (k === null || i < 0 || i >= KEY_SLOTS) {
    return null;
  }
  const slots = [...r.slots];
  const wasEmpty = r.slots.every(x => x === null);
  slots[i] = {name: cleanName(name, i, k), key: k};
  return {active: wasEmpty ? i : fixActive(slots, r.active), slots};
};

export const renameKey = (r: KeyRing, i: number, name: string): KeyRing => {
  const cur = r.slots[i];
  if (!cur) {
    return r;
  }
  const slots = [...r.slots];
  slots[i] = {...cur, name: cleanName(name, i, cur.key)};
  return {...r, slots};
};

export const removeKey = (r: KeyRing, i: number): KeyRing => {
  const slots = [...r.slots];
  slots[i] = null;
  return {active: fixActive(slots, r.active), slots};
};

export const pickKey = (r: KeyRing, i: number): KeyRing =>
  r.slots[i] ? {...r, active: i} : r;

// What a screen may show of the ring: names and the last 4 characters.
export type KeyView = {
  active: number;
  slots: Array<{name: string; tail: string} | null>;
};
export const viewOf = (r: KeyRing): KeyView => ({
  active: r.active,
  slots: r.slots.map(x => (x ? {name: x.name, tail: x.key.slice(-4)} : null)),
});

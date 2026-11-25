// 1.5.3: the user's reference texts — glossaries and prompts. The files of
// REFERENCE live in the plugin's PRIVATE dir (like settings.json: not visible
// over USB): read once into memory at init, never re-read per request, so one
// export always runs with one version of them. The same names in
// MyStyle/Plugins/SuperIndex/ are the PC copies, moved only by the explicit
// Export / Import buttons of the settings.
//
// Names, harmonized by transcript kind: handwritten-* for the notes, audio-*
// for the recordings. Formats by use: a glossary is .txt (one term per line —
// Markdown would be sent to the model as terms), a prompt is .md (structured
// text the model reads natively).
import {pluginDir, readTextFileUtf8, writeTextAtomic} from './fs';
import {USER_DIR} from './settings';

export const USER_TEXTS = {
  handwrittenGlossary: 'handwritten-glossary.txt',
  handwrittenPrompt: 'handwritten-prompt.md',
  audioGlossary: 'audio-glossary.txt',
  audioPrompt: 'audio-prompt.md',
} as const;
export type UserTextName = (typeof USER_TEXTS)[keyof typeof USER_TEXTS];
export const USER_TEXT_NAMES = Object.values(USER_TEXTS) as UserTextName[];

// The <= 1.5.2 names in MyStyle, migrated once into the private dir.
const LEGACY_MYSTYLE: Record<UserTextName, string> = {
  [USER_TEXTS.handwrittenGlossary]: 'glossary.txt',
  [USER_TEXTS.handwrittenPrompt]: 'prompt.md',
  [USER_TEXTS.audioGlossary]: 'audio-glossary.txt',
  [USER_TEXTS.audioPrompt]: 'audio-prompt.md',
};

let cache: Record<string, string> | null = null;
// a listener gets the name that changed, or undefined when all were reloaded
const listeners = new Set<(name?: UserTextName) => void>();
export const subscribeUserTexts = (
  fn: (name?: UserTextName) => void,
): (() => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const notify = (name?: UserTextName): void => listeners.forEach(fn => fn(name));

const privPath = async (name: string): Promise<string | null> => {
  const d = await pluginDir();
  return d === null ? null : `${d}/${name}`;
};
// The PC copy, in the visible MyStyle folder.
export const pcPath = (name: UserTextName): string => `${USER_DIR}/${name}`;

const withNl = (t: string): string => (t.endsWith('\n') ? t : `${t}\n`);
const noNl = (t: string): string => t.replace(/\n$/, '');

// Read every reference file once (private dir; migrating the MyStyle copies
// of <= 1.5.2 on first launch). Called at init, from index.js.
export const loadUserTexts = async (): Promise<void> => {
  const out: Record<string, string> = {};
  for (const name of USER_TEXT_NAMES) {
    const p = await privPath(name);
    let t = p !== null ? await readTextFileUtf8(p).catch(() => null) : null;
    if (t === null) {
      const old = await readTextFileUtf8(
        `${USER_DIR}/${LEGACY_MYSTYLE[name]}`,
      ).catch(() => null);
      if (old !== null) {
        if (p !== null) {
          await writeTextAtomic(p, withNl(old));
        }
        t = old;
      }
    }
    out[name] = t ?? '';
  }
  cache = out;
  notify();
};

// The reference text now (cache; disk if the init did not run yet).
export const getUserText = async (name: UserTextName): Promise<string> => {
  if (cache !== null && cache[name] !== undefined) {
    return cache[name];
  }
  const p = await privPath(name);
  const t = p !== null ? await readTextFileUtf8(p).catch(() => null) : null;
  return t ?? '';
};

// Save from the plugin (the private file is the reference).
export const setUserText = async (
  name: UserTextName,
  text: string,
): Promise<boolean> => {
  const p = await privPath(name);
  if (p === null) {
    return false;
  }
  const ok = await writeTextAtomic(p, withNl(text));
  if (ok) {
    if (cache === null) {
      cache = {};
    }
    cache[name] = text;
    notify(name);
  }
  return ok;
};

// PC -> plugin, explicit. 'missing': no MyStyle copy; 'same': already there.
export const importUserText = async (
  name: UserTextName,
): Promise<'missing' | 'same' | 'imported'> => {
  const t = await readTextFileUtf8(pcPath(name)).catch(() => null);
  if (t === null) {
    return 'missing';
  }
  const cur = noNl(await getUserText(name));
  if (noNl(t) === cur) {
    return 'same';
  }
  return (await setUserText(name, noNl(t))) ? 'imported' : 'missing';
};

// plugin -> PC, explicit.
export const exportUserText = async (name: UserTextName): Promise<boolean> =>
  writeTextAtomic(pcPath(name), withNl(await getUserText(name)));

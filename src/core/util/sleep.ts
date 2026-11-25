// Pluggable sleep. Default = plain setTimeout (tests, foreground). index.js
// installs the heartbeat-backed variant (src/native/hybridSleep.ts) at boot so
// every engine wait survives RN freezing JS timers while the host NOTE/DOC app
// is in the foreground — the attended run's situation right after openNoteAt.
let impl: (ms: number) => Promise<void> = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

export const setSleepImpl = (fn: (ms: number) => Promise<void>): void => {
  impl = fn;
};

export const sleep = (ms: number): Promise<void> => impl(ms);

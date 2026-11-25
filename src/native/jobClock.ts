// 1.3.10: when the last job (export, transcript, backup) ended. What the
// window shows of the notes and documents is kept until then, or a minute.
let endedAt = 0;
export const markJobEnd = (): void => {
  endedAt = Date.now();
};
// A result computed at `at` can still be shown.
export const stillFresh = (at: number, ttlMs = 60_000): boolean =>
  at >= endedAt && Date.now() - at < ttlMs;

// 1.3.19: a long piece of work outside the export jobs (Rebuild every .md,
// asking the topics again) rewrites the same files as an export: the two
// never run together.
let ownWork = '';
export const ownWorkRunning = (): string => ownWork;
export const beginOwnWork = (what: string): boolean => {
  if (ownWork !== '') {
    return false;
  }
  ownWork = what;
  return true;
};
export const endOwnWork = (): void => {
  ownWork = '';
};

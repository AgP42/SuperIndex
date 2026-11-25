// Pure: small wording helpers shared by the screens and the job.

// "1 note", "3 notes" (English regular plurals only).
export const plural = (n: number, w: string): string =>
  `${n} ${w}${n === 1 ? '' : 's'}`;

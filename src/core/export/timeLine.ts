// Pure: the running job's time line in the floating window.
const fmtDur = (s: number): string =>
  s < 60
    ? `${Math.max(1, Math.round(s))} s`
    : s < 3600
    ? `${Math.round(s / 60)} min`
    : `${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(
        2,
        '0',
      )}`;

// 1.3.4: the time of the current stage (notes, recordings, documents,
// backups): what is left once its pace is known, counting down between two
// estimates, and always the time spent. Its own 5 s clock: only this line
// is refreshed on the e-ink screen.
export const timeLine = (
  job: {leftS: number | null; leftAt: number; since: number},
  now: number,
): string => {
  const spent =
    job.since > 0 ? `${fmtDur((now - job.since) / 1000)} elapsed` : '';
  if (job.leftS === null) {
    return spent !== '' ? spent : 'Starting…';
  }
  const left = job.leftS - (now - job.leftAt) / 1000;
  return [left > 5 ? `~${fmtDur(left)} left` : 'almost done', spent]
    .filter(Boolean)
    .join(' · ');
};

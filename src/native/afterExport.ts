// v0.10.0: what runs after every export, when ticked in Settings → Export & backups:
// first the plugin's memory is backed up to MyStyle/Plugins/SuperIndex/backup,
// then the internal storage is copied to the SD card (the fresh backup with
// it). A failure here never turns the export into a failure: it is reported
// in the final message and in its row of the list, and the next run catches up.
import type {Settings} from './settings';
import {exportBackup} from './backup';
import {
  StoppedError,
  checkSdClean,
  copyToSd,
  sdCleanToBin,
  type CleanCheck,
  type CleanResult,
} from './sdCopy';
import {
  checkKDriveClean,
  isKDriveRunning,
  kdriveCleanToBin,
  uploadToKDrive,
} from './kdriveCopy';
import {isBigClean} from '../core/export/cleanPlan';
import {warn} from '../core/util/log';

const TAG = '[SuperIndex.afterExport]';

export const mb = (n: number): string =>
  n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : `${(n / 1e6).toFixed(1)} MB`;

// ' · ~12 min left', from the speed so far
export const eta = (t0: number, done: number, total: number): string => {
  const s = (Date.now() - t0) / 1000;
  if (done <= 0 || s < 5 || total <= done) {
    return '';
  }
  const left = ((total - done) * s) / done;
  return ` · ~${
    left >= 5400
      ? `${(left / 3600).toFixed(1)} h`
      : `${Math.max(1, Math.round(left / 60))} min`
  } left`;
};

export type BackupStepKey = 'cache' | 'sd' | 'kdrive';
export type BackupStepPatch = {
  state?: 'waiting' | 'running' | 'done' | 'failed' | 'stopped';
  frac?: number;
  secs?: number | null;
  error?: string; // shown after "Done ·" (a short result) or as the failure
};

export const backupStepNames = (
  s: Settings,
): Array<[BackupStepKey, string]> => [
  ...(s.autoCacheBackup
    ? [['cache', 'Cache backup'] as [BackupStepKey, string]]
    : []),
  ...(s.autoSdCopy ? [['sd', 'SD card copy'] as [BackupStepKey, string]] : []),
  ...(s.autoKDrive
    ? [['kdrive', 'kDrive upload'] as [BackupStepKey, string]]
    : []),
];

// A line of the end-of-run report (1.3.11).
export type ReportLine = {ok: boolean; text: string};

export const backupAfterExport = async (
  s: Settings,
  step: (text: string) => void,
  update: (k: BackupStepKey, p: BackupStepPatch) => void,
  shouldStop: () => boolean,
): Promise<{text: string; lines: ReportLine[]}> => {
  // 1.3.11: one line per backup, with its own OK or Warning
  const lines: ReportLine[] = [];
  const say = (ok: boolean, text: string): void => {
    lines.push({ok, text: text.charAt(0).toUpperCase() + text.slice(1)});
  };
  const out = (): {text: string; lines: ReportLine[]} => ({
    text:
      lines.length === 0 ? '' : `Backup: ${lines.map(l => l.text).join(', ')}.`,
    lines,
  });
  const secs = (t0: number): number => (Date.now() - t0) / 1000;
  // 1.3.16: after a copy that went well, what the tablet no longer has goes
  // to the backup's bin (never deleted here: the bin is emptied by hand). A
  // clean-up of more than a fifth of the backup is left to be done by hand.
  const tidy = async (
    name: string,
    check: (stop: () => boolean, quick: boolean) => Promise<CleanCheck>,
    toBin: (
      c: CleanCheck,
      p: (d: number, n: number) => void,
      stop: () => boolean,
    ) => Promise<CleanResult>,
  ): Promise<void> => {
    if (!s.autoClean || shouldStop()) {
      return;
    }
    step(`${name}: looking for what the tablet no longer has…`);
    try {
      const c = await check(shouldStop, true);
      if (c.stale.length === 0) {
        return;
      }
      if (isBigClean(c.stale.length, c.files)) {
        say(
          false,
          `${name} clean-up: ${
            c.stale.length
          } files no longer on the tablet (${Math.round(
            (100 * c.stale.length) / c.files,
          )} % of the backup): not moved, see Settings → Export & backups → Clean up`,
        );
        return;
      }
      const r = await toBin(
        c,
        (d, n) => step(`${name}: to the bin ${d}/${n}`),
        shouldStop,
      );
      say(
        r.failed === 0,
        `${name} clean-up: ${r.moved} file${r.moved === 1 ? '' : 's'} (${mb(
          c.bytes,
        )}) moved to the bin${
          r.kept > 0 ? `, ${r.kept} back on the tablet (kept)` : ''
        }${
          r.failed > 0 ? `, ${r.failed} NOT moved` : ''
        } — empty it by hand (Backups)`,
      );
    } catch (e) {
      if (e instanceof StoppedError) {
        return;
      }
      say(false, `${name} clean-up: ${(e as Error).message}`);
    }
  };
  if (s.autoCacheBackup) {
    step('Backing up the transcripts…');
    const t0 = Date.now();
    update('cache', {state: 'running', frac: 0.5});
    try {
      const r = await exportBackup();
      say(
        true,
        `cache ${r.changed === false ? 'up to date' : 'backed up'} (${
          r.pages
        } note pages, ${r.docs ?? 0} documents, ${
          r.recordings ?? 0
        } recordings)`,
      );
      update('cache', {
        state: 'done',
        secs: secs(t0),
        error: `${r.pages} pages`,
      });
    } catch (e) {
      const m = (e as Error).message;
      warn(TAG, `cache backup: ${m}`);
      say(false, `cache backup FAILED (${m})`);
      update('cache', {state: 'failed', error: m});
    }
  }
  if (s.autoSdCopy) {
    if (shouldStop()) {
      update('sd', {state: 'stopped'});
    } else {
      step('Copying to the SD card…');
      const t0 = Date.now();
      update('sd', {state: 'running', frac: 0});
      try {
        const r = await copyToSd((done, total) => {
          step(
            total === 0 ? 'SD card up to date' : `SD card: ${done}/${total}`,
          );
          update('sd', {frac: total === 0 ? 1 : done / total});
        }, shouldStop);
        const n = `${r.copied} file${r.copied === 1 ? '' : 's'} copied`;
        if (r.failed === 0) {
          say(true, `SD card up to date (${n})`);
          update('sd', {state: 'done', secs: secs(t0), error: n});
          await tidy('SD card', checkSdClean, sdCleanToBin);
        } else {
          const m = `${r.failed} file${r.failed === 1 ? '' : 's'} NOT copied (${
            r.error ?? 'stopped'
          })`;
          say(false, `SD card: ${m}`);
          update('sd', {state: r.error ? 'failed' : 'stopped', error: m});
        }
      } catch (e) {
        const m = (e as Error).message;
        if (e instanceof StoppedError) {
          say(false, 'SD copy stopped');
          update('sd', {state: 'stopped'});
          update('kdrive', {state: 'stopped'});
          return out();
        }
        warn(TAG, `SD copy: ${m}`);
        say(false, `SD copy FAILED: ${m}`);
        update('sd', {state: 'failed', error: m});
      }
    }
  }
  if (s.autoKDrive) {
    if (shouldStop()) {
      update('kdrive', {state: 'stopped'});
    } else if (isKDriveRunning()) {
      say(true, 'kDrive: an upload is already running (it goes on)');
      update('kdrive', {state: 'done', error: 'already running'});
    } else {
      step('Sending to kDrive…');
      const t0 = Date.now();
      update('kdrive', {state: 'running', frac: 0});
      try {
        const r = await uploadToKDrive(p => {
          step(
            p.total === 0
              ? 'kDrive up to date'
              : `kDrive: ${p.done}/${p.total} files · ${mb(p.bytesDone)}/${mb(
                  p.bytesTotal,
                )}${eta(t0, p.bytesDone, p.bytesTotal)}`,
          );
          update('kdrive', {
            frac:
              p.bytesTotal > 0
                ? p.bytesDone / p.bytesTotal
                : p.total > 0
                ? p.done / p.total
                : 1,
          });
        }, shouldStop);
        const n = `${r.copied} file${r.copied === 1 ? '' : 's'} sent (${mb(
          r.bytes,
        )})`;
        if (r.failed === 0) {
          say(true, `kDrive up to date (${n})`);
          update('kdrive', {state: 'done', secs: secs(t0), error: n});
          await tidy('kDrive', checkKDriveClean, kdriveCleanToBin);
        } else {
          const m = `${r.failed} file${r.failed === 1 ? '' : 's'} NOT sent (${
            r.error ?? 'stopped'
          })`;
          say(false, `kDrive: ${m}`);
          update('kdrive', {state: r.error ? 'failed' : 'stopped', error: m});
        }
      } catch (e) {
        const m = (e as Error).message;
        if (e instanceof StoppedError) {
          say(false, 'kDrive stopped');
          update('kdrive', {state: 'stopped'});
          return out();
        }
        warn(TAG, `kDrive: ${m}`);
        say(false, `kDrive FAILED: ${m}`);
        update('kdrive', {state: 'failed', error: m});
      }
    }
  }
  return out();
};

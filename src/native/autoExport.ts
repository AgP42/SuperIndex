// "Export new & modified": every note under Note and Document that is new
// or changed since its last export, minus the exclusions.
import {NOTE_ROOTS, readSettings} from './settings';
import {scanRoots, type ScannedNote} from './batchScan';
import {startNewAndModified, type BatchNote} from './exportJob';
import {newAndModified} from '../core/export/exclude';
import {log} from '../core/util/log';
import {stillFresh} from './jobClock';

const findNewAndModified = async (): Promise<BatchNote[]> => {
  const list = await scanNewAndModified();
  return list.map(n => ({path: n.path, total: n.total, localOnly: false}));
};

// What the window shows. Kept a minute: switching tabs does not walk the
// folders again.
let lastCount: {at: number; r: NewAndModified} | null = null;
export type NewAndModified = {
  notes: number; // to export
  pages: number;
  names: string[];
};
let counting: Promise<NewAndModified> | null = null;
export const countNewAndModified = (): Promise<NewAndModified> => {
  if (lastCount !== null && stillFresh(lastCount.at, 20_000)) {
    return Promise.resolve(lastCount.r);
  }
  // one scan at a time: a second asker gets the one running
  counting ??= countNow().finally(() => {
    counting = null;
  });
  return counting;
};
const countNow = async (): Promise<NewAndModified> => {
  const list = await scanNewAndModified();
  const r = {
    notes: list.length,
    pages: list.reduce((n, x) => n + x.total, 0),
    names: list.map(x =>
      x.path.slice(x.path.lastIndexOf('/') + 1).replace(/\.note$/i, ''),
    ),
  };
  lastCount = {at: Date.now(), r};
  return r;
};

// The notes to export: new or changed, not excluded. An excluded note is
// left out entirely: not read, not sent, nothing kept (SuperIndex 1.1.4,
// as in SuperExport).
const scanNewAndModified = async (): Promise<ScannedNote[]> => {
  const s = await readSettings();
  const r = await scanRoots(NOTE_ROOTS);
  if ('error' in r) {
    throw new Error(r.error);
  }
  const list = newAndModified(r, s.excluded);
  log(
    '[SuperIndex.auto]',
    `${list.length} new or modified note(s) of ${r.length}, ${s.excluded.length} exclusion(s)`,
  );
  return list;
};

// 'all' = "Do all" (notes, recordings, package, backups); 'notes' = the
// notes and their package only.
export const exportNewAndModified = (
  mode: 'all' | 'notes' = 'all',
): boolean => {
  lastCount = null;
  return startNewAndModified(findNewAndModified, mode);
};

import {BIN_DIR, binStamp, isBigClean, planClean} from './cleanPlan';

const IN = '/storage/emulated/0';
const B = '/mnt/media_rw/CARD/Supernote-Backup';
// everything counts as copied by the plugin
const ALL = new Proxy({}, {get: () => 1}) as Record<string, unknown>;

describe('planClean', () => {
  it('lists what the tablet no longer has, with its place in the bin', () => {
    const backup = new Map([
      [`${B}/Note/Pro/a.note`, 10],
      [`${B}/Note/Pro/old name.note`, 20],
      [`${B}/EXPORT/x.md`, 5],
    ]);
    const here = new Set([`${IN}/Note/Pro/a.note`, `${IN}/EXPORT/x.md`]);
    expect(
      planClean(backup, B, here, IN, '2026-11-24_0915', {
        [`${IN}/Note/Pro/old name.note`]: 1,
      }),
    ).toEqual([
      {
        dst: `${B}/Note/Pro/old name.note`,
        src: `${IN}/Note/Pro/old name.note`,
        size: 20,
        bin: `${B}/${BIN_DIR}/2026-11-24_0915/Note/Pro/old name.note`,
      },
    ]);
  });
  it("never touches the bin, the plugin's hidden files or loose top files", () => {
    const backup = new Map([
      [`${B}/${BIN_DIR}/2026-01-01_0000/Note/z.note`, 1],
      [`${B}/.superexport-backup.json`, 1],
      [`${B}/Note/.hidden/y.note`, 1],
      [`${B}/readme.txt`, 1],
      ['/elsewhere/Note/q.note', 1],
    ]);
    expect(planClean(backup, B, new Set(), IN, 's', ALL)).toEqual([]);
  });
  it('lists a folder left out of the backups like a deleted one', () => {
    const backup = new Map([[`${B}/Document/Old/b.pdf`, 3]]);
    // the tablet still has it, but the backup no longer copies that folder:
    // it is not in `here`
    expect(
      planClean(backup, B, new Set(), IN, 's', ALL).map(x => x.src),
    ).toEqual([`${IN}/Document/Old/b.pdf`]);
  });
});

describe('planClean safety', () => {
  it('never proposes a file the plugin did not copy there', () => {
    const backup = new Map([[`${B}/Note/other-tablet.note`, 1]]);
    expect(planClean(backup, B, new Set(), IN, 's', {})).toEqual([]);
  });
  it('never proposes a name the tablet has in another case or accent form', () => {
    const backup = new Map([
      [`${B}/Note/meeting.note`, 1],
      [`${B}/Note/Re\u0301union.note`, 1],
    ]);
    const here = new Set([
      `${IN}/Note/Meeting.note`,
      `${IN}/Note/Réunion.note`,
    ]);
    expect(planClean(backup, B, here, IN, 's', ALL)).toEqual([]);
  });
});

describe('isBigClean / binStamp', () => {
  it('asks twice above a fifth of the backup', () => {
    expect(isBigClean(20, 100)).toBe(false);
    expect(isBigClean(21, 100)).toBe(true);
    expect(isBigClean(0, 0)).toBe(false);
  });
  it('dates the bin to the minute', () => {
    expect(binStamp(new Date(2026, 10, 24, 9, 5, 7))).toBe('2026-11-24_090507');
  });
});

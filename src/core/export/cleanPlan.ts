// Pure (1.3.13): what a backup (SD card, kDrive) holds that the tablet no
// longer has — deleted, renamed, moved, or in a folder now left out of the
// backups. Those files go to a dated bin inside the backup, never straight
// to deletion; the bin is emptied by a second, separate action.

// The bin, at the top of the backup folder.
export const BIN_DIR = '_Deleted';

export type Stale = {
  dst: string; // the file in the backup
  src: string; // where it came from on the tablet (gone, or left out)
  size: number;
  bin: string; // where it goes in the bin
};

// '2026-11-24_091503'
export const binStamp = (d: Date): string => {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(
    d.getHours(),
  )}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

// backup: every file of the backup (full path → size); here: every file the
// backup copies from the tablet now (full internal paths). A file of the
// backup is stale when it is inside a top folder (Note/, EXPORT/…), not in
// the bin, not a hidden file of the plugin, and the tablet has no file at
// its place.
// copied: what this plugin copied there (its memory). A file it never
// copied (another tablet's backup in the same folder, a folder chosen by
// mistake) is never proposed. A name present on the tablet with another
// case or accent form (a card that ignores case) is never proposed either.
export const planClean = (
  backup: ReadonlyMap<string, number>,
  backupRoot: string,
  here: ReadonlySet<string>,
  internalRoot: string,
  stamp: string,
  copied: Readonly<Record<string, unknown>>,
): Stale[] => {
  const loose = new Set([...here].map(p => p.normalize('NFC').toLowerCase()));
  const out: Stale[] = [];
  for (const [dst, size] of backup) {
    if (!dst.startsWith(`${backupRoot}/`)) {
      continue;
    }
    const rel = dst.slice(backupRoot.length); // '/Note/Pro/a.note'
    const parts = rel.split('/').filter(x => x !== '');
    if (
      parts.length < 2 || // a loose file at the top: the plugin's own
      parts[0] === BIN_DIR ||
      parts.some(x => x.startsWith('.'))
    ) {
      continue;
    }
    const src = `${internalRoot}${rel}`;
    if (
      copied[src] !== undefined &&
      !here.has(src) &&
      !loose.has(src.normalize('NFC').toLowerCase())
    ) {
      out.push({
        dst,
        src,
        size,
        bin: `${backupRoot}/${BIN_DIR}/${stamp}${rel}`,
      });
    }
  }
  return out.sort((a, b) => a.dst.localeCompare(b.dst));
};

// A clean-up that would move a big part of the backup asks twice (another
// tablet's card, a backup folder chosen by mistake).
export const BIG_SHARE = 0.2;
export const isBigClean = (stale: number, backupFiles: number): boolean =>
  backupFiles > 0 && stale / backupFiles > BIG_SHARE;

// v0.12.0: pure helpers for kDrive over WebDAV. Tested on a real account
// (2026-11-17): the address that answers is https://connect.drive.infomaniak.com
// with the account e-mail and an application password (2FA on). The
// <kDrive ID>.connect.kdrive… form from Infomaniak's FAQ gave 404 (account
// ID) and 403 (kDrive ID). The root lists the user's kDrives as folders
// ("/Jane DOE Main/"); nothing can be created at the root itself, so the
// backup goes to /<kDrive>/Supernote-Backup.

export type KDriveAuth = {email: string; pass: string; drive?: string};

export const KDRIVE_BASE = 'https://connect.drive.infomaniak.com';
export const KDRIVE_FOLDER = 'Supernote-Backup';

// '/Supernote-Backup/Note/Mes notes/a b.note' → each part encoded, '/' kept.
export const davUrl = (path: string): string =>
  KDRIVE_BASE +
  path
    .split('/')
    .map(p => encodeURIComponent(p))
    .join('/');

// The backup folder inside the chosen kDrive.
// The backup folder inside the chosen kDrive (its name: Settings → Export & backups).
export const backupDir = (
  drive: string,
  folder: string = KDRIVE_FOLDER,
): string => `/${drive}/${folder}`;

export const parseAuth = (o: unknown): KDriveAuth | null => {
  if (o === null || typeof o !== 'object') {
    return null;
  }
  const a = o as Record<string, unknown>;
  return typeof a.email === 'string' &&
    a.email.includes('@') &&
    typeof a.pass === 'string' &&
    a.pass.length > 0
    ? {
        email: a.email,
        pass: a.pass,
        ...(typeof a.drive === 'string' && a.drive !== ''
          ? {drive: a.drive}
          : {}),
      }
    : null;
};

export const PROPFIND_BODY =
  '<?xml version="1.0" encoding="utf-8"?>' +
  '<d:propfind xmlns:d="DAV:"><d:prop>' +
  '<d:quota-available-bytes/><d:quota-used-bytes/><d:resourcetype/>' +
  '</d:prop></d:propfind>';

const num = (xml: string, tag: string): number | null => {
  const m = new RegExp(`<(?:[A-Za-z0-9]+:)?${tag}[^>]*>\\s*(-?\\d+)\\s*<`).exec(
    xml,
  );
  return m ? Number(m[1]) : null;
};

// The first quota in the answer is the one of the folder asked for.
export const parseQuota = (
  xml: string,
): {free: number | null; used: number | null} => ({
  free: num(xml, 'quota-available-bytes'),
  used: num(xml, 'quota-used-bytes'),
});

// The kDrives listed at the root: every href one level down ("/Name/").
export const parseDrives = (xml: string): string[] => {
  const out: string[] = [];
  const re = /<(?:[A-Za-z0-9]+:)?href>([^<]*)</g;
  for (let m = re.exec(xml); m !== null; m = re.exec(xml)) {
    const parts = m[1].split('/').filter(p => p !== '');
    if (parts.length === 1) {
      try {
        out.push(decodeURIComponent(parts[0]));
      } catch {
        out.push(parts[0]);
      }
    }
  }
  return out;
};

export const fmtBytes = (n: number): string =>
  n >= 1e12
    ? `${(n / 1e12).toFixed(1)} TB`
    : n >= 1e9
    ? `${(n / 1e9).toFixed(1)} GB`
    : n >= 1e6
    ? `${(n / 1e6).toFixed(1)} MB`
    : `${Math.round(n / 1e3)} KB`;

// What an HTTP status means for the user.
export const statusHint = (status: number): string =>
  status === 401
    ? 'e-mail or application password refused (with 2FA on, the account password does not work: create an application password)'
    : status === 403
    ? 'access refused'
    : status === 404
    ? 'not found (404)'
    : status === 507
    ? 'the kDrive is full'
    : status >= 300 && status < 400
    ? `redirected (${status})`
    : `kDrive answered ${status}`;

export type DavEntry = {path: string; size: number; isDir: boolean};

// The entries of a PROPFIND answer (Depth 1): decoded paths without the
// trailing '/', sizes from getcontentlength, folders from resourcetype.
export const parseListing = (xml: string): DavEntry[] => {
  const out: DavEntry[] = [];
  const blocks = xml.split(/<(?:[A-Za-z0-9]+:)?response[\s>]/).slice(1);
  for (const b of blocks) {
    const h = /<(?:[A-Za-z0-9]+:)?href>([^<]*)</.exec(b);
    if (!h) {
      continue;
    }
    let p = h[1];
    try {
      p = decodeURIComponent(p);
    } catch {
      // keep it encoded
    }
    p = p.replace(/^https?:\/\/[^/]+/, '').replace(/\/+$/, '');
    const isDir = /<(?:[A-Za-z0-9]+:)?collection\s*\/>/.test(b);
    const len = /<(?:[A-Za-z0-9]+:)?getcontentlength>\s*(\d+)\s*</.exec(b);
    out.push({path: p, size: len ? Number(len[1]) : 0, isDir});
  }
  return out;
};

// The remote path of an internal file: '/storage/emulated/0/Note/a.note' →
// '/<kDrive>/Supernote-Backup/Note/a.note'.
export const remotePath = (
  src: string,
  internalRoot: string,
  drive: string,
  folder: string = KDRIVE_FOLDER,
): string => `${backupDir(drive, folder)}${src.slice(internalRoot.length)}`;

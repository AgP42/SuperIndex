import {
  backupDir,
  davUrl,
  fmtBytes,
  parseAuth,
  parseDrives,
  parseQuota,
  statusHint,
} from './webdav';

// Shape of the real answer to PROPFIND / (Depth 1), names changed.
const ROOT =
  '<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/</d:href>' +
  '<d:propstat><d:prop><d:quota-available-bytes>4761580027632</d:quota-available-bytes>' +
  '<d:quota-used-bytes>1835489739024</d:quota-used-bytes></d:prop></d:propstat></d:response>' +
  '<d:response><d:href>/Jane%20DOE%20Main/</d:href><d:propstat><d:prop>' +
  '<d:quota-available-bytes>4761580027632</d:quota-available-bytes></d:prop></d:propstat>' +
  '</d:response><d:response><d:href>/Team/</d:href></d:response></d:multistatus>';

describe('kDrive WebDAV helpers', () => {
  it('builds encoded URLs inside the chosen kDrive', () => {
    expect(davUrl(`${backupDir('Jane DOE Main')}/Note/a&b.note`)).toBe(
      'https://connect.drive.infomaniak.com/Jane%20DOE%20Main/Supernote-Backup/Note/a%26b.note',
    );
    expect(davUrl('/')).toBe('https://connect.drive.infomaniak.com/');
  });

  it('lists the kDrives of the root', () => {
    expect(parseDrives(ROOT)).toEqual(['Jane DOE Main', 'Team']);
  });

  it('validates the saved credentials', () => {
    expect(parseAuth({email: 'a@b.ch', pass: 'x', drive: 'Main'})).toEqual({
      email: 'a@b.ch',
      pass: 'x',
      drive: 'Main',
    });
    expect(parseAuth({email: 'a@b.ch', pass: 'x', id: '1'})).toEqual({
      email: 'a@b.ch',
      pass: 'x',
    });
    expect(parseAuth({email: 'nope', pass: 'x'})).toBeNull();
    expect(parseAuth(null)).toBeNull();
  });

  it('parses the quota', () => {
    expect(parseQuota(ROOT)).toEqual({
      free: 4761580027632,
      used: 1835489739024,
    });
    expect(parseQuota('<x/>')).toEqual({free: null, used: null});
    expect(fmtBytes(4.76e12)).toBe('4.8 TB');
  });

  it('explains a refused login', () => {
    expect(statusHint(401)).toMatch(/application password/);
  });
});

describe('kDrive listing', () => {
  // Shape of the real answer (2026-11-17), names changed.
  const LIST =
    '<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/Jane%20DOE%20Main/Supernote-Backup/</d:href>' +
    '<d:propstat><d:prop><d:getcontentlength>0</d:getcontentlength><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>' +
    '<d:response><d:href>/Jane%20DOE%20Main/Supernote-Backup/Note/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>' +
    '<d:response><d:href>/Jane%20DOE%20Main/Supernote-Backup/a%20b.note</d:href><d:propstat><d:prop><d:getcontentlength>1000000</d:getcontentlength><d:resourcetype/></d:prop></d:propstat></d:response>' +
    '</d:multistatus>';

  it('reads paths, sizes and folders', () => {
    const {parseListing} = require('./webdav');
    expect(parseListing(LIST)).toEqual([
      {path: '/Jane DOE Main/Supernote-Backup', size: 0, isDir: true},
      {path: '/Jane DOE Main/Supernote-Backup/Note', size: 0, isDir: true},
      {
        path: '/Jane DOE Main/Supernote-Backup/a b.note',
        size: 1000000,
        isDir: false,
      },
    ]);
  });

  it('maps an internal file to its remote path', () => {
    const {remotePath} = require('./webdav');
    expect(
      remotePath(
        '/storage/emulated/0/Note/A/x.note',
        '/storage/emulated/0',
        'Main',
      ),
    ).toBe('/Main/Supernote-Backup/Note/A/x.note');
  });
});

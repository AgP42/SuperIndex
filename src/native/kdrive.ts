// v0.12.0 (prototype): link a kDrive and test it end to end. The credentials
// (e-mail, application password, chosen kDrive) are kept like the Mistral key:
// in the plugin's private folder only — never in MyStyle, a backup, the SD
// card copy or the log. "Disconnect" erases them.
import {
  pluginDir,
  readStateJson,
  readTextFileUtf8,
  stateBackup,
  writeTextAtomic,
} from './fs';
import {overlayModule} from './overlayModule';
import {ensureInternetPermission} from './mistralNative';
import {USER_DIR, readSettings} from './settings';
import {
  PROPFIND_BODY,
  backupDir,
  davUrl,
  fmtBytes,
  parseAuth,
  parseDrives,
  parseQuota,
  statusHint,
  type KDriveAuth,
} from '../core/kdrive/webdav';
import {log} from '../core/util/log';
import {fnv} from '../core/util/hash';

export const KDRIVE_STATE = 'kdrive-copy.json'; // in the plugin's private folder

// Files were already sent to kDrive (its folder is in use).
const kdriveHadCopies = async (): Promise<boolean> => {
  const d = await pluginDir();
  const o = (
    d === null
      ? null
      : await readStateJson(
          `${d}/${KDRIVE_STATE}`,
          stateBackup(`copies/${KDRIVE_STATE}`),
        )
  ) as {copied?: object} | null;
  return (
    o !== null &&
    typeof o === 'object' &&
    Object.keys(o.copied ?? {}).length > 0
  );
};

const TAG = '[SuperIndex.kdrive]';
let authCache: KDriveAuth | null | undefined;

const authFile = async (): Promise<string | null> => {
  const d = await pluginDir();
  return d === null ? null : `${d}/kdrive-auth.json`;
};

export const getKDriveAuth = async (): Promise<KDriveAuth | null> => {
  if (authCache !== undefined) {
    return authCache;
  }
  const f = await authFile();
  try {
    authCache = f
      ? parseAuth(JSON.parse((await readTextFileUtf8(f)) ?? 'null'))
      : null;
  } catch {
    authCache = null;
  }
  return authCache;
};

export const saveKDriveAuth = async (a: KDriveAuth): Promise<boolean> => {
  const f = await authFile();
  if (f === null || parseAuth(a) === null) {
    return false;
  }
  const ok = await writeTextAtomic(f, JSON.stringify(a));
  if (ok) {
    authCache = a;
  }
  return ok;
};

export const clearKDriveAuth = async (): Promise<void> => {
  const f = await authFile();
  authCache = null;
  if (f !== null) {
    await writeTextAtomic(f, '');
  }
};

// The detailed trace of the last test, shown on screen and written to
// MyStyle/Plugins/SuperIndex/kdrive-test.log. Never the password.
export const KDRIVE_LOG = `${USER_DIR}/kdrive-test.log`;
let trace: string[] = [];
let tracing = false; // only during the test: an upload makes thousands of requests
const note = (line: string): void => {
  if (tracing) {
    trace.push(line);
  }
};
export const kdriveLog = (): string => trace.join('\n');
// A fingerprint of the password for the log: tells two passwords apart
// without revealing either (FNV-1a, 32 bits).
const describePass = (t: string): string =>
  `${t.length} chars, fingerprint ${fnv(t)}${
    /\s/.test(t) ? ', CONTAINS SPACES' : ''
  }${
    /[^\x21-\x7e]/.test(t) ? ', CONTAINS NON-ASCII CHARACTERS' : ''
  } (not logged)`;
const clip = (t: string, n: number): string =>
  t.length > n ? `${t.slice(0, n)}… (${t.length} chars)` : t;

export type Dav = {
  ok: boolean;
  status: number;
  body: string;
  ms: number;
  why: string;
};

export const dav = async (
  a: KDriveAuth,
  method: string,
  path: string,
  o: {
    headers?: Record<string, string>;
    body?: string;
    file?: string;
    timeoutMs?: number;
  } = {},
): Promise<Dav> => {
  const mod = overlayModule();
  const url = davUrl(path);
  const reqHeaders = Object.entries(o.headers ?? {})
    .map(([k, v]) => `${k}: ${v}`)
    .join(' | ');
  note(
    `> ${method} ${url}${reqHeaders ? `  [${reqHeaders}]` : ''}${
      o.file ? `  (file ${o.file.slice(o.file.lastIndexOf('/') + 1)})` : ''
    }${o.body ? `  (body ${o.body.length} chars)` : ''}`,
  );
  if (mod?.webdav === undefined) {
    note('< native module missing');
    return {
      ok: false,
      status: 0,
      body: '',
      ms: 0,
      why: 'native module missing',
    };
  }
  const r = await mod
    .webdav(
      method,
      url,
      a.email,
      a.pass,
      o.headers ?? null,
      o.body ?? null,
      o.file ?? null,
      o.timeoutMs ?? 60_000,
    )
    .catch(e => ({success: false, message: String(e)} as const));
  if (r.success !== true) {
    note(`< NO ANSWER: ${'code' in r ? r.code ?? '' : ''} ${r.message ?? ''}`);
    return {
      ok: false,
      status: 0,
      body: '',
      ms: 0,
      why: `no answer from kDrive — Wi-Fi on? (${r.message ?? ''})`,
    };
  }
  const status = 'status' in r && typeof r.status === 'number' ? r.status : 0;
  const body = 'body' in r && typeof r.body === 'string' ? r.body : '';
  const ms = 'ms' in r && typeof r.ms === 'number' ? r.ms : 0;
  const hs = 'headers' in r && typeof r.headers === 'string' ? r.headers : '';
  note(
    `< ${status} in ${ms} ms${
      hs.trim() ? `\n  ${hs.trim().split('\n').join('\n  ')}` : ''
    }${body ? `\n  body: ${clip(body.replace(/\s+/g, ' '), 600)}` : ''}`,
  );
  return {
    ok: status >= 200 && status < 300,
    status,
    body,
    ms,
    why: statusHint(status),
  };
};

export type TestLine = {ok: boolean; text: string};
export type TestResult = {ok: boolean; drives: string[]; auth: KDriveAuth};

// Every operation the backup will need, on test files in
// /<kDrive>/Supernote-Backup: log in and list the kDrives, create the folder,
// upload under a temporary name, rename, read back, upload 1 MB from a file
// (the speed), list, delete. Each step is reported as it ends.
export const testKDrive = async (
  auth: KDriveAuth,
  say: (l: TestLine) => void,
): Promise<TestResult> => {
  trace = [
    `SuperIndex kDrive test · ${new Date().toISOString()}`,
    `e-mail: ${auth.email} · password: ${describePass(auth.pass)} · kDrive: ${
      auth.drive ?? 'not chosen yet'
    }`,
    '',
  ];
  const sayAndNote = (l: TestLine): void => {
    note(`${l.ok ? 'OK' : 'FAILED'} · ${l.text}`);
    say(l);
  };
  let res: TestResult = {ok: false, drives: [], auth};
  tracing = true;
  try {
    res = await runTest(auth, sayAndNote);
  } catch (e) {
    note(`EXCEPTION: ${String(e)}`);
    sayAndNote({ok: false, text: String((e as Error).message)});
  } finally {
    note(`\nResult: ${res.ok ? 'OK' : 'FAILED'}`);
    tracing = false;
    await writeTextAtomic(KDRIVE_LOG, `${kdriveLog()}\n`).catch(() => false);
  }
  return res;
};

const runTest = async (
  auth: KDriveAuth,
  say: (l: TestLine) => void,
): Promise<TestResult> => {
  const fail = (text: string, drives: string[] = []): TestResult => {
    say({ok: false, text});
    log(TAG, `test failed: ${text}`);
    return {ok: false, drives, auth};
  };
  if (
    !(await ensureInternetPermission(
      'SuperIndex copies your files to your kDrive (Infomaniak) for the backup you set up. Nothing is sent otherwise.',
    ))
  ) {
    return fail('Internet permission refused');
  }
  // 1. log in: the root lists the kDrives
  const root = await dav(auth, 'PROPFIND', '/', {
    headers: {Depth: '1', 'Content-Type': 'application/xml; charset=utf-8'},
    body: PROPFIND_BODY,
    timeoutMs: 30_000,
  });
  if (root.status !== 207) {
    return fail(
      `Log in: ${root.status === 0 ? root.why : statusHint(root.status)}`,
    );
  }
  const drives = parseDrives(root.body);
  const {free, used} = parseQuota(root.body);
  say({
    ok: true,
    text: `Logged in (${root.ms} ms) · ${drives.length} kDrive${
      drives.length === 1 ? '' : 's'
    }: ${drives.join(', ')}${free !== null ? ` · ${fmtBytes(free)} free` : ''}${
      used !== null ? ` · ${fmtBytes(used)} used` : ''
    }`,
  });
  if (drives.length === 0) {
    return fail('No kDrive in this account');
  }
  const drive =
    auth.drive !== undefined && drives.includes(auth.drive)
      ? auth.drive
      : drives[0];
  const a: KDriveAuth = {...auth, drive};
  if (drive !== auth.drive) {
    await saveKDriveAuth(a);
  }
  // 2. folder
  const dir = backupDir(drive, (await readSettings()).kdriveFolder);
  // 1.3.5: a backup folder that was used and is gone (renamed by hand?) is
  // never created again by a test: the backup would start from zero in it
  const there = await dav(a, 'PROPFIND', `${dir}/`, {
    headers: {Depth: '0'},
    timeoutMs: 30_000,
  });
  if (
    !there.ok &&
    there.status === 404 &&
    (await kdriveHadCopies().catch(() => true))
  ) {
    return fail(
      `${dir} is not on kDrive any more. If you renamed it, type its new name in Settings → Export & backups. Nothing was created`,
      drives,
    );
  }
  const mk = there.ok ? null : await dav(a, 'MKCOL', `${dir}/`);
  if (mk !== null && !(mk.ok || mk.status === 405)) {
    return fail(`Create ${dir}: ${mk.why}`, drives);
  }
  say({
    ok: true,
    text:
      mk === null || mk.status === 405
        ? `${dir} already there`
        : `${dir} created`,
  });
  // 3. upload + rename: how every file will be sent (never half a file
  // under its real name)
  const text = `SuperIndex connection test ${new Date().toISOString()}`;
  const part = `${dir}/superindex-test.part`;
  const final = `${dir}/superindex-test.txt`;
  const put = await dav(a, 'PUT', part, {
    headers: {'Content-Type': 'text/plain; charset=utf-8'},
    body: text,
  });
  if (!put.ok) {
    return fail(`Upload: ${put.why}`, drives);
  }
  const mv = await dav(a, 'MOVE', part, {
    headers: {Destination: davUrl(final), Overwrite: 'T'},
  });
  if (!mv.ok) {
    return fail(`Rename: ${mv.why}`, drives);
  }
  const get = await dav(a, 'GET', final);
  if (!get.ok || get.body !== text) {
    return fail(
      `Read back: ${get.ok ? 'the content differs' : get.why}`,
      drives,
    );
  }
  say({ok: true, text: 'Test file uploaded, renamed and read back'});
  // 4. speed: 1 MB streamed from a file, like a real backup
  const priv = await pluginDir();
  const tmp = priv === null ? null : `${priv}/kdrive-speed.bin`;
  const big = `${dir}/superindex-speed.part`;
  if (tmp !== null && (await writeTextAtomic(tmp, 'x'.repeat(1_000_000)))) {
    const sp = await dav(a, 'PUT', big, {
      headers: {'Content-Type': 'application/octet-stream'},
      file: tmp,
      timeoutMs: 120_000,
    });
    await overlayModule()
      ?.deleteFile?.(tmp)
      .catch(() => null);
    if (!sp.ok) {
      return fail(`Upload 1 MB: ${sp.why}`, drives);
    }
    const mbs = 1 / Math.max(sp.ms / 1000, 0.001);
    const twoGbMin = Math.ceil(2000 / mbs / 60);
    say({
      ok: true,
      text: `1 MB in ${(sp.ms / 1000).toFixed(1)} s (${mbs.toFixed(
        2,
      )} MB/s) · 2 GB would take ~${
        twoGbMin >= 90 ? `${(twoGbMin / 60).toFixed(1)} h` : `${twoGbMin} min`
      }`,
    });
  }
  // 5. list (how the backup will check what is already there)
  const ls = await dav(a, 'PROPFIND', `${dir}/`, {
    headers: {Depth: '1'},
    timeoutMs: 30_000,
  });
  if (ls.status !== 207) {
    return fail(`List ${dir}: ${ls.why}`, drives);
  }
  say({ok: true, text: `Listed ${dir}`});
  // 6. clean up
  await dav(a, 'DELETE', big);
  const del = await dav(a, 'DELETE', final);
  if (!(del.ok || del.status === 404)) {
    return fail(`Delete the test file: ${del.why}`, drives);
  }
  say({ok: true, text: 'Test files deleted · kDrive ready'});
  log(TAG, 'test OK');
  return {ok: true, drives, auth: a};
};

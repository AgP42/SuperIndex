// The host (sn-plugin-lib 0.1.65, Manta/Nomad 3.29.43+) enforces the
// permissions declared in PluginConfig.json even on raw java.io access to
// shared storage (Note, Document, MyStyle, EXPORT, SD). Declaring them is not
// enough — they must be GRANTED at runtime: an ungranted READ throws a native
// "no READ permission on sdcard" SecurityException. So the set is REQUESTED
// once at boot, before the first file call. Only the plugin's private dir
// (getPluginDirPath) is permission-free. On a legacy host the permission
// natives are absent (the call throws) → degrade to "granted" so the bundle
// still boots. INTERNET is asked separately, only when a Mistral transcript
// is exported (mistralNative.ensureInternetPermission).
import {PluginManager} from 'sn-plugin-lib';
import {log, warn} from '../core/util/log';

const PERM_FILE_READ = 'plugin.permission.FILE:READ';
const PERM_FILE_WRITE = 'plugin.permission.FILE:WRITE';

// Only two: READ (the note) and WRITE (the exports). No DELETE (temp renders
// live in the plugin's private dir); INTERNET only for Mistral, asked on use.
const PERMS: ReadonlyArray<{perm: string; desc: string}> = [
  {
    perm: PERM_FILE_READ,
    desc: 'SuperIndex reads the note you export, 100% on-device.',
  },
  {
    perm: PERM_FILE_WRITE,
    desc: 'SuperIndex writes your PDF, TXT and PNG exports to the folder you chose.',
  },
];

let hostHasPermissionApi: boolean | null = null;

const MISSING_NATIVE_RE =
  /not a function|of null|of undefined|null is not an object|could not be found/i;

const ensure = async (permission: string, desc: string): Promise<boolean> => {
  const pm = PluginManager as unknown as {
    hasPermission: (p: string) => Promise<number>;
    requestPermission: (p: string, d?: string) => Promise<number>;
  };
  // hasPermission → 0 not granted / 1 granted;
  // requestPermission → 0 deny / 1 allow once / 2 always allow.
  const has = await pm.hasPermission(permission);
  hostHasPermissionApi = true;
  if (has === 1 || has === 2) {
    return true; // 1 = granted, 2 = always allow (was re-asked every boot)
  }
  const res = await pm.requestPermission(permission, desc);
  log(`[SuperIndex.perm] requestPermission(${permission}) -> ${res}`);
  return res === 1 || res === 2;
};

let bootPass: Promise<boolean> | null = null;

// Idempotent: the first caller runs the pass, everyone else awaits it.
export const ensurePluginPermissions = (): Promise<boolean> => {
  if (bootPass === null) {
    bootPass = (async () => {
      const denied: string[] = [];
      for (const {perm, desc} of PERMS) {
        try {
          const ok = await ensure(perm, desc);
          if (!ok) {
            denied.push(perm.replace('plugin.permission.', ''));
          }
        } catch (e) {
          const msg = String(e);
          if (hostHasPermissionApi !== true && MISSING_NATIVE_RE.test(msg)) {
            hostHasPermissionApi = false;
            log(
              `[SuperIndex.perm] no permission host for ${perm} (${msg}) — assuming granted`,
            );
          } else {
            denied.push(perm.replace('plugin.permission.', ''));
            warn(
              `[SuperIndex.perm] ${perm} check FAILED (${msg}) — treated as denied`,
            );
          }
        }
      }
      if (denied.length > 0) {
        warn(
          `[SuperIndex.perm] DENIED: ${denied.join(', ')} — file access will ` +
            'fail until granted (reinstall or re-enable the plugin to be asked again)',
        );
      }
      return denied.length === 0;
    })();
  }
  return bootPass;
};

// Asked only when the user first runs "Clean-up export folder": deleting in
// shared storage is its own permission, and exporting never needs it.
export const ensureDeletePermission = async (): Promise<boolean> => {
  try {
    return await ensure(
      'plugin.permission.FILE:DELETE',
      'SuperIndex deletes files only when you ask: older copies of your exports ("Clean-up export folder") and the backup\'s bin ("Empty the bin").',
    );
  } catch (e) {
    if (MISSING_NATIVE_RE.test(String(e))) {
      return true; // legacy host without permission API
    }
    warn(`[SuperIndex.perm] FILE:DELETE check failed (${String(e)})`);
    return false;
  }
};

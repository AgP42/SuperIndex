// v0.14.2: the memories of the SD card copy and of the kDrive upload (which
// files they already hold) travel with the cache backup. Pure, so tested.
export type CopyState = {
  copied?: Record<string, {size: number; mtime: number}>;
  denied?: Record<string, {size: number; mtime: number}>;
  verifyNext?: boolean; // the next run compares with the card / kDrive
  [k: string]: unknown;
};

// Backup + this install, this install winning (it is the more recent). The
// backup may describe another card, another kDrive or an older state, so the
// next run checks what is really there (verifyNext) before trusting it. The
// old "the system refused it" verdicts are not restored: the next run tries
// those files again.
export const mergeCopyState = (
  backup: CopyState,
  local: CopyState,
): CopyState => ({
  ...backup,
  ...local,
  copied: {...(backup.copied ?? {}), ...(local.copied ?? {})},
  denied: local.denied ?? {},
  verifyNext: true,
});

export const isCopyState = (o: unknown): o is CopyState =>
  o !== null &&
  typeof o === 'object' &&
  typeof (o as CopyState).copied === 'object' &&
  (o as CopyState).copied !== null;

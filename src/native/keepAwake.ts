// Keep the Manta awake for the length of a run (device log 2026-09-27:
// "Going to sleep due to timeout" in the middle of a headings pass, after
// which every host call failed). The NATIVE side holds the ref-count and one
// wake lock (window-flag fallback); this is a thin, failure-tolerant wrapper.
// Returns how the hold was obtained ('none' = nothing worked: warn the user).
import {overlayModule as native} from './overlayModule';

export const keepAwakeAcquire = async (): Promise<string> => {
  try {
    const r = await native()?.keepAwake?.(true);
    return r?.via ?? 'none';
  } catch {
    return 'none';
  }
};
export const keepAwakeRelease = async (): Promise<void> => {
  await native()
    ?.keepAwake?.(false)
    .catch(() => undefined);
};

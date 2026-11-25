// Heartbeat-backed sleep.
// RN freezes JS timers while the plugin view is backgrounded, but NATIVE
// events still reach JS: the overlay module emits `SuperIndexHeartbeat`
// every 2.5 s on a main-looper Handler once heartbeatOn() was called.
// sleepHybrid resolves on whichever comes first: the plain timer (foreground)
// or the first heartbeat past the deadline (frozen-timer state).
import {DeviceEventEmitter} from 'react-native';
import {setSleepImpl} from '../core/util/sleep';
import {overlayModule as native} from './overlayModule';

const HEARTBEAT_EVENT = 'SuperIndexHeartbeat';

const sleepHybrid = (ms: number): Promise<void> =>
  new Promise<void>(resolve => {
    const deadline = Date.now() + ms;
    let done = false;
    let sub: {remove: () => void} | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (): void => {
      if (done) {
        return;
      }
      done = true;
      sub?.remove();
      if (timer !== null) {
        clearTimeout(timer);
      }
      resolve();
    };
    try {
      sub = DeviceEventEmitter.addListener(HEARTBEAT_EVENT, () => {
        if (Date.now() >= deadline) {
          finish();
        }
      });
    } catch {
      sub = null;
    }
    timer = setTimeout(finish, ms);
  });

// Boot: route every engine sleep through the heartbeat. The heartbeat itself
// is NOT started here (audit 2026-09-06: it ticked every 2.5 s from boot, for
// nothing — ~34 000 wake-ups a day). The overlay window starts/stops it
// natively while open; the attended run turns it on and off around itself.
export const installHybridSleep = (): void => {
  setSleepImpl(sleepHybrid);
};

let heartbeatUsers = 0;
export const heartbeatAcquire = async (): Promise<void> => {
  heartbeatUsers++;
  if (heartbeatUsers === 1) {
    await native()
      ?.heartbeatOn?.()
      .catch(() => undefined);
  }
};
export const heartbeatRelease = async (): Promise<void> => {
  heartbeatUsers = Math.max(0, heartbeatUsers - 1);
  if (heartbeatUsers === 0) {
    await native()
      ?.heartbeatOff?.()
      .catch(() => undefined);
  }
};

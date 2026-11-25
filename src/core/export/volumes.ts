// v0.16.0: which external volume is the SD card and which are USB drives
// (a DJI Mic plugged in shows up as one). Android gives an app folder only
// on the tablet's own storage (the SD card), never on a USB drive: that
// tells them apart. Before, the first external volume was taken as the SD
// card — with a mic plugged in, the SD copy could have gone onto the mic.
export type Volume = {path: string; desc: string};

const under = (root: string, p: string): boolean => p.startsWith(`${root}/`);

export const splitVolumes = (
  roots: readonly string[],
  appDirs: readonly string[],
  volumes: readonly Volume[],
): {sd: string | null; usb: string[]} => {
  const ext = roots.filter(r => !r.startsWith('/storage/emulated'));
  const desc = (r: string): string =>
    volumes.find(v => v.path === r)?.desc ?? '';
  const isUsb = (r: string): boolean => /usb/i.test(desc(r));
  const withApp = ext.filter(r => appDirs.some(a => under(r, a)) && !isUsb(r));
  const sd =
    withApp[0] ??
    (appDirs.length === 0 ? ext.find(r => !isUsb(r)) ?? null : null);
  return {sd, usb: ext.filter(r => r !== sd)};
};

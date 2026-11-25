import {splitVolumes} from './volumes';

describe('volumes', () => {
  const SD = '/storage/1234-ABCD';
  const MIC = '/storage/5DAF-A167';
  it('tells the SD card from a USB drive by its app folder', () => {
    expect(
      splitVolumes(
        ['/storage/emulated/0', MIC, SD],
        [`${SD}/Android/data/x/files`],
        [
          {path: MIC, desc: 'Generic USB drive'},
          {path: SD, desc: 'SD card'},
        ],
      ),
    ).toEqual({sd: SD, usb: [MIC]});
  });
  it('never takes a USB drive for the SD card', () => {
    expect(splitVolumes([MIC], [], [{path: MIC, desc: 'USB drive'}])).toEqual({
      sd: null,
      usb: [MIC],
    });
    // a volume without an app folder while others have one is not the SD card
    expect(
      splitVolumes([MIC], ['/storage/emulated/0/Android/data/x'], []),
    ).toEqual({sd: null, usb: [MIC]});
  });
  it('falls back to the old rule when Android gives no app folder', () => {
    expect(splitVolumes([SD], [], [])).toEqual({sd: SD, usb: []});
  });
});

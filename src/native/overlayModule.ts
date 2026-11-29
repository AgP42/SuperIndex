// The ONE typed accessor for the plugin's native module (SuperIndexOverlay).
// Every native call site imports this instead of re-declaring its own
// NativeModules shape (final review 2026-09-27: eight ad-hoc copies).
import {NativeModules} from 'react-native';

export type NativeResult = {success?: boolean; code?: string; message?: string};

export type OverlayModule = {
  // window
  open: (w: number, h: number, x: number, y: number) => Promise<NativeResult>;
  close: () => Promise<NativeResult>;
  move: (x: number, y: number) => Promise<NativeResult>;
  resize: (w: number, h: number) => Promise<NativeResult>;
  setPanelFocusable: (on: boolean) => Promise<NativeResult>;
  getScreenSize: () => Promise<{
    success?: boolean;
    width?: number;
    height?: number;
  }>;
  openNoteAt: (path: string, page1: number) => Promise<NativeResult>;
  // heartbeat + keep-awake
  heartbeatOn: () => Promise<boolean>;
  heartbeatOff: () => Promise<boolean>;
  keepAwake: (on: boolean) => Promise<{success?: boolean; via?: string}>;
  // files
  readFileUtf8: (p: string) => Promise<NativeResult & {data?: string}>;
  writeFileUtf8: (p: string, content: string) => Promise<NativeResult>;
  readFileRange: (
    p: string,
    offset: number,
    length: number,
  ) => Promise<NativeResult & {bytesB64?: string; fileSize?: number}>;
  mkdirs: (p: string) => Promise<NativeResult>;
  // 1.3.12: every file under a folder in one call (names starting with "."
  // and the paths in `skip` left out); paths joined by "\n"
  walkTree?: (
    root: string,
    skip: string[],
  ) => Promise<
    NativeResult & {
      count?: number;
      paths?: string;
      sizes?: number[];
      mtimes?: number[];
    }
  >;
  listDir: (p: string) => Promise<
    NativeResult & {
      entries?: Array<{
        name: string;
        isDir: boolean;
        size: number;
        mtime?: number;
      }>;
    }
  >;
  listStorageVolumes: () => Promise<
    NativeResult & {
      roots?: string[];
      appDirs?: string[];
      // v0.16.0: each volume, to tell the SD card from a USB drive
      volumes?: Array<{
        path: string;
        desc: string;
        removable: boolean;
        state: string;
      }>;
    }
  >;
  // v0.16.0: audio (DJI Mic .wav → AAC → Voxtral). Since 0.16.2 the file is
  // raw ADTS .aac: MediaMuxer (.m4a) hung in stop() on the Manta.
  encodeAudioAac?: (
    src: string,
    dst: string,
    outRate: number,
    bitrate: number,
    tracePath: string, // each step appended there ('' = none)
  ) => Promise<
    NativeResult & {
      ms?: number;
      inBytes?: number;
      inRate?: number;
      inChannels?: number;
      inBits?: number;
      inFormat?: string;
      outRate?: number;
      bitrate?: number;
      seconds?: number;
      bytes?: number;
    }
  >;
  copyToClipboard?: (text: string, label: string) => Promise<NativeResult>;
  // SuperIndex 1.1: AAC (ADTS) tools for the recordings
  extractAdts?: (
    src: string,
    dst: string,
  ) => Promise<
    NativeResult & {
      seconds?: number;
      bytes?: number;
      rate?: number;
      channels?: number;
    }
  >;
  // 1.6: the end of an ADTS .aac from `fromSeconds` on (a looped answer)
  cutAdts?: (
    src: string,
    dst: string,
    fromSeconds: number,
  ) => Promise<NativeResult & {seconds?: number}>;
  splitAdts?: (
    src: string,
    prefix: string,
    maxSeconds: number,
  ) => Promise<
    NativeResult & {
      seconds?: number;
      parts?: Array<{path: string; seconds: number}>;
    }
  >;
  concatFiles?: (
    srcs: string[],
    dst: string,
  ) => Promise<NativeResult & {bytes?: number}>;
  postMultipart?: (
    url: string,
    bearer: string,
    fields: Array<[string, string]>,
    fileField: string,
    filePath: string,
    mime: string,
    timeoutMs: number,
  ) => Promise<NativeResult & {status?: number; body?: string; ms?: number}>;
  // export
  copyFile: (src: string, dst: string) => Promise<NativeResult>;
  // 1.4.1: two files byte for byte the same (a page's render and its image)
  sameFiles?: (
    a: string,
    b: string,
  ) => Promise<NativeResult & {same?: boolean}>;
  renameFile: (src: string, dst: string) => Promise<NativeResult>;
  rotatePng: (path: string, degrees: number) => Promise<NativeResult>;
  getClipboardText: () => Promise<NativeResult & {text?: string}>;
  postJsonWithFile: (
    url: string,
    bearer: string,
    template: string,
    dataFilePath: string,
    timeoutMs: number,
  ) => Promise<NativeResult & {status?: number; body?: string}>;
  webdav?: (
    method: string,
    url: string,
    user: string,
    pass: string,
    headers: Record<string, string> | null,
    body: string | null,
    uploadPath: string | null,
    timeoutMs: number,
  ) => Promise<
    NativeResult & {
      status?: number;
      body?: string;
      ms?: number;
      headers?: string;
    }
  >; // v0.12.0
  fileExists: (
    p: string,
  ) => Promise<NativeResult & {exists?: boolean; isDir?: boolean}>;
  deleteFile: (p: string) => Promise<NativeResult>;
  deleteEmptyDir?: (p: string) => Promise<NativeResult>; // v0.8.0
  appendFileUtf8: (p: string, content: string) => Promise<NativeResult>;
  memInfo: () => Promise<
    NativeResult & {
      availMb?: number;
      totalMb?: number;
      low?: boolean;
      heapMb?: number;
      nativeMb?: number;
    }
  >;
  // .note walkers
  walkNote: (p: string) => Promise<NativeResult & {json?: string}>;
  noteStamps: (paths: string[]) => Promise<Record<string, string>>;
  // 1.12: titles, links (JSON), and each note's FILE_ID
  noteDetails?: (p: string) => Promise<NativeResult & {json?: string}>;
  noteFileIds?: (paths: string[]) => Promise<Record<string, string>>;
};

// undefined off-device (tests) or on a host without the module.
export const overlayModule = (): Partial<OverlayModule> | undefined =>
  (NativeModules as {SuperIndexOverlay?: Partial<OverlayModule>})
    .SuperIndexOverlay;

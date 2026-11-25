// The document on screen.
import {PluginCommAPI} from 'sn-plugin-lib';
import {resultString} from './hostApi';

// The document the host currently shows (null when nothing / unknown).
export const currentFilePath = async (): Promise<string | null> =>
  resultString(
    await (PluginCommAPI as any).getCurrentFilePath().catch(() => null),
  );

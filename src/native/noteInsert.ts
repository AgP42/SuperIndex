// SuperIndex 1.3: the reader's Copy (the Android clipboard; paste with a
// long press). (1.4: "Insert into the open note" removed.)
import {overlayModule} from './overlayModule';

export const copyText = async (text: string): Promise<boolean> =>
  (
    await overlayModule()
      ?.copyToClipboard?.(text, 'SuperIndex')
      .catch(() => null)
  )?.success === true;

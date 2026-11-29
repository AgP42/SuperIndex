// Opens the floating panel (the native overlay window hosting Panel.tsx):
// from the toolbar button, and from the Batch export screen, whose progress
// is followed in the panel above the note.
import {PixelRatio} from 'react-native';
import {overlayModule} from './overlayModule';
import {readSettings} from './settings';
import {log, warn} from '../core/util/log';
import {panelView, setPanelView, type PanelMode} from './panelMode';

const TAG = '[SuperIndex]';
export const PANEL_W_DP = 540;

// v0.6: Search opens as the thin bar; Export as the export form.
export const openPanel = async (mode: PanelMode = 'export'): Promise<void> => {
  setPanelView(
    mode === 'search' ? {mode, compact: false, focus: true} : {mode},
  );
  const native = overlayModule();
  if (!native || typeof native.open !== 'function') {
    warn(`${TAG} native overlay module missing — cannot open the panel`);
    return;
  }
  // Physical pixels; the panel resizes itself to its content once mounted.
  let ratio = 2;
  try {
    ratio = PixelRatio.get();
  } catch {
    // default
  }
  const w = Math.round(PANEL_W_DP * ratio) + 4;
  const h = 900;
  let x = 0;
  let y = 120;
  try {
    const sz = await native.getScreenSize?.();
    if (sz && typeof sz.width === 'number' && sz.width > 0) {
      x = Math.max(0, sz.width - w - 40);
    }
    const st = await readSettings();
    if (st.panel) {
      x = st.panel.x;
      y = st.panel.y;
    }
  } catch {
    // defaults
  }
  const r = await native.open(w, h, x, y).catch(e => ({error: String(e)}));
  log(`${TAG} overlay open → ${JSON.stringify(r)}`);
  if (mode !== 'search') {
    // the pen keeps reaching the note (the search asks for the keyboard)
    await native.setPanelFocusable?.(false).catch(() => undefined);
  }
};

// 1.7: the keyboard for a text typed in the window (a correction in the
// reader): the window takes the pen while it is asked; then back to what
// the mode wants (the search keeps it, the export gives it to the note).
export const panelKeyboard = (on: boolean): void => {
  overlayModule()
    ?.setPanelFocusable?.(on || panelView().mode === 'search')
    .catch(() => undefined);
};

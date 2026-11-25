// e-ink theme: high-contrast black on white, thick borders, invert-on-select,
// no animation — the shared look across the plugin family. Text size scales
// with the user's setting (SuperDashboard convention: bigger text = bigger tap
// targets), delivered via a context + per-render StyleSheet factory.
import React from 'react';

export const C = {
  bg: '#ffffff',
  fg: '#000000',
  dim: '#555555',
  line: '#000000',
  faint: '#dddddd',
  chipOn: '#000000',
  chipOnText: '#ffffff',
  chipOff: '#ffffff',
  chipOffText: '#000000',
};

export type Sizes = {
  scale: number;
  tiny: number;
  small: number;
  font: number;
  big: number;
  huge: number;
  pad: number;
  gap: number;
  radius: number;
  touch: number;
};

// scale ∈ {0.85 (S), 1 (M), 1.2 (L), 1.45 (XL)}. Fonts scale fully; padding a
// little; touch targets never below 44 and grow with scale.
export const makeSizes = (scale = 1): Sizes => ({
  scale,
  tiny: Math.round(11 * scale),
  small: Math.round(13 * scale),
  font: Math.round(16 * scale),
  big: Math.round(20 * scale),
  huge: Math.round(26 * scale),
  pad: Math.round(12 * (0.6 + 0.4 * scale)),
  gap: Math.round(8 * (0.6 + 0.4 * scale)),
  radius: 6, // every button and the window's corners (v0.7 design review)
  touch: Math.max(44, Math.round(44 * scale)),
});

export const SCALE_STEPS: Array<{label: string; value: number}> = [
  {label: 'S', value: 0.85},
  {label: 'M', value: 1},
  {label: 'L', value: 1.2},
  {label: 'XL', value: 1.45},
];

// Default (M) so a component used outside a provider still renders sanely.
export const ScaleContext = React.createContext<Sizes>(makeSizes(1));
export const useSizes = (): Sizes => React.useContext(ScaleContext);

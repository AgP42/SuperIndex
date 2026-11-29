// What the floating window shows (v0.6): the export, or the search — as a
// thin bar (compact) or the full window. The toolbar buttons set it before
// opening the window; the window follows it.
export type PanelMode = 'export' | 'search';
// focus (1.6): the toolbar's "Search" asks for the full window, keyboard ready
export type PanelView = {mode: PanelMode; compact: boolean; focus?: boolean};

let view: PanelView = {mode: 'export', compact: true};
const listeners = new Set<(v: PanelView) => void>();

export const panelView = (): PanelView => view;

export const setPanelView = (v: Partial<PanelView>): void => {
  view = {...view, ...v};
  listeners.forEach(fn => fn(view));
};

export const subscribePanelView = (
  fn: (v: PanelView) => void,
): (() => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

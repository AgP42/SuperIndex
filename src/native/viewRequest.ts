// Which screen the full-screen view should show when the panel opens it:
// the settings (⚙) or the batch export (the notes to choose).
export type ViewName = 'settings' | 'batch';

let pending: ViewName | null = null;
const listeners = new Set<(v: ViewName) => void>();

export const requestView = (v: ViewName): void => {
  pending = v;
  listeners.forEach(fn => fn(v));
};

// The request, once (the view takes it when it mounts).
export const takeViewRequest = (): ViewName | null => {
  const v = pending;
  pending = null;
  return v;
};

// A view already mounted follows later requests.
export const subscribeViewRequest = (
  fn: (v: ViewName) => void,
): (() => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

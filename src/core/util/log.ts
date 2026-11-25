// Diagnostic logging (logcat). Always on: the plugin's journal file is what
// the user reads; these lines are for a developer with a cable.
export const log = (...args: unknown[]): void => {
  console.log(...args);
};
export const warn = (...args: unknown[]): void => {
  console.warn(...args);
};
// The same as log (nothing is silenced): marks the boot line and the lines a
// user is asked to look for in a log.
export const logAlways = log;

/**
 * SuperIndex: entry point.
 *
 * One toolbar button, "Export & Search" (NOTE, DOC, showType 0 = no host
 * UI): it opens the floating window (Panel.tsx) in the tab last used,
 * Export (every new and modified note) or Search (the thin bar). The
 * full-screen App holds the settings, shown from the window via
 * showPluginView.
 */
import {AppRegistry, Image} from 'react-native';
import App from './App';
import Panel from './Panel';
import {name as appName} from './app.json';
import {PluginManager} from 'sn-plugin-lib';
import {ensurePluginPermissions} from './src/native/permissions';
import {installHybridSleep} from './src/native/hybridSleep';
import {setSettingsGate} from './src/native/settings';
import {log, logAlways} from './src/core/util/log';
import {openPanel} from './src/native/panelWindow';
import {panelView} from './src/native/panelMode';
import {loadUserTexts} from './src/native/userTexts';

const TAG = '[SuperIndex]';
const BUTTON_ID = 100;

logAlways(`${TAG} index.js loaded`);

PluginManager.init();

// Waits that survive RN freezing JS timers while the note app is in front.
installHybridSleep();

// Declared permissions must be granted at runtime, before any file call.
setSettingsGate(() => ensurePluginPermissions());
ensurePluginPermissions()
  .then(ok => log(`${TAG} permissions granted: ${ok}`))
  .catch(() => {});

// 1.5.3: the reference texts (glossaries, prompts) into memory once, not read
// per request (migrates the MyStyle files of <= 1.5.2 on first launch).
loadUserTexts().catch(() => {});

AppRegistry.registerComponent(appName, () => App);
AppRegistry.registerComponent('SuperIndexPanel', () => Panel);

PluginManager.registerButtonListener({
  onButtonPress(event) {
    log(`${TAG} button event: ${JSON.stringify(event)}`);
    if (event && (event.id === BUTTON_ID || event.id === String(BUTTON_ID))) {
      openPanel(panelView().mode);
    }
  },
});

PluginManager.registerButton(1, ['NOTE', 'DOC'], {
  id: BUTTON_ID,
  name: 'Export & Search',
  icon: Image.resolveAssetSource(require('./assets/icon.png')).uri,
  showType: 0,
});

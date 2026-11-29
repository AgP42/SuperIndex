/**
 * SuperIndex: entry point.
 *
 * 1.6: two toolbar buttons (NOTE, DOC, showType 0 = no host UI), one
 * floating window (Panel.tsx): "Export all" opens it on the Export tab, "Search"
 * on the search, keyboard ready. Pressing the other one switches the window;
 * a running Do all goes on. The full-screen App holds the settings, shown
 * from the window via showPluginView.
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
import {loadUserTexts} from './src/native/userTexts';

const TAG = '[SuperIndex]';
const BUTTON_ID = 100; // Do all (the id of the one button before 1.6)
const SEARCH_ID = 101;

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
    const id = event ? Number(event.id) : NaN;
    if (id === BUTTON_ID) {
      openPanel('export');
    } else if (id === SEARCH_ID) {
      openPanel('search');
    }
  },
});

PluginManager.registerButton(1, ['NOTE', 'DOC'], {
  id: BUTTON_ID,
  name: 'Export all',
  icon: Image.resolveAssetSource(require('./assets/doall.png')).uri,
  showType: 0,
});
PluginManager.registerButton(1, ['NOTE', 'DOC'], {
  id: SEARCH_ID,
  name: 'Search',
  icon: Image.resolveAssetSource(require('./assets/search.png')).uri,
  showType: 0,
});

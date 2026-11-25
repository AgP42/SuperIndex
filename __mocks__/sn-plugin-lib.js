// Jest mock for the host SDK (ESM in node_modules, and there is no device in
// a unit test). Enough surface for the hooks and the pure engine glue.
const noop = async () => ({success: false});
module.exports = {
  PluginManager: {
    init: jest.fn(),
    getPluginDirPath: jest.fn(async () => null),
    registerButton: jest.fn(),
    registerButtonListener: jest.fn(),
    closePluginView: jest.fn(),
    showPluginView: jest.fn(),
    hasPermission: jest.fn(async () => 0),
    requestPermission: jest.fn(async () => 0),
  },
  PluginFileAPI: {getElements: noop, getPageSize: noop, getElementCounts: noop, generateNotePng: noop},
  PluginCommAPI: {recognizeElements: noop, getCurrentFilePath: noop, getCurrentPageNum: noop, getPageDisplaySize: noop, jumpToPage: noop},
  PluginDocAPI: {getCurrentDocText: noop, getCurrentTotalPages: noop, generateCurrentDocImage: noop},
  PluginNoteAPI: {saveCurrentNote: noop},
  FileUtils: {deleteFile: jest.fn(async () => true), makeDir: jest.fn(async () => true)},
};

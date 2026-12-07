/**
 * SuperIndex full-screen view: the settings, set once. Opened from the
 * floating window's ⚙ button (showPluginView).
 */
import {refreshPackage} from './src/native/changePackage';
import {writeCheckBat, writePcGuides} from './src/native/exportIndex';
import React, {useEffect, useRef, useState} from 'react';
import {
  Dimensions,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {PluginManager} from 'sn-plugin-lib';
import {
  C,
  SCALE_STEPS,
  ScaleContext,
  makeSizes,
  useSizes,
} from './src/ui/theme';
import {T, dp} from './src/ui/dimens';
import type {KeyView} from './src/core/mistral/keyRing';
import {
  Btn,
  Check,
  Chip,
  Choice,
  Field,
  Label,
  PartRule,
  SavedField,
  Section,
} from './src/ui/kit';
import {
  DEFAULTS,
  confirmSettings,
  readSettings,
  subscribeSettings,
  updateSettings,
  type Settings,
  AUDIO_FORMATS,
  NOTE_ROOTS,
  folderName,
  USER_DIR,
  pcFolderOf,
  pcRootOf,
} from './src/native/settings';
import {listDirNative, listStorageVolumesNative} from './src/native/fs';
import {overlayModule} from './src/native/overlayModule';
import {isNoteName} from './src/core/util/docPath';
import {plural} from './src/core/util/text';
import {
  deleteFiles,
  scanCleanup,
  writeReadme,
  type CleanupFile,
} from './src/native/folderTools';
import {
  listKeys,
  pickKeySlot,
  removeKeySlot,
  resetKeys,
  renameKeySlot,
  saveKey,
  subscribeKeys,
} from './src/native/mistralNative';
import {modelSpec} from './src/core/mistral/transcribe';
import {readTextFileUtf8, writeTextAtomic} from './src/native/fs';
import {templateFile} from './src/native/mdRules';
import {
  exportUserText,
  getUserText,
  importUserText,
  setUserText,
  subscribeUserTexts,
  USER_TEXTS,
  type UserTextName,
} from './src/native/userTexts';
import {
  exampleMd,
  rebuildAll,
  recordingsWithoutTopics,
  topicsForAll,
} from './src/native/mdRebuild';
import {DEFAULT_TOPICS_PROMPT} from './src/core/audio/voxtral';
import {MdReader} from './src/ui/reader/MdReader';
import {
  DEFAULT_TEMPLATE,
  MD_FIELDS,
  type MdKind,
  type MdRules,
} from './src/core/export/mdBuild';
import {README_NAME} from './src/core/export/readme';
import {
  exportBackup,
  importBackup,
  needsImport,
  readBackupInfo,
  type BackupInfo,
} from './src/native/backup';
import {isExcluded, toggleExclusion} from './src/core/export/exclude';
import {openPanel} from './src/native/panelWindow';
import {
  INTERNAL as SD_INTERNAL,
  copyToSd,
  sdSkipped,
  findSdCard,
  readSdCopyInfo,
  type SdCopyInfo,
  checkSdClean,
  sdCleanToBin,
  sdBinInfo,
  emptySdBin,
  type BinInfo,
  type CleanCheck,
} from './src/native/sdCopy';
import {BIN_DIR, isBigClean} from './src/core/export/cleanPlan';
import {keepAwakeAcquire, keepAwakeRelease} from './src/native/keepAwake';
import {
  clearKDriveAuth,
  KDRIVE_LOG,
  getKDriveAuth,
  kdriveLog,
  saveKDriveAuth,
  testKDrive,
  type TestLine,
} from './src/native/kdrive';
import {type KDriveAuth} from './src/core/kdrive/webdav';
import {
  isKDriveRunning,
  readKDriveInfo,
  uploadToKDrive,
  type KDriveInfo,
  checkKDriveClean,
  kdriveCleanToBin,
  kdriveBinInfo,
  emptyKDriveBin,
} from './src/native/kdriveCopy';
import {eta, mb as mbLong} from './src/native/afterExport';
import {subscribeViewRequest, takeViewRequest} from './src/native/viewRequest';
import {isRunning} from './src/native/exportJob';
import {ymd, hm} from './src/core/export/naming';
import {ManageAudio} from './src/ui/manage/ManageAudio';
import {ManageNotes} from './src/ui/manage/ManageNotes';

const INTERNAL = '/storage/emulated/0';

const closeView = (): void => {
  try {
    (PluginManager as any).closePluginView();
  } catch {}
};
// Back to the floating window (the settings cover it).
const toWindow = (): void => {
  closeView();
  openPanel();
};
const shortDir = (p: string): string =>
  p
    .replace(/^\/storage\/emulated\/0\/?/, 'Internal storage/')
    .replace(/\/$/, '');

export default function App(): React.JSX.Element {
  const [s, setS] = useState<Settings>(DEFAULTS);
  const [picking, setPicking] = useState<null | 'dest' | 'audio'>(null);
  // 1.8: the panel's ⚙ while this view stays mounted: the settings as they
  // were (the category, a copy running and its Stop), a folder picker closed
  useEffect(
    () =>
      subscribeViewRequest(() => {
        takeViewRequest();
        setPicking(null);
      }),
    [],
  );
  // 1.7.1: the waiting change package follows the PC settings, whatever
  // changed them (saved here, a backup imported, a reset)
  const pcKey = `${s.pcRoot}|${s.pcFolder}`;
  const pcSeen = useRef<string | null>(null);
  const loaded = useRef(false); // the defaults are not the user's settings
  useEffect(() => {
    if (!loaded.current) {
      return;
    }
    if (pcSeen.current !== null && pcSeen.current !== pcKey) {
      refreshPcPackage(s).catch(() => undefined);
    }
    pcSeen.current = pcKey;
  }, [pcKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    takeViewRequest();
    const load = (): void => {
      readSettings().then(v => {
        loaded.current = true;
        setS(v);
      });
    };
    load();
    return subscribeSettings(load);
  }, []);
  return (
    <ScaleContext.Provider value={makeSizes(s.textScale)}>
      <View style={{flex: 1, backgroundColor: C.bg}}>
        {/* 1.8: the settings stay mounted under a folder picker (a copy
            running keeps its Stop) */}
        <View style={{flex: 1, display: picking === null ? 'flex' : 'none'}}>
          <SettingsScreen
            s={s}
            onPickFolder={() => setPicking('dest')}
            onPickAudio={() => setPicking('audio')}
          />
        </View>
        {picking !== null && (
          <FolderPicker
            title={
              picking === 'dest'
                ? 'Export root: which folder?'
                : 'Recordings in which folder?'
            }
            start={picking === 'dest' ? s.folder : '/storage/emulated/0'}
            onPick={f => {
              updateSettings(
                picking === 'dest'
                  ? {folder: f}
                  : {audioFolders: [...s.audioFolders.filter(x => x !== f), f]},
              );
              setPicking(null);
            }}
            onCancel={() => setPicking(null)}
          />
        )}
      </View>
    </ScaleContext.Provider>
  );
}

function Header(props: {
  title: string;
  right: React.ReactNode;
}): React.JSX.Element {
  const z = useSizes();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingHorizontal: z.pad,
        minHeight: z.touch + 16,
        borderBottomWidth: 2,
        borderColor: C.line,
      }}>
      <Text
        style={{flex: 1, fontSize: z.huge, fontWeight: '700', color: C.fg}}
        numberOfLines={1}>
        {props.title}
      </Text>
      {props.right}
    </View>
  );
}

// SuperIndex 1.0.2: the settings drawn as the flow (design canvas
// "Réglages SuperIndex"). The home is the diagram: one tree, then a branch
// per kind of file (.note, .pdf, .epub, audio), then the common output and
// what every branch shares. A box with › opens its page; "automatic" boxes
// have nothing to set.
type Page =
  | 'sources'
  | 'images'
  | 'transcript'
  | 'build'
  | 'export'
  | 'pc'
  | 'backup'
  | 'shared'
  | 'audio-sources'
  | 'audio-prepare'
  | 'audio-transcript'
  | 'audio-build'
  | 'manage-audio'
  | 'manage-notes';

// 1.8: the settings in six categories (a rail on the left, as the tablet's
// own settings); each shows its pages one under the other.
type Cat =
  | 'notes'
  | 'recordings'
  | 'manage'
  | 'layout'
  | 'backups'
  | 'pc'
  | 'accounts';
const CATS: Array<{k: Cat; label: string; pages: Page[]}> = [
  {k: 'notes', label: 'Notes', pages: ['sources', 'images', 'transcript']},
  {
    k: 'recordings',
    label: 'Recordings',
    pages: ['audio-sources', 'audio-prepare', 'audio-transcript'],
  },
  // 1.13: the transcripts and the audio kept, and what to do with them
  {
    k: 'manage',
    label: 'Manage transcripts',
    pages: ['manage-notes', 'manage-audio'],
  },
  {k: 'layout', label: 'Page layout (.md)', pages: ['build', 'audio-build']},
  {k: 'backups', label: 'Export & backups', pages: ['export', 'backup']},
  {k: 'pc', label: 'PC Pro & Copilot', pages: ['pc']},
  {k: 'accounts', label: 'Accounts', pages: ['shared']},
];
const catOf = (p: Page): Cat =>
  CATS.find(c => c.pages.includes(p))?.k ?? 'notes';

// The page shown, kept while a folder picker covers the screen.
let lastCat: Cat = 'notes';

function SettingsScreen(props: {
  s: Settings;
  onPickFolder: () => void;
  onPickAudio: () => void;
}): React.JSX.Element {
  const z = useSizes();
  const {s} = props;
  const set = (patch: Partial<Settings>): void => {
    updateSettings(patch);
  };
  const [cat, setCat] = useState<Cat>(lastCat);
  // 1.8: a category opened stays mounted (hidden) while another is shown:
  // a copy running there keeps its Stop, each keeps its scroll
  const [opened, setOpened] = useState<Cat[]>([lastCat]);
  const go = (p: Page): void => {
    const c = catOf(p);
    lastCat = c;
    setCat(c);
    setOpened(o => (o.includes(c) ? o : [...o, c]));
  };
  // the rail's marks: what is set up (✓) or missing (⚠)
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [kdOk, setKdOk] = useState<boolean | null>(null);
  useEffect(() => {
    const look = (): void => {
      listKeys()
        .then(r => setHasKey(r !== null && r.slots.some(Boolean)))
        .catch(() => undefined);
    };
    look();
    return subscribeKeys(look);
  }, []);
  // kDrive ticked but not connected: the rail warns (each category change)
  useEffect(() => {
    getKDriveAuth()
      .then(a => setKdOk(a !== null))
      .catch(() => undefined);
  }, [cat]);
  const mark: Record<Cat, string> = {
    notes: '✓',
    recordings: s.audioUsb || s.audioFolders.length > 0 ? '✓' : '',
    manage: '',
    layout: '✓', // nothing to set: the defaults work as they are
    backups:
      s.autoKDrive && kdOk === false
        ? '⚠'
        : s.autoCacheBackup || s.autoSdCopy || s.autoKDrive
        ? '✓'
        : '',
    pc: s.pcFolder !== '' ? '✓' : '',
    accounts: hasKey === false ? '⚠' : hasKey ? '✓' : '',
  };
  const hint = {
    fontSize: z.small,
    color: C.dim,
    lineHeight: z.font + 4,
    marginTop: 4,
  };
  const titles: Record<Page, string> = {
    sources: 'Which notes',
    images: 'Page images of the notes',
    transcript: 'Transcript of the notes',
    build: 'Build the .md of the notes',
    export: 'Export folder',
    pc: 'PC Pro & Copilot',
    backup: 'Backups',
    shared: 'Account, tools & display',
    'audio-sources': 'Which recordings',
    'audio-prepare': 'Prepare the recordings',
    'audio-transcript': 'Transcript of the recordings',
    'audio-build': 'Build the .md of the recordings',
    'manage-audio': 'Recordings',
    'manage-notes': 'Notes',
  };
  const pageBody = (page: Page): React.ReactNode => {
    switch (page) {
      case 'sources':
        return (
          <Section title="One tree">
            <Text style={hint}>
              Ticked: exported and sent to Mistral. Unticked: private, never
              read, sent or written; only its name stays in Search. A new note
              follows its folder's tick.
            </Text>
            <SourcesTree
              excluded={s.excluded}
              onToggle={p => set({excluded: toggleExclusion(p, s.excluded)})}
            />
          </Section>
        );
      case 'images':
        return (
          <Section title="Page images">
            <Check
              label="PNG, one per page"
              hint="pages/<Note>_p001.png · Copilot opens it to check a passage"
              on={s.png}
              onPress={() => set({png: !s.png})}
            />
            <Text style={hint}>Only new or changed pages are drawn again.</Text>
          </Section>
        );
      case 'transcript':
        return (
          <>
            <MistralSection s={s} set={set} part="transcript" />
            <View style={{paddingHorizontal: dp(24)}}>
              <Btn label="Accounts ›" onPress={() => go('shared')} />
            </View>
          </>
        );
      case 'build':
        return <BuildRules kind="notes" s={s} set={set} />;
      case 'export':
        return (
          <>
            <Section title="Export root">
              <View
                style={{flexDirection: 'row', alignItems: 'center', gap: 10}}>
                <Text
                  style={{flex: 1, fontSize: z.font, color: C.fg}}
                  numberOfLines={2}>
                  {shortDir(s.folder)}
                </Text>
                <Btn label="Change…" onPress={props.onPickFolder} />
              </View>
              <Text style={{...hint, fontFamily: 'monospace'}}>
                {`${s.folder.slice(
                  s.folder.lastIndexOf('/') + 1,
                )}/\n  EXPORT_FULL/  EXPORT_INDEX.md · README_COPILOT.md\n    Notes/…  (Audio/: recordings with no note)\n    Documents/…\n  EXPORT_CHANGES/  CHANGES.md · APPLY_CHANGES.bat`}
              </Text>
              <Text style={hint}>
                One folder per note or document, mirroring the tablet
                (Notes/Pro/Meeting/…). A recording linked to a note sits in that
                note's folder. The index and the README for Copilot are
                rewritten at every export.
              </Text>
            </Section>
            <CopilotAndCleanup folder={s.folder} part="cleanup" />
          </>
        );
      case 'pc':
        return (
          <>
            <Section title="Change package">
              <Check
                label="Write a change package after every export"
                on={s.changes}
                onPress={() => set({changes: !s.changes})}
              />
              <Text style={hint}>
                EXPORT_CHANGES/ gathers what changed since you last took it to
                the PC: the files, CHANGES.md and APPLY_CHANGES.bat. On the PC,
                run the .bat; then delete or empty EXPORT_CHANGES on the tablet.
                Never backed up.
              </Text>
            </Section>
            <Section title="PC copy (APPLY_CHANGES.bat)">
              <TextSetting
                label="Folder copied to the PC (inside EXPORT_FULL)"
                value={s.pcRoot}
                placeholder="Notes/Pro (empty: all of EXPORT_FULL)"
                hint="Only this folder goes to the PC; its README and index speak of it alone."
                onSave={async v => {
                  const r = pcRootOf(v);
                  if (r === '' && !/^\s*(EXPORT_FULL)?[\\/\s]*$/.test(v)) {
                    return 'Not a folder: use a path like Notes/Pro.';
                  }
                  set({pcRoot: r});
                  const there = await overlayModule()
                    ?.fileExists?.(`${s.folder}/EXPORT_FULL/${r}`)
                    .catch(() => null);
                  return r !== '' && there?.isDir !== true
                    ? `Saved, but EXPORT_FULL/${r} does not exist yet (the case matters).`
                    : 'Saved, and written in the waiting .bat.';
                }}
              />
              <TextSetting
                label="Its place on the PC"
                value={s.pcFolder}
                file={`${USER_DIR}/pc-folder.txt`}
                placeholder={'C:\\Users\\…\\OneDrive\\Notes'}
                hint="The Windows folder the .bat updates. Nothing is ever deleted outside it. Paste it, or put it in MyStyle/Plugins/SuperIndex/pc-folder.txt from the PC and tap From file."
                onSave={async v => {
                  const p = pcFolderOf(v);
                  if (p === '' && v.trim() !== '') {
                    return 'Not a whole Windows path: like C:\\Users\\you\\OneDrive\\Notes.';
                  }
                  set({pcFolder: p});
                  return 'Saved, and written in the waiting .bat.';
                }}
              />
            </Section>
            <CopilotAndCleanup folder={s.folder} part="readme" />
          </>
        );
      case 'backup':
        return (
          <>
            <Text
              style={{...hint, paddingHorizontal: dp(24), marginTop: z.gap}}>
              After every export, in this order, each one if ticked. Only what
              is new is copied; nothing is ever deleted without you (the bins
              are emptied by hand).
            </Text>
            <View style={{paddingHorizontal: dp(24), marginTop: z.gap}}>
              <Check
                label="After each copy, move to the bin what the tablet no longer has"
                hint="SD card and kDrive · deleted, renamed or moved files, and unticked folders · the bin is emptied by hand (Clean up)"
                on={s.autoClean}
                onPress={() => set({autoClean: !s.autoClean})}
              />
            </View>
            <PartRule label="PLUGIN CACHE" />
            <BackupSection s={s} set={set} />
            <PartRule label="SD CARD" />
            <SdCopySection s={s} set={set} />
            <CleanSection kind="sd" />
            <PartRule label="KDRIVE" />
            <KDriveSection s={s} set={set} part="copy" />
            <CleanSection kind="kdrive" />
            <PartRule label="FOLDERS TO BACK UP (SD CARD AND KDRIVE)" />
            <Section title="Choose folders to backup">
              <Text style={{fontSize: z.small, color: C.dim}}>
                To the SD card and to kDrive. Untick a folder to leave it out;
                tap a name to open it. The change packages are never copied.
              </Text>
              <SdFolders
                excluded={s.sdExcluded}
                onToggle={p =>
                  set({sdExcluded: toggleExclusion(p, s.sdExcluded)})
                }
              />
            </Section>
          </>
        );
      case 'audio-sources':
        return (
          <Section title="Where the recordings are">
            <Check
              label="USB drives"
              hint="the DJI Mic plugged into the tablet"
              on={s.audioUsb}
              onPress={() => set({audioUsb: !s.audioUsb})}
            />
            <Label>Folders</Label>
            {s.audioFolders.length === 0 ? (
              <Text style={hint}>
                None. Add one, for example an inbox on the SD card where you
                drop recordings from a PC or a phone.
              </Text>
            ) : (
              s.audioFolders.map(f => (
                <View
                  key={f}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    minHeight: z.touch,
                    borderBottomWidth: 1,
                    borderColor: C.faint,
                  }}>
                  <Text
                    style={{flex: 1, fontSize: z.font, color: C.fg}}
                    numberOfLines={2}>
                    {shortDir(f)}
                  </Text>
                  <Btn
                    label="Remove"
                    onPress={() =>
                      set({audioFolders: s.audioFolders.filter(x => x !== f)})
                    }
                  />
                </View>
              ))
            )}
            <View style={{flexDirection: 'row', marginTop: z.gap}}>
              <Btn label="Add a folder…" onPress={props.onPickAudio} />
            </View>
            <Label>Formats</Label>
            {AUDIO_FORMATS.map(f => (
              <Check
                key={f}
                label={`.${f}`}
                hint={
                  f === 'wav'
                    ? 'compressed to .aac first (the DJI Mic)'
                    : f === 'mp4'
                    ? 'a video: its sound only'
                    : 'sent as it is'
                }
                on={s.audioFormats.includes(f)}
                onPress={() =>
                  set({
                    audioFormats: s.audioFormats.includes(f)
                      ? s.audioFormats.filter(x => x !== f)
                      : [...s.audioFormats, f],
                  })
                }
              />
            ))}
          </Section>
        );
      case 'audio-prepare':
        return (
          <Section title="Prepare">
            <Text style={hint}>
              Done first by "Do all", mic plugged in (it can be unplugged right
              after). The parts of one meeting are joined; a .wav becomes a
              small .aac (30 min ≈ 7 MB).
            </Text>
            <Label>Keep on the SD card</Label>
            <Choice
              options={[
                ['aac', 'The .aac'],
                ['source', '.aac and originals'],
                ['none', 'Nothing'],
              ]}
              value={s.audioKeep}
              onChange={v => set({audioKeep: v})}
            />
            <Text style={hint}>
              In SD card/SuperIndex-Audio/2026-11/. Only on the SD card: never
              in the export folder, nor on kDrive.
            </Text>
            <View style={{marginTop: z.gap}}>
              <Check
                label="Delete the original after the transcript"
                hint="only when its audio is safe on the SD card"
                on={s.audioDeleteSource}
                onPress={() => set({audioDeleteSource: !s.audioDeleteSource})}
              />
            </View>
          </Section>
        );
      case 'audio-transcript':
        return (
          <>
            <Section title="Mistral Voxtral">
              <Text style={hint}>
                Each recording is sent in parts of 40 minutes at most, glued
                back with the minutes running on. Never sent twice.
              </Text>
              <Label>Model</Label>
              <Choice
                options={[
                  ['small', 'Voxtral Small'],
                  ['mini', 'Voxtral Mini'],
                  ['custom', 'Other…'],
                ]}
                value={s.audioModel}
                onChange={v => set({audioModel: v})}
              />
              {s.audioModel === 'custom' && (
                <View style={{marginTop: z.gap}}>
                  <SavedField
                    value={s.audioCustom}
                    onSave={t => set({audioCustom: t})}
                    placeholder="model id, e.g. voxtral-small-transcribe-3-0"
                  />
                </View>
              )}
              <Text style={hint}>
                Small: about 0.10 € per 30 minutes; the most faithful in our
                tests. Mini: a little cheaper.
              </Text>
              <Label>Language</Label>
              <Choice
                options={[
                  ['', 'Detect'],
                  ['fr', 'French'],
                  ['en', 'English'],
                  ['de', 'German'],
                ]}
                value={s.audioLanguage}
                onChange={v => set({audioLanguage: v})}
              />
              <View style={{marginTop: z.gap}}>
                <Check
                  label="Tell the speakers apart"
                  hint="Speaker 1, Speaker 2…"
                  on={s.audioDiarize}
                  onPress={() => set({audioDiarize: !s.audioDiarize})}
                />
                <Check
                  label="Send the names of the glossaries"
                  hint="the glossary below, then the notes' glossary: spells names right"
                  on={s.audioGlossary}
                  onPress={() => set({audioGlossary: !s.audioGlossary})}
                />
                {s.audioGlossary && (
                  <>
                    <Label>Audio glossary</Label>
                    <UserTextEditor
                      name={USER_TEXTS.audioGlossary}
                      placeholder="names of people, places, products said aloud, one per line"
                      hint="Reference: handwritten in the plugin, cached; the MyStyle copy (audio-glossary.txt) is moved by Export/Import. One term per line (names, places, products, acronyms as they are said). Empty: the notes' glossary is used."
                    />
                  </>
                )}
              </View>
            </Section>
            <View style={{paddingHorizontal: dp(24)}}>
              <Btn label="Accounts ›" onPress={() => go('shared')} />
            </View>
          </>
        );
      case 'audio-build':
        return (
          <>
            <AudioHeadingsSection s={s} set={set} />
            <BuildRules kind="audio" s={s} set={set} />
          </>
        );
      case 'manage-audio':
        return <ManageAudio s={s} />;
      case 'manage-notes':
        return <ManageNotes s={s} />;
      case 'shared':
        return (
          <>
            <MistralSection s={s} set={set} part="key" />
            <KDriveSection s={s} set={set} part="login" />
            <Section title="Text size">
              <Choice
                options={SCALE_STEPS.map(
                  st => [st.value, st.label] as [number, string],
                )}
                value={s.textScale}
                onChange={v => set({textScale: v})}
              />
            </Section>
          </>
        );
    }
  };
  return (
    <>
      <NativeHeader
        title="SuperIndex Settings"
        onClose={closeView}
        right="Window ›"
        onRight={toWindow}
      />
      <View style={{flex: 1, flexDirection: 'row'}}>
        <ScrollView
          style={{
            width: dp(300),
            flexGrow: 0,
            borderRightWidth: T.hair,
            borderRightColor: C.line,
          }}
          contentContainerStyle={{paddingTop: dp(10)}}
          keyboardShouldPersistTaps="handled">
          {CATS.map(c => (
            <TouchableOpacity
              key={c.k}
              onPress={() => go(c.pages[0])}
              accessibilityLabel={c.label}
              style={{
                minHeight: dp(64),
                marginHorizontal: dp(8),
                marginBottom: dp(4),
                paddingHorizontal: dp(12),
                borderWidth: dp(2),
                borderColor: cat === c.k ? C.line : 'transparent',
                flexDirection: 'row',
                alignItems: 'center',
              }}>
              <Text
                style={{
                  flex: 1,
                  fontSize: z.font,
                  fontWeight: cat === c.k ? '700' : '400',
                  color: C.fg,
                }}>
                {c.label}
              </Text>
              <Text style={{fontSize: z.font, color: C.fg}}>{mark[c.k]}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
        {CATS.filter(c => opened.includes(c.k)).map(c => (
          <ScrollView
            key={c.k}
            style={{flex: 1, display: c.k === cat ? 'flex' : 'none'}}
            keyboardShouldPersistTaps="handled">
            {s.review === true && <ReviewBanner />}
            {c.pages.map((p, i) => (
              <View key={p}>
                {i > 0 && <PartRule label={titles[p].toUpperCase()} />}
                {pageBody(p)}
              </View>
            ))}
            <View style={{height: 40}} />
          </ScrollView>
        ))}
      </View>
    </>
  );
}

// The name of a backup folder (SuperIndex 1.1.5; 1.3: in its own section).
// The plugin remembers what it copied by the tablet's files, not by folder:
// rename the folder FIRST (the card over USB, kDrive in its web page), then
// here. The other way round, it would believe everything is already in the
// new folder.
function BackupFolderName(props: {
  which: 'sd' | 'kdrive';
  s: Settings;
  set: (p: Partial<Settings>) => void;
}): React.JSX.Element {
  const z = useSizes();
  const cur = props.which === 'sd' ? props.s.sdFolder : props.s.kdriveFolder;
  const [name, setName] = useState(cur);
  const [msg, setMsg] = useState('');
  const save = (): void => {
    if (folderName(name, '') === '') {
      setMsg(
        'A name: letters, digits, spaces, . _ - only, starting with a letter or digit (one dot first hides the folder on the tablet), no "/".',
      );
      return;
    }
    props.set(
      props.which === 'sd'
        ? {sdFolder: name.trim()}
        : {kdriveFolder: name.trim()},
    );
    setMsg('Saved. The next copy uses this folder.');
  };
  const changed = name.trim() !== cur;
  return (
    <View style={{marginBottom: z.gap}}>
      <Label>
        {props.which === 'sd' ? 'Folder on the SD card' : 'Folder on kDrive'}
      </Label>
      <View style={{flexDirection: 'row', alignItems: 'center', gap: 10}}>
        <View style={{flex: 1}}>
          <Field
            value={name}
            onChangeText={setName}
            placeholder="Supernote-Backup"
          />
        </View>
        <Btn label="Save" on={changed} disabled={!changed} onPress={save} />
      </View>
      <Text style={{fontSize: z.small, color: C.dim, marginTop: 4}}>
        {msg !== ''
          ? msg
          : `To rename it without copying everything again: rename the folder itself first (${
              props.which === 'sd'
                ? 'on the card over USB'
                : 'in the kDrive web page'
            }), then type the same name here.`}
      </Text>
    </View>
  );
}

// 1.7.1: the waiting change package follows the PC settings at once.
const refreshPcPackage = async (s: Settings): Promise<void> => {
  await refreshPackage(s).catch(() => undefined);
  await writePcGuides(s).catch(() => undefined);
  await writeCheckBat(s).catch(() => undefined);
};

// 1.7: a text setting, saved by its button.
function TextSetting(props: {
  label: string;
  value: string;
  placeholder: string;
  hint: string;
  onSave: (v: string) => string | Promise<string>; // the message shown
  // 1.8.1: the value can also be read from this file (put there from the PC,
  // over USB), its first line
  file?: string;
}): React.JSX.Element {
  const z = useSizes();
  const [v, setV] = useState(props.value);
  const [msg, setMsg] = useState('');
  // 1.8.1: typing a long path with the pen is hard: paste it, or read it
  const paste = (): void => {
    overlayModule()
      ?.getClipboardText?.()
      .then(r => {
        const x = (r?.text ?? '').trim();
        if (x === '') {
          setMsg('The clipboard is empty: copy the text first.');
        } else {
          setV(x);
          setMsg('Pasted: check it, then Save.');
        }
      })
      .catch(() => setMsg('Could not read the clipboard.'));
  };
  const fromFile = (): void => {
    if (props.file === undefined) {
      return;
    }
    readTextFileUtf8(props.file)
      .then(raw => {
        const x = (raw ?? '').split(/\r?\n/)[0].trim();
        if (x === '') {
          setMsg(`Nothing in ${props.file}.`);
        } else {
          setV(x);
          setMsg('Read from the file: check it, then Save.');
        }
      })
      .catch(() => setMsg(`No file ${props.file}.`));
  };
  // the field shows what was saved (cleaned up) after Save
  useEffect(() => setV(props.value), [props.value]);
  const changed = v.trim() !== props.value;
  return (
    <View style={{marginBottom: z.gap}}>
      <Label>{props.label}</Label>
      <View style={{flexDirection: 'row', alignItems: 'center', gap: 10}}>
        <View style={{flex: 1}}>
          <Field
            value={v}
            onChangeText={setV}
            placeholder={props.placeholder}
          />
        </View>
        <Btn
          label="Save"
          on={changed}
          disabled={!changed}
          onPress={() => {
            Promise.resolve(props.onSave(v))
              .then(setMsg)
              .catch(e => setMsg((e as Error).message));
          }}
        />
      </View>
      <View style={{flexDirection: 'row', gap: 10, marginTop: 6}}>
        <Btn label="Paste" onPress={paste} />
        {props.file !== undefined && (
          <Btn label="From file" onPress={fromFile} />
        )}
      </View>
      <Text style={{fontSize: z.small, color: C.dim, marginTop: 4}}>
        {msg !== '' ? msg : props.hint}
      </Text>
    </View>
  );
}

// 1.8: shown at the top of the settings after a restore or a reset.
function ReviewBanner(): React.JSX.Element {
  const z = useSizes();
  return (
    <View
      style={{
        borderWidth: 3,
        borderColor: C.line,
        borderRadius: 8,
        padding: z.pad,
        margin: dp(18),
        gap: 6,
      }}>
      <Text style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
        ⚠ Check these settings
      </Text>
      <Text style={{fontSize: z.small, color: C.fg}}>
        They were restored from the backup, or reset (a reinstall, or a damaged
        file). Nothing is exported or copied until you confirm them. Check Notes
        above all: what is private must be unticked. After a reinstall, also
        import the backup (Export &amp; backups → Plugin cache backup → Import
        backup) so nothing is paid twice.
      </Text>
      <View style={{flexDirection: 'row'}}>
        <Btn
          label="They are right"
          on
          onPress={() => {
            confirmSettings().catch(() => false);
          }}
        />
      </View>
    </View>
  );
}

// Note/ and Document/, folder by folder: a tick per folder and per note.
// Unticked = excluded (Settings.excluded). Inside an excluded folder every
// entry is excluded with it.
const TREE_ROOT = '';
function SourcesTree(props: {
  excluded: readonly string[];
  onToggle: (path: string) => void;
}): React.JSX.Element {
  const z = useSizes();
  const [cur, setCur] = useState(TREE_ROOT);
  const [items, setItems] = useState<Array<{
    path: string;
    name: string;
    dir: boolean;
  }> | null>(null);
  useEffect(() => {
    let live = true;
    setItems(null);
    (async () => {
      if (cur === TREE_ROOT) {
        const out = [];
        for (const r of NOTE_ROOTS) {
          if ((await listDirNative(r)) !== null) {
            out.push({
              path: r,
              name: r.slice(r.lastIndexOf('/') + 1),
              dir: true,
            });
          }
        }
        return out;
      }
      return ((await listDirNative(cur)) ?? [])
        .filter(e => !e.name.startsWith('.') && (e.isDir || isNoteName(e.name)))
        .map(e => ({path: `${cur}/${e.name}`, name: e.name, dir: e.isDir}))
        .sort(
          (a, b) =>
            Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name),
        );
    })().then(l => live && setItems(l));
    return () => {
      live = false;
    };
  }, [cur]);
  const here = cur === TREE_ROOT ? 'Tablet' : cur.slice(INTERNAL.length + 1);
  const curOff = cur !== TREE_ROOT && isExcluded(cur, props.excluded);
  const up = (): void => {
    const parent = cur.slice(0, cur.lastIndexOf('/'));
    setCur(NOTE_ROOTS.includes(cur) ? TREE_ROOT : parent);
  };
  return (
    <View style={{borderTopWidth: 1, borderColor: C.line, marginTop: z.gap}}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingVertical: 4,
        }}>
        <Text style={{flex: 1, fontSize: z.font, color: C.fg}}>{here}</Text>
        {cur !== TREE_ROOT && <Btn label="↑ Up" onPress={up} />}
      </View>
      {items === null ? (
        <Text style={{fontSize: z.small, color: C.dim}}>Reading…</Text>
      ) : items.length === 0 ? (
        <Text style={{fontSize: z.small, color: C.dim}}>
          No note or folder here.
        </Text>
      ) : (
        items.map(it => {
          const own = props.excluded.includes(it.path);
          const on = !curOff && !own;
          return (
            <View
              key={it.path}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                borderBottomWidth: 1,
                borderColor: C.line,
              }}>
              <View style={{width: z.touch * 1.2}}>
                <Check
                  label=""
                  on={on}
                  onPress={() => (curOff ? undefined : props.onToggle(it.path))}
                />
              </View>
              <TouchableOpacity
                disabled={!it.dir}
                style={{
                  flex: 1,
                  minHeight: z.touch - 6,
                  justifyContent: 'center',
                }}
                onPress={() => setCur(it.path)}>
                <Text style={{fontSize: z.font, color: C.fg}}>
                  {it.dir ? it.name : it.name.replace(/\.note$/i, '')}
                  <Text style={{color: C.dim}}>
                    {!on ? '  · excluded' : ''}
                    {it.dir ? '  ›' : ''}
                  </Text>
                </Text>
              </TouchableOpacity>
            </View>
          );
        })
      )}
      {curOff && (
        <Text style={{fontSize: z.small, color: C.dim, marginTop: 4}}>
          This folder is excluded with everything in it: tick it again one level
          up.
        </Text>
      )}
    </View>
  );
}

// The native chrome (SuperStickyNote's Manager, measured on the device):
// hairline rules, a square rail row framed when selected, no black fills.
function NativeHeader(props: {
  title: string;
  onClose: () => void;
  right?: string;
  onRight?: () => void;
}): React.JSX.Element {
  return (
    <View
      style={{
        height: T.header,
        flexDirection: 'row',
        alignItems: 'center',
        borderBottomWidth: T.hair,
        borderBottomColor: C.line,
        paddingHorizontal: dp(18),
      }}>
      <TouchableOpacity
        style={{minWidth: dp(120), height: T.tap, justifyContent: 'center'}}
        onPress={props.onClose}
        accessibilityLabel="Close">
        <Text style={{fontSize: T.fsBody, color: C.fg}}>✕</Text>
      </TouchableOpacity>
      <Text
        style={{
          flex: 1,
          textAlign: 'center',
          fontSize: T.fsTitle,
          fontWeight: '700',
          color: C.fg,
        }}
        numberOfLines={1}>
        {props.title}
      </Text>
      {props.onRight !== undefined ? (
        <TouchableOpacity
          style={{
            minWidth: dp(120),
            height: T.tap,
            justifyContent: 'center',
            alignItems: 'flex-end',
          }}
          onPress={props.onRight}>
          <Text style={{fontSize: T.fsBody, color: C.fg}}>
            {props.right ?? ''}
          </Text>
        </TouchableOpacity>
      ) : (
        <View style={{minWidth: dp(120)}} />
      )}
    </View>
  );
}

function FolderPicker(props: {
  title: string;
  start: string;
  onPick: (f: string) => void;
  onCancel: () => void;
}): React.JSX.Element {
  const z = useSizes();
  const [roots, setRoots] = useState<string[]>([INTERNAL]);
  const [cur, setCur] = useState(props.start);
  const [dirs, setDirs] = useState<string[] | null>(null);
  const [newName, setNewName] = useState('');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    listStorageVolumesNative().then(v =>
      setRoots([
        INTERNAL,
        ...v.filter(x => x !== INTERNAL && !x.startsWith(`${INTERNAL}/`)),
      ]),
    );
  }, []);
  useEffect(() => {
    let live = true;
    setDirs(null);
    listDirNative(cur).then(l => {
      if (live) {
        setDirs(
          (l ?? [])
            .filter(e => e.isDir && !e.name.startsWith('.'))
            .map(e => e.name)
            .sort((a, b) => a.localeCompare(b)),
        );
      }
    });
    return () => {
      live = false;
    };
  }, [cur]);

  const root =
    roots.find(r => cur === r || cur.startsWith(`${r}/`)) ?? INTERNAL;
  const atRoot = cur === root;
  const up = (): void => setCur(cur.slice(0, cur.lastIndexOf('/')) || root);
  const create = async (): Promise<void> => {
    const n = newName.trim().replace(/[\\/:*?"<>|]/g, '_');
    if (!n) {
      return;
    }
    const r = await overlayModule()
      ?.mkdirs?.(`${cur}/${n}`)
      .catch(() => null);
    if (r?.success === true) {
      setNewName('');
      setMsg('');
      setCur(`${cur}/${n}`);
    } else {
      setMsg('Could not create that folder.');
    }
  };

  return (
    <>
      <Header
        title={props.title}
        right={
          <>
            <Btn label="Cancel" onPress={props.onCancel} />
            <Btn label="Use this folder" on onPress={() => props.onPick(cur)} />
          </>
        }
      />
      <View
        style={{
          paddingHorizontal: z.pad,
          paddingVertical: z.gap,
          borderBottomWidth: 1,
          borderColor: C.faint,
        }}>
        <Text style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
          {shortDir(cur)}
        </Text>
        {roots.length > 1 && (
          <View
            style={{flexDirection: 'row', flexWrap: 'wrap', marginTop: z.gap}}>
            {roots.map(r => (
              <Chip
                key={r}
                label={
                  r === INTERNAL
                    ? 'Internal storage'
                    : `Card ${r.slice(r.lastIndexOf('/') + 1)}`
                }
                on={root === r}
                onPress={() => setCur(r)}
              />
            ))}
          </View>
        )}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            marginTop: z.gap,
          }}>
          <View style={{flex: 1}}>
            <Field
              value={newName}
              onChangeText={setNewName}
              placeholder="New folder here"
              onSubmitEditing={create}
            />
          </View>
          <Btn
            label="Create"
            disabled={newName.trim() === ''}
            onPress={create}
          />
        </View>
        {msg !== '' && (
          <Text style={{fontSize: z.small, color: C.fg, marginTop: 4}}>
            {msg}
          </Text>
        )}
      </View>
      <ScrollView>
        {!atRoot && <Row label="↑ Up" onPress={up} />}
        {dirs === null ? (
          <Text style={{padding: z.pad, color: C.dim, fontSize: z.font}}>
            Reading…
          </Text>
        ) : dirs.length === 0 ? (
          <Text style={{padding: z.pad, color: C.dim, fontSize: z.font}}>
            No folder inside.
          </Text>
        ) : (
          dirs.map(d => (
            <Row
              key={d}
              label={`▸ ${d}`}
              onPress={() => setCur(`${cur}/${d}`)}
            />
          ))
        )}
      </ScrollView>
    </>
  );
}

function Row(props: {label: string; onPress: () => void}): React.JSX.Element {
  const z = useSizes();
  return (
    <TouchableOpacity
      onPress={props.onPress}
      style={{
        minHeight: z.touch + 4,
        justifyContent: 'center',
        paddingHorizontal: z.pad,
        borderBottomWidth: 1,
        borderColor: C.faint,
      }}>
      <Text style={{fontSize: z.font, color: C.fg}} numberOfLines={1}>
        {props.label}
      </Text>
    </TouchableOpacity>
  );
}

type CleanState =
  | {k: 'idle'}
  | {k: 'busy'; what: string}
  | {k: 'plan'; files: CleanupFile[]}
  | {k: 'msg'; text: string};

const mb = (bytes: number): string =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

// v0.9.0: the plugin's memory saved to MyStyle, to remove the plugin safely.
// v0.10.0: a copy of every .note on the SD card (another drive than the
// tablet's memory), against data loss.
// 1.3.13: what the backup holds that the tablet no longer has (deleted,
// renamed, moved, or in a folder left out of the backups) → a dated bin in
// the backup; the bin is emptied by a separate action. Started by hand only.
function CleanSection(props: {kind: 'sd' | 'kdrive'}): React.JSX.Element {
  const z = useSizes();
  const sd = props.kind === 'sd';
  const where = sd ? 'the SD card' : 'kDrive';
  const [check, setCheck] = useState<CleanCheck | null>(null);
  const [bin, setBin] = useState<BinInfo | null | undefined>(undefined);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [sure, setSure] = useState(false); // a big clean-up: asked twice
  const [sureEmpty, setSureEmpty] = useState(false);
  const [page, setPage] = useState(0); // the list of a check, 20 a page
  const stop = useRef(false);
  const mb = (b: number): string =>
    b < 1e6 ? `${Math.round(b / 1000)} KB` : `${(b / 1e6).toFixed(1)} MB`;
  const loadBin = (): void => {
    setSureEmpty(false); // a new count: asked again
    (sd ? sdBinInfo() : kdriveBinInfo()).then(setBin).catch(() => setBin(null));
  };
  // the card's bin at once; kDrive's after a Check (no network at each
  // opening of the page)
  useEffect(() => {
    if (sd) {
      loadBin();
    } else {
      setBin(null);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const guard = (): boolean => {
    if (isRunning()) {
      setMsg('An export or a backup is running: wait for its end.');
      return false;
    }
    return true;
  };
  const doCheck = async (): Promise<void> => {
    if (!guard()) {
      return;
    }
    setBusy('Looking at the backup and at the tablet…');
    setMsg('');
    setSure(false);
    setSureEmpty(false);
    stop.current = false;
    try {
      const c = await (sd ? checkSdClean : checkKDriveClean)(
        () => stop.current,
      );
      setCheck(c);
      setPage(0);
      setMsg(
        c.stale.length === 0
          ? `Nothing to clean in ${c.root}: its ${plural(
              c.files,
              'file',
            )} are on the tablet (or were not copied there by SuperIndex).`
          : `${plural(c.stale.length, 'file')} (${mb(c.bytes)}) in ${
              c.root
            } are no longer on the tablet, or sit in a folder left out of the backups. The whole list is below.`,
      );
    } catch (e) {
      setMsg(`Could not check (${(e as Error).message}). Nothing was moved.`);
    }
    setBusy('');
    loadBin();
  };
  const doMove = async (): Promise<void> => {
    if (check === null || !guard()) {
      return;
    }
    if (isBigClean(check.stale.length, check.files) && !sure) {
      setSure(true);
      setMsg(
        `That is ${Math.round(
          (100 * check.stale.length) / check.files,
        )} % of the backup in ${
          check.root
        }. Is it the right card / folder? Tap again to move them to the bin.`,
      );
      return;
    }
    setSure(false);
    setSureEmpty(false);
    stop.current = false;
    setBusy('Moving to the bin…');
    try {
      const r = await (sd ? sdCleanToBin : kdriveCleanToBin)(
        check,
        (d, n) => setBusy(`Moving to the bin… ${d}/${n}`),
        () => stop.current,
      );
      setMsg(
        `${stop.current ? 'Stopped: ' : ''}${plural(
          r.moved,
          'file',
        )} moved to ${BIN_DIR}/ on ${where}${
          r.kept > 0 ? `, ${r.kept} back on the tablet (left in place)` : ''
        }${
          r.failed > 0 ? `, ${r.failed} could not be moved` : ''
        }. Nothing is deleted until you empty the bin.`,
      );
      setCheck(null);
    } catch (e) {
      setMsg(`Stopped: ${(e as Error).message}`);
    }
    setBusy('');
    loadBin();
  };
  const doEmpty = async (): Promise<void> => {
    if (!guard()) {
      return;
    }
    if (!sureEmpty) {
      setSureEmpty(true);
      setMsg(
        `Tap "Empty the bin" again: its ${plural(
          bin?.files ?? 0,
          'file',
        )} are deleted from ${where} for good.`,
      );
      return;
    }
    setSureEmpty(false);
    stop.current = false;
    setBusy('Emptying the bin…');
    try {
      if (sd) {
        const r = await emptySdBin(
          (d, n) => setBusy(`Emptying the bin… ${d}/${n}`),
          () => stop.current,
        );
        setMsg(
          `${plural(r.deleted, 'file')} deleted${
            r.failed > 0 ? `, ${r.failed} could not be` : ''
          }.`,
        );
      } else {
        await emptyKDriveBin();
        setMsg('The bin is empty.');
      }
    } catch (e) {
      setMsg(`Could not empty the bin (${(e as Error).message}).`);
    }
    setBusy('');
    loadBin();
  };
  return (
    <Section title={`Clean up ${where}`}>
      <Text style={{fontSize: z.small, color: C.dim, lineHeight: z.font + 4}}>
        The backup only adds: a file deleted, renamed or moved on the tablet
        keeps its old copy there. Check lists them (nothing moves); then they go
        to a dated bin ({BIN_DIR}/) in the backup, and are deleted only when you
        empty it.
      </Text>
      <View style={{flexDirection: 'row', gap: 10, marginTop: z.gap}}>
        <Btn label="Check" onPress={doCheck} disabled={busy !== ''} />
        {check !== null && check.stale.length > 0 && (
          <Btn
            label={
              sure
                ? 'Move to the bin — sure?'
                : `Move ${plural(check.stale.length, 'file')} to the bin`
            }
            on
            onPress={doMove}
            disabled={busy !== ''}
          />
        )}
        {busy !== '' && (
          <Btn label="Stop" onPress={() => (stop.current = true)} />
        )}
      </View>
      {check !== null && check.stale.length > 0 && (
        <StaleList stale={check.stale} page={page} setPage={setPage} mb={mb} />
      )}
      <Text style={{fontSize: z.font, color: C.fg, marginTop: z.gap}}>
        {bin === undefined
          ? 'Bin: looking…'
          : bin === null
          ? sd
            ? 'Bin: the SD card is not reachable now.'
            : 'Bin: shown after a Check.'
          : bin.files === 0
          ? 'Bin: empty.'
          : `Bin: ${plural(bin.files, 'file')}, ${mb(bin.bytes)}.`}
      </Text>
      {bin != null && bin.files > 0 && (
        <View style={{flexDirection: 'row', marginTop: 4}}>
          <Btn
            label={
              sureEmpty
                ? `Delete ${plural(bin.files, 'file')} for good — sure?`
                : 'Empty the bin'
            }
            on={sureEmpty}
            onPress={doEmpty}
            disabled={busy !== ''}
          />
        </View>
      )}
      {(busy !== '' || msg !== '') && (
        <Text style={{fontSize: z.small, color: C.fg, marginTop: z.gap}}>
          {busy !== '' ? busy : msg}
        </Text>
      )}
    </Section>
  );
}

// Every file of a check, 20 a page (pages turn by buttons: no long
// scrolling on the e-ink screen).
const STALE_PAGE = 20;
function StaleList(props: {
  stale: ReadonlyArray<{src: string; size: number}>;
  page: number;
  setPage: (p: number) => void;
  mb: (b: number) => string;
}): React.JSX.Element {
  const z = useSizes();
  const pages = Math.max(1, Math.ceil(props.stale.length / STALE_PAGE));
  const p = Math.min(props.page, pages - 1);
  const rows = props.stale.slice(p * STALE_PAGE, (p + 1) * STALE_PAGE);
  return (
    <View
      style={{
        marginTop: z.gap,
        borderWidth: 1,
        borderColor: C.line,
        borderRadius: 6,
      }}>
      {rows.map((x, k) => (
        <View
          key={x.src}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: 8,
            paddingVertical: 4,
            borderBottomWidth: k === rows.length - 1 ? 0 : 1,
            borderColor: C.faint,
            gap: 8,
          }}>
          <Text
            style={{flex: 1, fontSize: z.small, color: C.fg}}
            numberOfLines={2}>
            {x.src.replace(/^\/storage\/emulated\/0\//, '')}
          </Text>
          <Text style={{fontSize: z.small, color: C.dim}}>
            {props.mb(Math.max(0, x.size))}
          </Text>
        </View>
      ))}
      {pages > 1 && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: 6,
            borderTopWidth: 1,
            borderColor: C.line,
          }}>
          <Btn
            label="‹ Previous"
            onPress={() => props.setPage(p - 1)}
            disabled={p === 0}
          />
          <Text style={{fontSize: z.small, color: C.fg}}>
            {`${p * STALE_PAGE + 1}–${Math.min(
              (p + 1) * STALE_PAGE,
              props.stale.length,
            )} of ${props.stale.length}`}
          </Text>
          <Btn
            label="Next ›"
            onPress={() => props.setPage(p + 1)}
            disabled={p >= pages - 1}
          />
        </View>
      )}
    </View>
  );
}

function SdCopySection(props: {
  s: Settings;
  set: (p: Partial<Settings>) => void;
}): React.JSX.Element {
  const z = useSizes();
  const {s, set} = props;
  const [card, setCard] = useState<string | null | undefined>(undefined);
  const [info, setInfo] = useState<SdCopyInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [missing, setMissing] = useState<number | null>(null);
  const stopSd = React.useRef(false);
  useEffect(() => {
    findSdCard().then(setCard);
    readSdCopyInfo().then(setInfo);
  }, []);
  const when = (ms: number): string => {
    const d = new Date(ms);
    return `${ymd(d)} ${hm(d).slice(0, 2)}:${hm(d).slice(2)}`;
  };
  const run = async (verify: boolean, dryRun = false): Promise<void> => {
    if (isRunning()) {
      setMsg('An export is running: try again when it is done.');
      return;
    }
    setMissing(null);
    stopSd.current = false;
    setBusy(true);
    setMsg(verify ? 'Reading the card…' : 'Looking for files…');
    await keepAwakeAcquire();
    try {
      const r = await copyToSd(
        (done, total) =>
          setMsg(
            total === 0 ? 'Nothing new to copy.' : `Copying ${done}/${total}…`,
          ),
        () => stopSd.current,
        {verify, dryRun},
      );
      if (dryRun) {
        // 1.2.2: a check only counts; copying is another tap
        setMissing(r.missing ?? 0);
        setMsg(
          (r.missing ?? 0) === 0
            ? `Checked: all ${plural(r.notes, 'file')} are on the card.`
            : `Checked: ${r.missing} of ${plural(
                r.notes,
                'file',
              )} are missing on the card.`,
        );
        await keepAwakeRelease();
        setBusy(false);
        return;
      }
      setInfo(r);
      setMsg(
        r.failed === 0
          ? `Done: ${plural(r.copied, 'file')} copied, all ${plural(
              r.notes,
              'file',
            )} are on the SD card${
              r.denied ? ` (${r.denied} refused by the system, skipped)` : ''
            }.`
          : `${plural(r.copied, 'file')} copied, ${plural(
              r.failed,
              'file',
            )} NOT copied (${r.error ?? 'unknown error'}). Is the card full?`,
      );
    } catch (e) {
      setMsg(`Could not copy to the SD card: ${(e as Error).message}.`);
    }
    await keepAwakeRelease();
    setBusy(false);
  };
  return (
    <Section title="SD card backup">
      <BackupFolderName which="sd" s={props.s} set={props.set} />
      <Text style={{fontSize: z.small, color: C.dim, lineHeight: z.font + 4}}>
        Copies the tablet's folders (Note, Document, EXPORT, MyStyle…) to{' '}
        {props.s.sdFolder} on the SD card: only what is new or changed; nothing
        is deleted there except by Clean up below. Check only compares; nothing
        is copied until you tap Copy.
      </Text>
      <Text style={{fontSize: z.font, color: C.fg, marginTop: z.gap}}>
        {card === undefined
          ? 'Looking for an SD card…'
          : card === null
          ? 'No SD card found.'
          : `SD card: ${card}`}
      </Text>
      {info && (
        <Text style={{fontSize: z.small, color: C.fg, marginTop: 4}}>
          {`Last copy: ${when(info.at)} · ${plural(info.notes, 'file')} in ${
            info.card
          }${info.failed > 0 ? ` · ${info.failed} not copied` : ''}`}
        </Text>
      )}
      <View style={{marginTop: z.gap}}>
        <Check
          label="Copy to the SD card after every export"
          hint="after the cache backup, if ticked above"
          on={s.autoSdCopy}
          onPress={() => set({autoSdCopy: !s.autoSdCopy})}
        />
      </View>
      <View style={{flexDirection: 'row', gap: 10, marginTop: z.gap}}>
        {busy ? (
          <Btn
            label="Stop"
            onPress={() => {
              stopSd.current = true;
              setMsg('Stopping after the current file…');
            }}
          />
        ) : (
          <>
            <Btn
              label="Check the card"
              onPress={() => run(true, true)}
              disabled={!card}
            />
            {missing !== null && missing > 0 && (
              <Btn
                label={`Copy the ${missing}`}
                on
                // verify: also what the card lost (the plugin's memory says copied)
                onPress={() => run(true)}
              />
            )}
          </>
        )}
      </View>
      {msg !== '' && (
        <Text style={{fontSize: z.small, color: C.fg, marginTop: z.gap}}>
          {msg}
        </Text>
      )}
    </Section>
  );
}

// v0.10.0: the tablet's folders, each with a tick (copied to the SD card or
// not). Tap a name to open it. Everything is ticked until the user unticks.
function SdFolders(props: {
  excluded: readonly string[];
  onToggle: (path: string) => void;
}): React.JSX.Element {
  const z = useSizes();
  const [cur, setCur] = useState(SD_INTERNAL);
  const [dirs, setDirs] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    setDirs(null);
    listDirNative(cur).then(l => {
      if (live) {
        setDirs(
          (l ?? [])
            .filter(e => e.isDir && !sdSkipped(`${cur}/${e.name}`, e.name))
            .map(e => e.name)
            .sort((x, y) => x.localeCompare(y)),
        );
      }
    });
    return () => {
      live = false;
    };
  }, [cur]);
  const here =
    cur === SD_INTERNAL ? 'Tablet' : cur.slice(SD_INTERNAL.length + 1);
  const curOff = isExcluded(cur, props.excluded);
  return (
    <View style={{borderTopWidth: 1, borderColor: C.line}}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingVertical: 4,
        }}>
        <Text style={{flex: 1, fontSize: z.font, color: C.fg}}>{here}</Text>
        {cur !== SD_INTERNAL && (
          <Btn
            label="↑ Up"
            onPress={() => setCur(cur.slice(0, cur.lastIndexOf('/')))}
          />
        )}
      </View>
      {dirs === null ? (
        <Text style={{fontSize: z.small, color: C.dim}}>Reading…</Text>
      ) : dirs.length === 0 ? (
        <Text style={{fontSize: z.small, color: C.dim}}>No sub-folder.</Text>
      ) : (
        dirs.map(d => {
          const p = `${cur}/${d}`;
          const own = props.excluded.includes(p);
          return (
            <View
              key={p}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                borderBottomWidth: 1,
                borderColor: C.line,
              }}>
              <View style={{width: z.touch * 1.2}}>
                <Check
                  label=""
                  on={!curOff && !own}
                  onPress={() => (curOff ? undefined : props.onToggle(p))}
                />
              </View>
              <TouchableOpacity
                style={{
                  flex: 1,
                  minHeight: z.touch - 6,
                  justifyContent: 'center',
                }}
                onPress={() => setCur(p)}>
                <Text style={{fontSize: z.font, color: C.fg}}>
                  {d}
                  <Text style={{color: C.dim}}>
                    {own ? '  · not copied' : curOff ? '' : '  ›'}
                  </Text>
                </Text>
              </TouchableOpacity>
            </View>
          );
        })
      )}
      {curOff && (
        <Text style={{fontSize: z.small, color: C.dim, marginTop: 4}}>
          This folder is not copied: tick it again one level up.
        </Text>
      )}
    </View>
  );
}

// v0.12.0: link a kDrive (Infomaniak) and test the connection; v0.13.0:
// send the backed-up folders there, by hand or after every export.
function KDriveSection(props: {
  s: Settings;
  set: (p: Partial<Settings>) => void;
  // 1.8: the account (Accounts) or the backup (Export & backups)
  part: 'login' | 'copy';
}): React.JSX.Element {
  const login = props.part === 'login';
  const z = useSizes();
  const {s, set} = props;
  const [info, setInfo] = useState<KDriveInfo | null>(null);
  const [upMsg, setUpMsg] = useState('');
  const [uploading, setUploading] = useState(false);
  const stopUp = React.useRef(false);
  useEffect(() => {
    readKDriveInfo().then(setInfo);
  }, []);
  const [kdMissing, setKdMissing] = useState<number | null>(null);
  const upload = async (verify: boolean, dryRun = false): Promise<void> => {
    setKdMissing(null);
    if (isRunning() || isKDriveRunning()) {
      setUpMsg('An export or an upload is running: try again when it is done.');
      return;
    }
    stopUp.current = false;
    setUploading(true);
    setUpMsg(verify ? 'Reading what is on kDrive…' : 'Looking for files…');
    await keepAwakeAcquire();
    const t0 = Date.now();
    try {
      const r = await uploadToKDrive(
        p =>
          setUpMsg(
            p.total === 0
              ? 'Nothing new to send.'
              : `Sending ${p.done}/${p.total} files · ${mbLong(
                  p.bytesDone,
                )}/${mbLong(p.bytesTotal)}${eta(
                  t0,
                  p.bytesDone,
                  p.bytesTotal,
                )}`,
          ),
        () => stopUp.current,
        {verify, dryRun},
      );
      if (dryRun) {
        // 1.2.2: a check only counts; sending is another tap
        setKdMissing(r.missing ?? 0);
        setUpMsg(
          (r.missing ?? 0) === 0
            ? `Checked: all ${r.files} files are on kDrive.`
            : `Checked: ${r.missing} of ${r.files} files are missing on kDrive.`,
        );
      } else {
        setInfo(r);
        setUpMsg(
          r.failed === 0
            ? `Done: ${r.copied} file${
                r.copied === 1 ? '' : 's'
              } sent (${mbLong(r.bytes)}); all ${r.files} files are on kDrive.`
            : `${r.copied} sent, ${r.failed} NOT sent (${
                r.error ?? 'stopped'
              }). Check kDrive again, then send what is missing: what is sent is kept.`,
        );
      }
    } catch (e) {
      setUpMsg(`Could not send to kDrive: ${(e as Error).message}.`);
    }
    await keepAwakeRelease();
    setUploading(false);
  };
  const [auth, setAuth] = useState<KDriveAuth | null | undefined>(undefined);
  const [email, setEmail] = useState('');
  const [pass, setPass] = useState('');
  const [drives, setDrives] = useState<string[]>([]);
  const [lines, setLines] = useState<TestLine[]>([]);
  const [log, setLog] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    getKDriveAuth().then(a => {
      setAuth(a);
      if (a) {
        setEmail(a.email);
      }
    });
  }, []);
  const test = async (a: KDriveAuth): Promise<void> => {
    setBusy(true);
    setLines([]);
    setLog('');
    setMsg('Testing…');
    const got: TestLine[] = [];
    const r = await testKDrive(a, l => {
      got.push(l);
      setLines([...got]);
    });
    setAuth(r.auth);
    setDrives(r.drives);
    setMsg(
      `${
        r.ok ? 'Connection OK.' : 'The test failed.'
      } Full log below and in ${KDRIVE_LOG.replace(
        '/storage/emulated/0/',
        '',
      )}.`,
    );
    setLog(kdriveLog());
    setBusy(false);
  };
  const saveAndTest = async (): Promise<void> => {
    if (!email.includes('@')) {
      setMsg('E-mail: the one you log in to Infomaniak with.');
      return;
    }
    const a: KDriveAuth = {
      email: email.trim(),
      pass: pass.trim() || auth?.pass || '',
      ...(auth?.drive ? {drive: auth.drive} : {}),
    };
    if (a.pass === '') {
      setMsg('Paste an application password.');
      return;
    }
    if (!(await saveKDriveAuth(a))) {
      setMsg('Could not save the connection.');
      return;
    }
    setAuth(a);
    setPass('');
    if (pass.trim() === '') {
      setMsg(`Using the saved password …${a.pass.slice(-3)}`);
    }
    await test(a);
  };
  return (
    <Section title={login ? 'kDrive account' : 'kDrive backup'}>
      {!login && (
        <BackupFolderName which="kdrive" s={props.s} set={props.set} />
      )}
      {login && (
        <Text style={{fontSize: z.small, color: C.dim, lineHeight: z.font + 4}}>
          Your kDrive (Infomaniak). With two-factor login, use an application
          password (Infomaniak Manager → profile → Security → Application
          passwords). Kept inside the plugin only. The test writes then deletes
          two small files in{` <kDrive>/${props.s.kdriveFolder}`}.
        </Text>
      )}
      <Text style={{fontSize: z.font, color: C.fg, marginTop: z.gap}}>
        {auth === undefined
          ? 'Reading…'
          : auth === null
          ? login
            ? 'Not connected.'
            : 'Not connected: connect it in Accounts.'
          : `Connected: ${auth.email} · password …${auth.pass.slice(-3)}${
              auth.drive ? ` · kDrive "${auth.drive}"` : ''
            }`}
      </Text>
      {!login && (
        <View style={{marginTop: z.gap}}>
          <Check
            label="Send to kDrive after every export"
            hint={
              auth?.drive
                ? 'after the SD card copy, if ticked'
                : 'not connected: connect it in Accounts first'
            }
            on={s.autoKDrive}
            onPress={() => set({autoKDrive: !s.autoKDrive})}
          />
        </View>
      )}
      {!login && auth?.drive && (
        <>
          {info && (
            <Text style={{fontSize: z.small, color: C.fg, marginTop: 4}}>
              {`Last upload: ${ymd(new Date(info.at))} ${hm(
                new Date(info.at),
              ).slice(0, 2)}:${hm(new Date(info.at)).slice(2)} · ${
                info.files
              } files${info.failed > 0 ? ` · ${info.failed} NOT sent` : ''}`}
            </Text>
          )}
          <View style={{flexDirection: 'row', gap: 10, marginTop: z.gap}}>
            {uploading ? (
              <Btn
                label="Stop"
                onPress={() => {
                  stopUp.current = true;
                  setUpMsg('Stopping after the current file…');
                }}
              />
            ) : (
              <>
                <Btn label="Check kDrive" onPress={() => upload(true, true)} />
                {kdMissing !== null && kdMissing > 0 && (
                  <Btn
                    label={`Send the ${kdMissing}`}
                    on
                    // verify: also what kDrive lost
                    onPress={() => upload(true)}
                  />
                )}
              </>
            )}
          </View>
          <Text style={{fontSize: z.small, color: C.dim, marginTop: 4}}>
            Check compares everything with kDrive and lists what differs, then
            offers to send it. The first upload (~2 GB) takes hours: start it by
            hand, on the charger. Stop keeps what is sent.
          </Text>
          {upMsg !== '' && (
            <Text style={{fontSize: z.small, color: C.fg, marginTop: z.gap}}>
              {upMsg}
            </Text>
          )}
        </>
      )}
      {login && (
        <>
          <Label>Infomaniak e-mail</Label>
          <Field
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
          />
          <Label>Application password</Label>
          <View style={{flexDirection: 'row', alignItems: 'center', gap: 10}}>
            <View style={{flex: 1}}>
              <Field
                value={pass}
                onChangeText={setPass}
                placeholder={
                  auth ? 'saved — paste a new one to change it' : 'paste it'
                }
                secureTextEntry
              />
            </View>
            <Btn
              label="Paste"
              onPress={() => {
                overlayModule()
                  ?.getClipboardText?.()
                  .then(r => {
                    const t = (r?.text ?? '').trim();
                    if (t.length > 0) {
                      setPass(t);
                      setMsg(`Ready: …${t.slice(-3)}`);
                    } else {
                      setMsg(
                        'The clipboard is empty: copy the password again.',
                      );
                    }
                  })
                  .catch(() => setMsg('Could not read the clipboard.'));
              }}
            />
          </View>
          {drives.length > 1 && auth && (
            <>
              <Label>kDrive to back up to</Label>
              <Choice
                options={drives.map(d => [d, d] as [string, string])}
                value={auth.drive ?? drives[0]}
                onChange={d => {
                  const a = {...auth, drive: d};
                  saveKDriveAuth(a).then(() => setAuth(a));
                }}
              />
            </>
          )}
          <View style={{flexDirection: 'row', gap: 10, marginTop: z.gap}}>
            <Btn label="Save & test" onPress={saveAndTest} disabled={busy} />
            {auth && (
              <Btn
                label="Test again"
                onPress={() => test(auth)}
                disabled={busy}
              />
            )}
            {auth && (
              <Btn
                label="Disconnect"
                disabled={busy}
                onPress={() =>
                  clearKDriveAuth().then(() => {
                    setAuth(null);
                    setPass('');
                    setDrives([]);
                    setLines([]);
                    setLog('');
                    setMsg(
                      'Disconnected: the password is erased from the plugin.',
                    );
                  })
                }
              />
            )}
          </View>
          {lines.map((l, k) => (
            <Text
              key={k}
              style={{
                fontSize: z.small,
                color: C.fg,
                fontWeight: l.ok ? '400' : '700',
                marginTop: 4,
              }}>
              {`${l.ok ? '✓' : '✗'} ${l.text}`}
            </Text>
          ))}
          {msg !== '' && (
            <Text style={{fontSize: z.small, color: C.fg, marginTop: z.gap}}>
              {msg}
            </Text>
          )}
          {log !== '' && (
            <Text
              selectable
              style={{
                fontSize: z.small - 2,
                color: C.fg,
                fontFamily: 'monospace',
                marginTop: z.gap,
                borderWidth: 1,
                borderColor: C.line,
                padding: 6,
              }}>
              {log}
            </Text>
          )}
        </>
      )}
    </Section>
  );
}

function BackupSection(props: {
  s: Settings;
  set: (p: Partial<Settings>) => void;
}): React.JSX.Element {
  const z = useSizes();
  const [info, setInfo] = useState<BackupInfo | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [msg, setMsg] = useState('');
  // a reinstall: the backup of the install before, to import first
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    readBackupInfo().then(setInfo);
    needsImport()
      .then(o => setWaiting(o?.own === true))
      .catch(() => undefined);
  }, []);
  const when = (ms: number): string => {
    const d = new Date(ms);
    return `${ymd(d)} ${hm(d).slice(0, 2)}:${hm(d).slice(2)}`;
  };
  const doExport = async (): Promise<void> => {
    setBusy(true);
    setConfirm(false);
    setMsg('Saving…');
    try {
      const r = await exportBackup();
      setInfo(r);
      setMsg(
        `Saved: ${plural(r.pages, 'transcribed page')} of ${plural(
          r.notes,
          'note',
        )}, the export log and the settings.`,
      );
    } catch (e) {
      setMsg(`Could not save the backup (${(e as Error).message}).`);
    }
    setBusy(false);
  };
  const doImport = async (): Promise<void> => {
    if (isRunning()) {
      setMsg('An export is running: import when it is done.');
      return;
    }
    if (!confirm) {
      setConfirm(true);
      setMsg('Tap "Import backup" again to restore it.');
      return;
    }
    setConfirm(false);
    setBusy(true);
    setMsg('Restoring…');
    try {
      const r = await importBackup();
      setWaiting(false);
      setMsg(
        `Restored: ${plural(r.pages, 'transcribed page')} of ${plural(
          r.notes,
          'note',
        )} (pages already here kept), ${plural(
          r.logged,
          'note',
        )} added to the export log, settings restored${
          r.copies > 0
            ? `, ${r.copies} files known again by the SD card / kDrive copies (not sent twice)`
            : ''
        }. The Mistral key and the kDrive password are never in a backup: enter them again if needed.`,
      );
    } catch (e) {
      setMsg(`Could not import the backup (${(e as Error).message}).`);
    }
    setBusy(false);
  };
  return (
    <Section title="Plugin cache backup">
      <Text style={{fontSize: z.small, color: C.dim, lineHeight: z.font + 4}}>
        Saves what the plugin remembers (the notes' pages and the documents read
        by Mistral, the recordings' text, exports, settings, what the copies
        hold) to MyStyle/Plugins/SuperIndex/backup. Import it after a reinstall:
        nothing is paid or copied twice. Keys and passwords are not included.
      </Text>
      <Text style={{fontSize: z.font, color: C.fg, marginTop: z.gap}}>
        {info === undefined
          ? 'Looking for a backup…'
          : info === null
          ? 'No backup yet.'
          : `Last change: ${when(info.at)} · ${plural(
              info.pages,
              'page',
            )} of ${plural(info.notes, 'note')}${
              info.docs !== undefined
                ? ` · ${plural(info.docs, 'document')} · ${plural(
                    info.recordings ?? 0,
                    'recording',
                  )}`
                : ''
            }`}
      </Text>
      <View style={{marginTop: z.gap}}>
        <Check
          label="Back up automatically after every export"
          on={props.s.autoCacheBackup}
          onPress={() => props.set({autoCacheBackup: !props.s.autoCacheBackup})}
        />
      </View>
      <View style={{flexDirection: 'row', gap: 10, marginTop: z.gap}}>
        <Btn label="Export backup" onPress={doExport} disabled={busy} />
        <Btn
          label={confirm ? 'Import backup — sure?' : 'Import backup'}
          onPress={doImport}
          on={confirm || waiting}
          disabled={busy || !info}
        />
      </View>
      {msg !== '' && (
        <Text style={{fontSize: z.small, color: C.fg, marginTop: z.gap}}>
          {msg}
        </Text>
      )}
    </Section>
  );
}

function CopilotAndCleanup(props: {
  folder: string;
  part: 'readme' | 'cleanup'; // 1.8: in PC Pro & Copilot, or Export & backups
}): React.JSX.Element {
  const z = useSizes();
  const [readmeMsg, setReadmeMsg] = useState('');
  const [st, setSt] = useState<CleanState>({k: 'idle'});
  const busy = st.k === 'busy';
  const rel = (dir: string): string =>
    dir === props.folder ? '' : `${dir.slice(props.folder.length + 1)}/`;

  const scan = async (): Promise<void> => {
    setSt({k: 'busy', what: 'Looking for older copies…'});
    const r = await scanCleanup().catch((e: Error) => ({error: e.message}));
    if ('error' in r) {
      setSt({k: 'msg', text: `Could not read the folder (${r.error}).`});
    } else if (r.remove.length === 0) {
      setSt({
        k: 'msg',
        text: `Nothing to clean up: ${r.scanned} file${
          r.scanned === 1 ? '' : 's'
        } checked, every export is the newest of its note.`,
      });
    } else {
      setSt({k: 'plan', files: r.remove});
    }
  };
  const del = async (files: CleanupFile[]): Promise<void> => {
    setSt({
      k: 'busy',
      what: `Deleting ${files.length} file${files.length === 1 ? '' : 's'}…`,
    });
    const r = await deleteFiles(files);
    if ('error' in r) {
      setSt({k: 'msg', text: r.error});
    } else {
      setSt({
        k: 'msg',
        text:
          r.failed.length === 0
            ? `Done: ${r.deleted} file${r.deleted === 1 ? '' : 's'} deleted.`
            : `${r.deleted} deleted, ${r.failed.length} could not be deleted (first: ${r.failed[0]}).`,
      });
    }
  };

  return (
    <Section
      title={
        props.part === 'readme' ? 'README for Copilot' : 'Clean up the export'
      }>
      {props.part === 'readme' && (
        <>
          <View style={{flexDirection: 'row', alignItems: 'center', gap: 10}}>
            <Btn
              label={`Write ${README_NAME}`}
              onPress={() => {
                setReadmeMsg('Writing…');
                writeReadme().then(p =>
                  setReadmeMsg(
                    p
                      ? `Written to ${shortDir(
                          p,
                        )}. Copy it to the PC with the exports.`
                      : 'Could not write it.',
                  ),
                );
              }}
            />
          </View>
          <Text style={{fontSize: z.small, color: C.dim, marginTop: 4}}>
            {readmeMsg ||
              'In EXPORT_FULL; rewritten by every export when the settings change it. The change package has its own, for the PC folder.'}
          </Text>
        </>
      )}
      {props.part === 'cleanup' && (
        <>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              marginTop: z.gap + 6,
            }}>
            <Btn
              label="Clean-up export folder…"
              disabled={busy || st.k === 'plan'}
              onPress={scan}
            />
          </View>
          <Text style={{fontSize: z.small, color: C.dim, marginTop: 4}}>
            Keeps only the newest export of each note and format, and removes
            unfinished ones. Custom-named files are never touched. You see the
            list before anything is deleted.
          </Text>
          {st.k === 'busy' && (
            <Text style={{fontSize: z.font, color: C.fg, marginTop: z.gap}}>
              {st.what}
            </Text>
          )}
          {st.k === 'msg' && (
            <Text style={{fontSize: z.font, color: C.fg, marginTop: z.gap}}>
              {st.text}
            </Text>
          )}
          {st.k === 'plan' && (
            <View
              style={{
                marginTop: z.gap,
                borderWidth: 2,
                borderColor: C.line,
                borderRadius: z.radius,
                padding: z.pad,
              }}>
              <Text style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
                {st.files.length} file{st.files.length === 1 ? '' : 's'} to
                delete ({mb(st.files.reduce((n, f) => n + f.size, 0))}):
              </Text>
              {st.files.slice(0, 40).map(f => (
                <Text
                  key={`${f.dir}/${f.name}`}
                  style={{fontSize: z.small, color: C.fg}}
                  numberOfLines={1}>
                  {`• ${rel(f.dir)}${f.name}${
                    f.unfinished ? '  (unfinished export)' : ''
                  }`}
                </Text>
              ))}
              {st.files.length > 40 && (
                <Text style={{fontSize: z.small, color: C.dim}}>
                  … and {st.files.length - 40} more
                </Text>
              )}
              <View style={{flexDirection: 'row', gap: 10, marginTop: z.gap}}>
                <Btn
                  label={`Delete ${st.files.length} file${
                    st.files.length === 1 ? '' : 's'
                  }`}
                  on
                  onPress={() => del(st.files)}
                />
                <Btn label="Cancel" onPress={() => setSt({k: 'idle'})} />
              </View>
            </View>
          )}
        </>
      )}
    </Section>
  );
}

// 1.3: Build the .md, the same page for notes, documents and recordings.
const FIELD_LABEL: Record<string, string> = {
  source: 'source (Supernote, Document, Audio)',
  note: 'the note (a recording: its linked page)',
  document: 'path of the document',
  recording: 'recording file(s)',
  type: 'type (pdf, epub)',
  author: 'author of a book',
  transcription_engine: 'engine (model)',
  transcription_status: 'status (reference)',
  page_count: 'number of pages',
  chapter_count: 'number of chapters',
  note_modified: 'last change of the note',
  document_modified: 'last change of the document',
  recorded: 'recorded on',
  duration: 'length',
  parts: 'parts sent',
  language: 'language',
  speakers: 'number of speakers',
  audio: 'compressed audio kept',
  exported_at: 'export date',
  images_folder: 'images folder',
  starred_pages: 'starred pages (⭐)',
  keywords: 'keywords of the note',
};
const KIND_TEXT: Record<MdKind, string> = {
  notes:
    'One file per note: EXPORT_FULL/Notes/Pro/Meeting/Meeting_Mistral.md, one "## Page N" section per page.',
  docs: 'One file per document: EXPORT_FULL/Documents/Courses/Report/Report_Text.md, one "## Page N" per PDF page or "## Chapter N" per book chapter.',
  audio:
    'One file per recording: Note/Audio/2026-11-19_1427_Voxtral.md (in the export, next to its linked note, else in EXPORT_FULL/Notes/Audio/), one "## mm:ss" section per interval.',
};
// 1.3: where a recording's headings go.
function AudioHeadingsSection(props: {
  s: Settings;
  set: (p: Partial<Settings>) => void;
}): React.JSX.Element {
  const z = useSizes();
  const {s} = props;
  const [missing, setMissing] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const stop = useRef(false);
  useEffect(() => {
    if (s.audioHeadings === 'topics') {
      recordingsWithoutTopics()
        .then(l => setMissing(l.length))
        .catch(() => setMissing(null));
    }
  }, [s.audioHeadings, busy]);
  const hint = {
    fontSize: z.small,
    color: C.dim,
    lineHeight: z.font + 4,
    marginTop: 4,
  };
  const ask = async (all: boolean): Promise<void> => {
    stop.current = false;
    setBusy(true);
    try {
      const r = await topicsForAll(
        await readSettings(),
        setMsg,
        () => stop.current,
        all,
      );
      setMsg(
        `${r.done} recording${r.done === 1 ? '' : 's'} with topics${
          r.failed > 0 ? `, ${r.failed} failed (see the journal)` : ''
        } · ≈ ${r.eur.toFixed(3)} €.`,
      );
    } catch (e) {
      setMsg(`Could not ask Mistral (${(e as Error).message}).`);
    }
    setBusy(false);
  };
  return (
    <Section title="Headings">
      <Text style={hint}>
        One transcript per recording: a .txt in Note/Audio/ (the tablet opens
        it), a .md in the export. Its headings make the reader's ☰ contents and
        where Search opens a passage.
      </Text>
      <Choice
        options={[
          ['time', 'Every N minutes'],
          ['speaker', 'At each speaker'],
          ['topics', 'Topics (Mistral)'],
          ['none', 'None'],
        ]}
        value={s.audioHeadings}
        onChange={v => props.set({audioHeadings: v})}
      />
      {s.audioHeadings === 'time' && (
        <>
          <Label>A heading every</Label>
          <Choice
            options={[
              [2, '2 min'],
              [5, '5 min'],
              [10, '10 min'],
            ]}
            value={s.audioSectionMin === 0 ? 5 : s.audioSectionMin}
            onChange={v => props.set({audioSectionMin: v})}
          />
        </>
      )}
      {s.audioHeadings === 'speaker' && (
        <Text style={hint}>
          “## 03:12 · Speaker 2” at each turn of speech. Without the speakers
          told apart (Audio → Transcript), the headings go by time.
        </Text>
      )}
      {s.audioHeadings === 'topics' && (
        <>
          <Text style={hint}>
            After each transcript, Mistral Medium reads the text and finds the
            topics with their time (“## 12:40 · Budget 2027”). ≈ 0.01 € per hour
            recorded.
          </Text>
          <Label>Your instructions (optional)</Label>
          <UserTextEditor
            name={USER_TEXTS.audioPrompt}
            placeholder={`${DEFAULT_TOPICS_PROMPT}\nAlso write an overview: the context, the decisions, the actions with who does them.`}
            minLines={3}
            hint="Reference: audio-prompt.md (private, cached); MyStyle copy moved by Export/Import. What you ask for besides the topics (an overview, decisions, action items…) goes under the title, in “## Overview”."
          />
          <View style={{flexDirection: 'row', gap: 10, marginTop: z.gap}}>
            <Btn
              label={
                busy
                  ? 'Asking…'
                  : missing === null
                  ? 'Find the topics'
                  : `Find the topics of ${missing} recording${
                      missing === 1 ? '' : 's'
                    }`
              }
              disabled={busy || missing === 0}
              onPress={() => {
                ask(false);
              }}
            />
            <Btn
              label="Ask again for all"
              disabled={busy}
              onPress={() => {
                ask(true);
              }}
            />
            {busy && <Btn label="Stop" onPress={() => (stop.current = true)} />}
          </View>
          <Text style={hint}>
            {msg ||
              "For the recordings transcribed before, or whose topics failed. “Ask again for all” replaces every recording's topics (after you change your instructions). Their .md is written again; nothing is sent to Voxtral."}
          </Text>
        </>
      )}
    </Section>
  );
}

const KIND_NAME: Record<MdKind, string> = {
  notes: 'the notes',
  docs: 'the documents',
  audio: 'the recordings',
};
const LINES_TEXT: Record<MdKind, string> = {
  notes:
    'Mistral keeps the lines of your handwriting: one line of the page, one line of the file.',
  docs: 'Mistral OCR keeps the lines of the page.',
  audio:
    'Voxtral cuts what is said into segments (a sentence or a piece of one): one segment, one line of the file.',
};

function BuildRules(props: {
  kind: MdKind;
  s: Settings;
  set: (p: Partial<Settings>) => void;
}): React.JSX.Element {
  const z = useSizes();
  const {kind, s} = props;
  const r = s.mdRules[kind];
  const setRules = (patch: Partial<MdRules>): void =>
    props.set({mdRules: {...s.mdRules, [kind]: {...r, ...patch}}});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [example, setExample] = useState<{path: string; md: string} | null>(
    null,
  );
  const stop = useRef(false);
  const hint = {
    fontSize: z.small,
    color: C.dim,
    lineHeight: z.font + 4,
    marginTop: 4,
  };
  const rebuild = async (): Promise<void> => {
    stop.current = false;
    setBusy(true);
    try {
      const o = await rebuildAll(
        await readSettings(),
        setMsg,
        () => stop.current,
        kind,
      );
      setMsg(
        `${o.stopped ? 'Stopped. ' : ''}${o.done} file${
          o.done === 1 ? '' : 's'
        } rewritten, ${o.same} already right${
          o.failed > 0 ? `, ${o.failed} not found or unreadable` : ''
        }. Nothing was sent to Mistral.`,
      );
    } catch (e) {
      setMsg(`Could not rebuild (${(e as Error).message}).`);
    }
    setBusy(false);
  };
  return (
    <>
      <Section title="Header fields">
        <Text style={hint}>
          {KIND_TEXT[kind]} Ticked fields go in the header; the title always
          does.
        </Text>
        {MD_FIELDS[kind].map(f => (
          <Check
            key={f}
            label={FIELD_LABEL[f] ?? f}
            hint={f}
            on={!r.off.includes(f)}
            onPress={() =>
              setRules({
                off: r.off.includes(f)
                  ? r.off.filter(x => x !== f)
                  : [...r.off, f],
              })
            }
          />
        ))}
      </Section>
      {kind === 'notes' && (
        <Section title="Markdown for">
          <Text style={hint}>
            How the page images and the links are written. Standard: any
            Markdown reader (VS Code's preview, Ctrl+Shift+V). Obsidian: its own
            embeds and links. Rebuild every .md to change the files already
            written.
          </Text>
          <Choice
            options={[
              ['standard', 'Any reader (standard)'],
              ['obsidian', 'Obsidian'],
            ]}
            value={s.mdStyle}
            onChange={v => props.set({mdStyle: v})}
          />
        </Section>
      )}
      <Section title="Line breaks inside a paragraph">
        <Text style={hint}>{LINES_TEXT[kind]}</Text>
        <Choice
          options={[
            ['asis', 'As written'],
            ['keep', 'Kept'],
            ['split', 'A paragraph each'],
            ['join', 'Joined'],
          ]}
          value={r.lines}
          onChange={v => setRules({lines: v})}
        />
        <Text style={hint}>
          As written: shown as one block. Kept: each line kept. A paragraph
          each: a blank line between. Joined: one flowing paragraph. Lists,
          tables, headings and code are never touched.
        </Text>
      </Section>
      {kind !== 'audio' && (
        <Section title="Content">
          {kind === 'notes' && (
            <Check
              label="Introduction under the title"
              hint="“> This Mistral transcript is the reference text source…”"
              on={r.intro}
              onPress={() => setRules({intro: !r.intro})}
            />
          )}
          <Check
            label="Keep the blank pages"
            hint="a “## Page N” section saying (blank page)"
            on={r.blank}
            onPress={() => setRules({blank: !r.blank})}
          />
          {kind === 'notes' && (
            <Check
              label="Link each page to its image"
              hint="<!-- source-image: pages/Meeting_p001.png --> (with the PNG export)"
              on={r.images}
              onPress={() => setRules({images: !r.images})}
            />
          )}
        </Section>
      )}
      <Section title="Template (optional)">
        <TextFileEditor
          path={templateFile(kind)}
          placeholder={DEFAULT_TEMPLATE}
          minLines={3}
          hint={`Leave empty for the usual layout. Variables: {{front}} (the header), {{title}}, {{intro}}, {{body}} (the sections), and each field: ${MD_FIELDS[
            kind
          ]
            .map(f => `{{${f}}}`)
            .join(
              ' ',
            )}. Saved in MyStyle/Plugins/SuperIndex/template-${kind}.md.`}
        />
      </Section>
      <Section title="Apply to the files already written">
        <Text style={hint}>
          New rules apply to files written from now on. Rebuild rewrites the
          existing ones from what the plugin kept: nothing is sent to Mistral.
        </Text>
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: 10,
            marginTop: z.gap,
          }}>
          <Btn
            label="Show 1 example"
            disabled={busy}
            onPress={() => {
              setMsg('Building the example…');
              readSettings()
                .then(cur => exampleMd(cur, kind))
                .then(x => {
                  setExample(x);
                  setMsg(x === null ? 'No file of this kind yet.' : '');
                })
                .catch(e => setMsg(`No example (${(e as Error).message}).`));
            }}
          />
          <Btn
            label={
              busy ? 'Rebuilding…' : `Rebuild every .md of ${KIND_NAME[kind]}`
            }
            disabled={busy}
            onPress={() => {
              rebuild();
            }}
          />
          {busy && <Btn label="Stop" onPress={() => (stop.current = true)} />}
        </View>
        {msg !== '' && (
          <Text style={{fontSize: z.small, color: C.fg, marginTop: 4}}>
            {msg}
          </Text>
        )}
        {example !== null && (
          <View
            style={{
              height: Math.round(Dimensions.get('window').height * 0.7),
              marginTop: z.gap,
              borderWidth: 2,
              borderColor: C.line,
            }}>
            <MdReader
              md={example.md}
              note={`Example, not written: ${example.path.replace(
                /^\/storage\/emulated\/0\//,
                '',
              )}`}
              page={null}
              q={null}
              backLabel="Close"
              onBack={() => setExample(null)}
            />
          </View>
        )}
      </Section>
    </>
  );
}

// The old settings glossary moved into glossary.txt, before the editor reads it.
// 1.5.3: a reference text (glossary / prompt). The REFERENCE file is in the
// plugin's private dir and cached in memory; the MyStyle/Plugins/SuperIndex/
// copy (same name) is for the PC, moved only by the Export / Import buttons.
function UserTextEditor(props: {
  name: UserTextName;
  placeholder: string;
  hint: string;
  minLines?: number;
}): React.JSX.Element {
  const z = useSizes();
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState('');
  const [pcOpen, setPcOpen] = useState(false); // 1.8: the PC copy's buttons
  const [msg, setMsg] = useState('');
  const {name} = props;
  // what is on screen and what was last loaded, for the listener below
  const shown = useRef<{text: string | null; saved: string}>({
    text: null,
    saved: '',
  });
  shown.current = {text, saved};
  useEffect(() => {
    let live = true;
    const load = (changed?: UserTextName): void => {
      if (changed !== undefined && changed !== name) {
        return; // another reference text was saved
      }
      getUserText(name).then(t => {
        // never wipe what the user is typing and has not saved (1.5.4)
        const cur = shown.current;
        if (live && (cur.text === null || cur.text === cur.saved)) {
          setText(t);
          setSaved(t);
        }
      });
    };
    load();
    const unsub = subscribeUserTexts(load);
    return () => {
      live = false;
      unsub();
    };
  }, [name]);
  if (text === null) {
    return <Text style={{fontSize: z.small, color: C.dim}}>…</Text>;
  }
  const save = (): void => {
    setUserText(name, text).then(ok => {
      setMsg(ok ? 'Saved (the reference file).' : 'Could not save.');
      if (ok) {
        setSaved(text);
      }
    });
  };
  const reread = (): void => {
    getUserText(name).then(t => {
      setText(t);
      setSaved(t);
      setMsg('Re-read from the reference file.');
    });
  };
  const doExport = (): void => {
    exportUserText(name).then(ok =>
      setMsg(
        ok
          ? `Exported to MyStyle/Plugins/SuperIndex/${name} — edit it on the PC.`
          : 'Could not export.',
      ),
    );
  };
  const doImport = (): void => {
    importUserText(name).then(async r => {
      const t = await getUserText(name);
      setText(t);
      setSaved(t);
      setMsg(
        r === 'imported'
          ? `Imported from MyStyle (${t.length} chars).`
          : r === 'same'
          ? 'The MyStyle copy is already the same.'
          : 'No MyStyle copy to import — export first, edit it on the PC.',
      );
    });
  };
  return (
    <View>
      <Field
        value={text}
        onChangeText={t => {
          setText(t);
          setMsg('');
        }}
        placeholder={props.placeholder}
        multiline
        style={{
          minHeight: z.touch * (props.minLines ?? 2.5),
          textAlignVertical: 'top',
        }}
      />
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
          marginTop: 6,
        }}>
        <Btn
          label={`Save ${name}`}
          on={text !== saved}
          disabled={text === saved}
          onPress={save}
        />
        <Btn
          label={pcOpen ? 'PC copy ✕' : 'PC copy ›'}
          onPress={() => setPcOpen(o => !o)}
        />
        <Text style={{flex: 1, fontSize: z.small, color: C.fg}}>{msg}</Text>
      </View>
      {pcOpen && (
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: 10,
            marginTop: 6,
          }}>
          {/* 1.8: to edit it on the PC (the MyStyle copy, over USB) */}
          <Btn label="Export to MyStyle" onPress={doExport} />
          <Btn label="Import from MyStyle" onPress={doImport} />
          <Btn label="Re-read" onPress={reread} />
        </View>
      )}
      <Text style={{fontSize: z.small, color: C.dim, marginTop: 4}}>
        {props.hint}
      </Text>
    </View>
  );
}

// 1.3: a small text file of the user's (glossary, template), edited here.
// Read again before saving: it may have been edited from a PC meanwhile.
function TextFileEditor(props: {
  path: string;
  before?: () => Promise<void>; // run before the file is read (a migration)
  placeholder: string;
  hint: string;
  minLines?: number;
}): React.JSX.Element {
  const z = useSizes();
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState('');
  const [msg, setMsg] = useState('');
  const {path, before} = props;
  useEffect(() => {
    (before ? before() : Promise.resolve())
      .catch(() => undefined)
      .then(() => readTextFileUtf8(path).catch(() => null))
      .then(f => {
        const v = (f ?? '').replace(/\n$/, '');
        setText(v);
        setSaved(v);
      });
  }, [path, before]);
  if (text === null) {
    return <Text style={{fontSize: z.small, color: C.dim}}>…</Text>;
  }
  const save = async (): Promise<void> => {
    const now = (
      (await readTextFileUtf8(props.path).catch(() => null)) ?? ''
    ).replace(/\n$/, '');
    if (now !== saved && now !== text) {
      setText(now);
      setSaved(now);
      setMsg(
        'The file was changed elsewhere (from a PC?): here is its new text. Edit again, then Save.',
      );
      return;
    }
    const ok = await writeTextAtomic(props.path, text + '\n');
    if (ok) {
      setSaved(text);
    }
    setMsg(ok ? 'Saved.' : 'Could not save the file.');
  };
  const name = props.path.slice(props.path.lastIndexOf('/') + 1);
  return (
    <View>
      <Field
        value={text}
        onChangeText={t => {
          setText(t);
          setMsg('');
        }}
        placeholder={props.placeholder}
        multiline
        style={{
          minHeight: z.touch * (props.minLines ?? 2.5),
          textAlignVertical: 'top',
        }}
      />
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          marginTop: 6,
        }}>
        <Btn
          label={`Save ${name}`}
          on={text !== saved}
          disabled={text === saved}
          onPress={() => {
            save();
          }}
        />
        <Btn
          label="Import from MyStyle"
          onPress={() => {
            // 1.8.2: the file as it is now (put there from the PC)
            readTextFileUtf8(path)
              .catch(() => null)
              .then(f => {
                const v = (f ?? '').replace(/\n$/, '');
                setText(v);
                setSaved(v);
                setMsg(v === '' ? `No ${name} in MyStyle yet.` : 'Imported.');
              });
          }}
        />
        <Text style={{flex: 1, fontSize: z.small, color: C.fg}}>{msg}</Text>
      </View>
      <Text style={{fontSize: z.small, color: C.dim, marginTop: 4}}>
        {props.hint}
      </Text>
    </View>
  );
}

// 1.3.8: the Mistral keys, up to 3, named by the user; a tap uses one.
function KeyRingEditor(): React.JSX.Element {
  const z = useSizes();
  const [ring, setRing] = useState<KeyView | null | undefined>(undefined);
  // the slot being filled or renamed
  const [edit, setEdit] = useState<{i: number; renaming: boolean} | null>(null);
  const [name, setName] = useState('');
  const [typed, setTyped] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => {
    const load = (): void => {
      listKeys()
        .then(setRing)
        .catch(() => setRing(null));
    };
    load();
    return subscribeKeys(load);
  }, []);
  const close = (m: string): void => {
    setEdit(null);
    setName('');
    setTyped('');
    setMsg(m);
  };
  const small = {fontSize: z.small, color: C.fg};
  if (ring === undefined) {
    return <Text style={small}>Looking for the keys…</Text>;
  }
  if (ring === null) {
    return (
      <>
        <Text style={small}>
          The saved keys could not be read. Close this page and open it again;
          if it stays so, the file is damaged: Start again keeps it (as
          mistral-keys.json.bad) and lets you paste your keys again.
        </Text>
        <View style={{flexDirection: 'row', marginTop: z.gap}}>
          <Btn
            label="Start again"
            onPress={() => {
              resetKeys()
                .then(r => {
                  setMsg(
                    r === 'done'
                      ? 'Started again: paste your keys.'
                      : 'The keys file is not damaged (only not readable just now): close this page and open it again.',
                  );
                  return listKeys();
                })
                .then(setRing)
                .catch(() => setRing(null));
            }}
          />
        </View>
        {msg !== '' && <Text style={[small, {marginTop: 4}]}>{msg}</Text>}
      </>
    );
  }
  return (
    <>
      {ring.slots.map((k, i) => (
        <View
          key={i}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            paddingVertical: 6,
            borderBottomWidth: 1,
            borderColor: C.faint,
          }}>
          <TouchableOpacity
            style={{flex: 1}}
            disabled={k === null || ring.active === i}
            onPress={() =>
              pickKeySlot(i).then(ok =>
                setMsg(ok ? `Using "${k?.name}" now.` : 'Could not switch.'),
              )
            }>
            <Text
              style={{
                fontSize: z.font,
                color: k === null ? C.dim : C.fg,
                fontWeight: k !== null && ring.active === i ? '700' : '400',
              }}>
              {k === null
                ? `${i + 1}. empty`
                : `${ring.active === i ? '● ' : '○ '}${k.name}  …${k.tail}${
                    ring.active === i ? '  (in use)' : ''
                  }`}
            </Text>
          </TouchableOpacity>
          {k === null ? (
            <Btn
              label="Add"
              onPress={() => {
                setEdit({i, renaming: false});
                setName('');
                setTyped('');
                setMsg('');
              }}
            />
          ) : (
            <>
              <Btn
                label="Edit"
                onPress={() => {
                  setEdit({i, renaming: true});
                  setName(k.name);
                  setTyped('');
                  setMsg('');
                }}
              />
              <Btn
                label="Remove"
                onPress={() =>
                  removeKeySlot(i).then(ok =>
                    setMsg(ok ? `"${k.name}" removed.` : 'Could not remove.'),
                  )
                }
              />
            </>
          )}
        </View>
      ))}
      {edit !== null && (
        <View style={{marginTop: z.gap}}>
          <Label>{`Key ${edit.i + 1}: its name`}</Label>
          <Field
            value={name}
            onChangeText={setName}
            placeholder="e.g. Perso, Pro, Credits"
            maxLength={24}
          />
          <Label>
            {edit.renaming
              ? 'A new key (leave empty to keep the one saved)'
              : 'The key'}
          </Label>
          <View style={{flexDirection: 'row', alignItems: 'center', gap: 10}}>
            <View style={{flex: 1}}>
              <Field
                value={typed}
                onChangeText={setTyped}
                placeholder="paste a Mistral API key"
                secureTextEntry
              />
            </View>
            <Btn
              label="Paste"
              onPress={() => {
                overlayModule()
                  ?.getClipboardText?.()
                  .then(r => {
                    const t = (r?.text ?? '').trim();
                    if (t.length > 0) {
                      setTyped(t);
                      setMsg('');
                    } else {
                      setMsg(
                        'The clipboard is empty, or the tablet did not share it with the plugin. Copy the key again, then tap Paste.',
                      );
                    }
                  })
                  .catch(() => setMsg('Could not read the clipboard.'));
              }}
            />
          </View>
          <View style={{flexDirection: 'row', gap: 10, marginTop: z.gap}}>
            <Btn
              label="Save"
              on
              disabled={!edit.renaming && typed.trim().length === 0}
              onPress={() => {
                const done = (ok: boolean): void =>
                  ok
                    ? close('Saved.')
                    : setMsg('That does not look like a Mistral API key.');
                if (typed.trim().length > 0) {
                  saveKey(edit.i, name, typed).then(done);
                } else {
                  renameKeySlot(edit.i, name).then(done);
                }
              }}
            />
            <Btn label="Cancel" onPress={() => close('')} />
          </View>
        </View>
      )}
      {msg !== '' && <Text style={[small, {marginTop: 4}]}>{msg}</Text>}
      {ring.slots.every(x => x === null) && edit === null && (
        <Text style={[small, {marginTop: 4}]}>
          No key yet: tap Add, give it a name, then paste the key (long-press
          the field, or Paste).
        </Text>
      )}
    </>
  );
}

function MistralSection(props: {
  s: Settings;
  set: (p: Partial<Settings>) => void;
  // 'transcript': model, glossary, prompt (the .note branch);
  // 'key': the API key (Mistral account, shared by every branch)
  part: 'transcript' | 'key';
}): React.JSX.Element {
  const z = useSizes();
  const {s, set} = props;
  const spec = modelSpec(s.mistralModel, s.mistralCustom);
  if (props.part === 'key') {
    return (
      <Section title="API key">
        <Text style={{fontSize: z.small, color: C.dim, lineHeight: z.font + 4}}>
          Up to 3 named keys (an account, a budget…). The one ticked is used;
          switch here. Kept inside the plugin only, never in a backup.
        </Text>
        <KeyRingEditor />
      </Section>
    );
  }
  return (
    <Section title="Mistral transcript">
      <Check
        label="Make a Mistral transcript of each exported note"
        hint="<Note>_Mistral.md · needs the Mistral key and internet"
        on={s.mistralMd}
        onPress={() => set({mistralMd: !s.mistralMd})}
      />
      <Text style={{fontSize: z.small, color: C.dim, lineHeight: z.font + 4}}>
        Each page goes to Mistral (EU) as an image, with the tablet's reading as
        a hint and your glossary. Sent again only if its ink or the model
        changes; never for a private note.
      </Text>
      <Label>Model</Label>
      <Choice
        options={[
          ['ministral', 'Ministral 14B'],
          ['large', 'Large'],
          ['medium', 'Medium'],
          ['ocr4', 'OCR 4'],
          ['custom', 'Other…'],
        ]}
        value={s.mistralModel}
        onChange={v => set({mistralModel: v})}
      />
      {s.mistralModel === 'custom' && (
        <View style={{marginTop: z.gap}}>
          <SavedField
            value={s.mistralCustom}
            onSave={t => set({mistralCustom: t})}
            placeholder="model id, e.g. pixtral-large-latest"
          />
        </View>
      )}
      <Text style={{fontSize: z.small, color: C.dim, marginTop: 4}}>
        {spec.eurPer1000 !== undefined
          ? `${spec.label}: about ${spec.eurPer1000} € per 1000 pages sent (bench, Nov 2026).`
          : 'Price not measured for this model.'}
        {s.mistralModel === 'ocr4'
          ? ' Reads the image alone: no prompt, no glossary, no hint.'
          : ''}
      </Text>
      <ModelTable current={s.mistralModel} />

      <Label>Glossary</Label>
      <UserTextEditor
        name={USER_TEXTS.handwrittenGlossary}
        placeholder="names, acronyms, jargon you write often, one per line"
        hint="The biggest quality lever. Reference file handwritten-glossary.txt (private, cached); the MyStyle copy is moved by Export/Import. Used for the notes (and for the recordings when they have no audio glossary)."
      />
      <Text style={{fontSize: z.small, color: C.dim, marginTop: z.gap}}>
        Pages already transcribed keep their text when you change the model, the
        prompt or the glossary: the new settings read only new or changed pages.
      </Text>
      <Label>Prompt</Label>
      <UserTextEditor
        name={USER_TEXTS.handwrittenPrompt}
        placeholder="The benched prompt: faithful transcription, light Markdown, drawings described, French/English/German, amounts in €."
        minLines={4}
        hint="Reference file handwritten-prompt.md (private, cached); MyStyle copy moved by Export/Import. Empty = the benched default prompt."
      />
    </Section>
  );
}

// v0.5.6: the four models compared on the same 4 handwritten pages (a
// 4-page meeting note, 15 Nov 2026, same prompt, glossary and hint). Errors = wrong words
// against the page; "names" = of them, names and acronyms.
const MODEL_ROWS: ReadonlyArray<
  [string, string, string, string, string, string]
> = [
  ['medium', 'Medium', '6', '0', '≈ 4.7 €', '≈ 1.7 s'],
  ['large', 'Large', '6', '1', '≈ 4.5 €', '≈ 9 s'],
  ['ministral', 'Ministral 14B', '9', '5', '≈ 0.6 €', '≈ 1.5 s'],
  ['small', 'Small', '11', '4', '≈ 0.5 €', '≈ 1.5 s'],
  ['ocr4', 'OCR 4', '≈ 20', 'most', '≈ 3.7 €', '≈ 2.5 s'],
];

function ModelTable(props: {current: string}): React.JSX.Element {
  const z = useSizes();
  const cell = (
    t: string,
    w: number,
    bold: boolean,
    head = false,
  ): React.JSX.Element => (
    <Text
      style={{
        width: w,
        fontSize: z.small,
        color: head ? C.dim : C.fg,
        fontWeight: bold ? '700' : '400',
        paddingVertical: 4,
      }}
      numberOfLines={1}>
      {t}
    </Text>
  );
  const W = [z.font * 9, z.font * 4.5, z.font * 5, z.font * 6, z.font * 5.5];
  return (
    <View style={{marginTop: z.gap, borderTopWidth: 1, borderColor: C.faint}}>
      <View
        style={{
          flexDirection: 'row',
          borderBottomWidth: 1,
          borderColor: C.faint,
        }}>
        {cell('Model', W[0], false, true)}
        {cell('Errors', W[1], false, true)}
        {cell('Names', W[2], false, true)}
        {cell('€ / 1000 p', W[3], false, true)}
        {cell('Per page', W[4], false, true)}
      </View>
      {MODEL_ROWS.map(([k, ...c]) => (
        <View
          key={k}
          style={{
            flexDirection: 'row',
            borderBottomWidth: 1,
            borderColor: C.faint,
          }}>
          {c.map((t, i) => (
            <React.Fragment key={i}>
              {cell(
                i === 0 && k === props.current ? `▸ ${t}` : t,
                W[i],
                k === props.current,
              )}
            </React.Fragment>
          ))}
        </View>
      ))}
      <Text style={{fontSize: z.small, color: C.dim, marginTop: 4}}>
        Same 4 handwritten pages, prompt and glossary (Nov 2026). Errors: wrong
        words. Names: names and acronyms read right. Medium reads names best.
        Small: for comparison only. Prices: Mistral EU list.
      </Text>
    </View>
  );
}

// SuperIndex 1.1.3: the Export tab of the floating window, drawn like the
// settings' flow but lighter. Five blocks: the two inputs side by side
// (Notes & documents, Audio), then the export packages, the backups, and a
// recap with "Do all". Each block runs its own step only; "Do all" chains
// them (notes, recordings, package, backups).
import React, {useEffect, useState} from 'react';
import {Text, View, unstable_batchedUpdates} from 'react-native';
import {journal} from '../../native/journal';
import {C, useSizes} from '../theme';
import {Btn, Chip} from '../kit';
import {listKeys, pickKeySlot, subscribeKeys} from '../../native/mistralNative';
import type {KeyView} from '../../core/mistral/keyRing';
import {type Settings, workKey} from '../../native/settings';
import {
  countNewAndModified,
  exportNewAndModified,
  type NewAndModified,
} from '../../native/autoExport';
import {findRecordings, type Found} from '../../native/audio';
import {startAudioTranscribe, startBackups} from '../../native/exportJob';
import {readBackupInfo, type BackupInfo} from '../../native/backup';
import {readSdCopyInfo, type SdCopyInfo} from '../../native/sdCopy';
import {readKDriveInfo} from '../../native/kdriveCopy';
import {getKDriveAuth} from '../../native/kdrive';
import {listDirNative} from '../../native/fs';
import {exportPaths} from '../../core/export/layout';
import {AUDIO_MODELS, audioModelId} from '../../core/audio/voxtral';
import {plural} from '../../core/util/text';

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const when = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${String(
    d.getHours(),
  ).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const shortDir = (p: string): string =>
  p.replace(/^\/storage\/emulated\/0\/?/, '');
export function ExportHub(props: {
  s: Settings;
  onAudio: () => void; // the recordings' list
}): React.JSX.Element {
  const z = useSizes();
  const {s} = props;
  const [nm, setNm] = useState<NewAndModified | null | 'error'>(null);
  const [audio, setAudio] = useState<Found | null>(null);
  const [mem, setMem] = useState<BackupInfo | null>(null);
  const [sd, setSd] = useState<SdCopyInfo | null>(null);
  const [kd, setKd] = useState<{auth: boolean; at: number | null} | null>(null);
  const [lastPkg, setLastPkg] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false); // the looks are in
  const [ring, setRing] = useState<KeyView | null>(null);
  useEffect(
    () =>
      subscribeKeys(() => {
        listKeys()
          .then(setRing)
          .catch(() => undefined);
      }),
    [],
  );
  // 1.3.10: every look runs at once, the screen is drawn ONCE when all are
  // in (8 e-ink refreshes before), and their times go to the journal
  useEffect(() => {
    let live = true;
    const t0 = Date.now();
    const times: Array<[string, number]> = [];
    const timed = <T,>(name: string, p: Promise<T>): Promise<T | null> => {
      const t = Date.now();
      return p
        .catch(() => null)
        .finally(() => times.push([name, Date.now() - t]));
    };
    Promise.all([
      timed(
        'notes',
        countNewAndModified().catch(() => 'error' as const),
      ),
      timed('recordings', findRecordings(s)),
      timed('cache backup', readBackupInfo()),
      timed('SD', readSdCopyInfo()),
      timed(
        'kDrive',
        Promise.all([getKDriveAuth(), readKDriveInfo()]).then(([a, i]) => ({
          auth: a !== null,
          at: i?.at ?? null,
        })),
      ),
      timed(
        'packages',
        listDirNative(exportPaths(s.folder).changes).then(l => {
          const dirs = (l ?? [])
            .filter(e => e.isDir)
            .map(e => e.name)
            .sort();
          return dirs[dirs.length - 1] ?? null;
        }),
      ),
      listKeys().catch(() => null),
    ]).then(([n, a, m, sdi, k, pkg, keys]) => {
      if (!live) {
        return;
      }
      unstable_batchedUpdates(() => {
        setNm(n ?? 'error');
        setAudio(a);
        setMem(m);
        setSd(sdi);
        setKd(k);
        setLastPkg(pkg);
        setRing(keys);
        setLoaded(true);
      });
      journal(
        `  perf · Export tab in ${Date.now() - t0} ms: ${times
          .map(([w, ms]) => `${w} ${ms}`)
          .join(', ')}`,
      ).catch(() => undefined);
    });
    return () => {
      live = false;
    };
  }, [workKey(s)]); // eslint-disable-line react-hooks/exhaustive-deps

  const model = audioModelId(s.audioModel, s.audioCustom);
  const usdMin = Object.values(AUDIO_MODELS).find(
    m => m.id === model,
  )?.usdPerMin;
  const prepMin =
    (audio?.prepared ?? []).reduce((n, r) => n + (r.seconds ?? 0), 0) / 60;
  const usd =
    usdMin !== undefined && prepMin > 0
      ? ` (≈ ${(prepMin * usdMin).toFixed(2)} $)`
      : '';
  const notesN = nm !== null && nm !== 'error' ? nm.notes : 0;
  const prepN = audio?.prepared.length ?? 0;
  const newN = audio?.groups.length ?? 0;
  const backups = [
    s.autoCacheBackup && 'cache',
    s.autoSdCopy && 'SD card',
    s.autoKDrive && 'kDrive',
  ].filter(Boolean) as string[];
  const kdWarn = s.autoKDrive && kd !== null && !kd.auth;

  const block = (
    title: string,
    body: React.ReactNode,
    strong = false,
  ): React.JSX.Element => (
    <View
      style={{
        flex: 1,
        borderWidth: strong ? 3 : 2,
        borderColor: C.line,
        borderRadius: 8,
        padding: z.pad,
        gap: 6,
      }}>
      <Text
        style={{
          fontSize: z.small,
          fontWeight: '700',
          letterSpacing: 1.2,
          color: C.dim,
        }}>
        {title}
      </Text>
      {body}
    </View>
  );
  const line = (t: string, bold = false): React.JSX.Element => (
    <Text
      style={{
        fontSize: z.small + 1,
        color: C.fg,
        fontWeight: bold ? '700' : '400',
      }}
      numberOfLines={3}>
      {t}
    </Text>
  );
  // what a button runs besides its own work
  const scope = (t: string): React.JSX.Element => (
    <Text style={{fontSize: z.small, color: C.dim, marginTop: 2}}>{t}</Text>
  );
  const PKG_NOTE = s.changes
    ? '+ change package · backups: with Do all'
    : 'backups: with Do all';
  const arrow = (
    <Text
      style={{
        textAlign: 'center',
        fontSize: z.small,
        color: C.fg,
        lineHeight: z.small + 6,
      }}>
      ▼
    </Text>
  );

  return (
    <View style={{padding: z.pad, gap: 0}}>
      <KeySwitch ring={ring} />
      <View style={{flexDirection: 'row', gap: 10}}>
        {block(
          'NOTES',
          <>
            {nm === null
              ? line('Looking…')
              : nm === 'error'
              ? line('Could not read Note and Document.')
              : line(
                  notesN === 0
                    ? 'Every note is up to date.'
                    : `${plural(notesN, 'note')} to export`,
                  notesN > 0,
                )}
            {nm !== null &&
              nm !== 'error' &&
              notesN > 0 &&
              line(
                nm.names.slice(0, 2).join(', ') +
                  (nm.names.length > 2 ? '…' : ''),
              )}
            <View style={{flexDirection: 'row', marginTop: 4}}>
              <Btn
                label="Export notes"
                grow
                // never greyed on a count that may be a minute old (a page
                // just written): the export looks again itself
                onPress={() => exportNewAndModified('notes')}
              />
            </View>
            {scope(PKG_NOTE)}
          </>,
        )}
        {block(
          'AUDIO',
          <>
            {audio === null
              ? line(loaded ? 'Could not look (close and reopen).' : 'Looking…')
              : line(
                  newN === 0 && prepN === 0
                    ? 'Nothing new.'
                    : [
                        newN > 0 && `${newN} new`,
                        prepN > 0 && `${prepN} prepared`,
                      ]
                        .filter(Boolean)
                        .join(' · '),
                  newN + prepN > 0,
                )}
            {audio !== null &&
              audio.sources.length === 0 &&
              line('No mic plugged in, no folder.')}
            <View style={{flexDirection: 'row', marginTop: 4}}>
              <Btn label="Recordings ›" grow onPress={props.onAudio} />
            </View>
            {prepN > 0 && (
              <View style={{flexDirection: 'row'}}>
                <Btn
                  label={`Transcribe${usd}`}
                  grow
                  onPress={() => startAudioTranscribe()}
                />
              </View>
            )}
            {prepN > 0 && scope(PKG_NOTE)}
          </>,
        )}
      </View>
      {arrow}
      <View style={{flexDirection: 'row'}}>
        {block(
          'EXPORT FOLDER',
          <>
            {line(`→ ${shortDir(s.folder)} · index and README for Copilot`)}
            {line(
              s.changes
                ? `Change package after each run${
                    lastPkg ? ` · last ${lastPkg}` : ''
                  }`
                : 'No change package (off in Settings)',
            )}
          </>,
        )}
      </View>
      {arrow}
      <View style={{flexDirection: 'row'}}>
        {block(
          'BACKUPS',
          <>
            {line(
              [
                `cache ${
                  !s.autoCacheBackup
                    ? 'off'
                    : mem
                    ? `✓ ${when(mem.at)}`
                    : 'not yet'
                }`,
                `SD ${
                  !s.autoSdCopy ? 'off' : sd ? `✓ ${when(sd.at)}` : 'not yet'
                }`,
                `kDrive ${
                  !s.autoKDrive
                    ? 'off'
                    : kd === null
                    ? '…'
                    : !kd.auth
                    ? '⚠ not connected'
                    : kd.at
                    ? `✓ ${when(kd.at)}`
                    : 'not yet'
                }`,
              ].join(' · '),
              kdWarn,
            )}
            <View style={{flexDirection: 'row', marginTop: 4}}>
              <Btn
                label="Back up now"
                disabled={backups.length === 0}
                onPress={() => startBackups()}
              />
            </View>
          </>,
          kdWarn,
        )}
      </View>
      <View style={{height: z.gap}} />
      <View
        style={{
          backgroundColor: C.fg,
          borderRadius: 8,
          padding: z.pad,
          gap: 6,
        }}>
        <Text
          style={{
            fontSize: z.small,
            fontWeight: '700',
            letterSpacing: 1.2,
            color: C.bg,
          }}>
          DO ALL
        </Text>
        <Text style={{fontSize: z.small + 1, color: C.bg}}>
          {[
            notesN > 0 ? plural(notesN, 'note') : 'no note',
            s.audioInExport
              ? prepN + newN > 0
                ? `${plural(prepN + newN, 'recording')}${
                    newN > 0 ? ` (${newN} to prepare first)` : ''
                  }${usd}`
                : 'no recording'
              : 'recordings: off',
            s.changes ? 'change package' : null,
            backups.length > 0
              ? `backups (${backups.join(', ')})`
              : 'no backup',
          ]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        <View style={{flexDirection: 'row', marginTop: 4}}>
          <View
            style={{
              flex: 1,
              borderWidth: 2,
              borderColor: C.bg,
              borderRadius: z.radius,
              backgroundColor: C.bg,
            }}>
            <Btn
              label="▶ Do all"
              grow
              onPress={() => exportNewAndModified('all')}
            />
          </View>
        </View>
      </View>
    </View>
  );
}

// 1.3.8: the Mistral key in use, and a tap to switch when there are several.
function KeySwitch(props: {ring: KeyView | null}): React.JSX.Element | null {
  const z = useSizes();
  const {ring} = props;
  if (ring === null) {
    return null;
  }
  const keys = ring.slots
    .map((k, i) => (k ? {i, name: k.name} : null))
    .filter((x): x is {i: number; name: string} => x !== null);
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 8,
        marginBottom: z.gap,
      }}>
      <Text style={{fontSize: z.small, color: C.dim}}>
        {keys.length === 0 ? 'No Mistral key yet (Settings)' : 'Mistral key:'}
      </Text>
      {keys.length === 1 && (
        <Text style={{fontSize: z.small, color: C.fg, fontWeight: '700'}}>
          {keys[0].name}
        </Text>
      )}
      {keys.length > 1 &&
        keys.map(k => (
          <Chip
            key={k.i}
            label={k.name}
            on={ring.active === k.i}
            onPress={() => {
              pickKeySlot(k.i).catch(() => false);
            }}
          />
        ))}
    </View>
  );
}

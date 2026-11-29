// SuperIndex 1.6: the Export tab of the floating window. Set up once in
// Settings, then one button: the notes and recordings to do (by name), "Do
// all" with what it should cost, the backups' state, and the recordings
// that wait for the user.
import React, {useEffect, useState} from 'react';
import {Text, View, unstable_batchedUpdates} from 'react-native';
import {journal} from '../../native/journal';
import {C, useSizes} from '../theme';
import {Btn} from '../kit';
import {listKeys, subscribeKeys} from '../../native/mistralNative';
import {type Settings, workKey} from '../../native/settings';
import {
  countNewAndModified,
  exportNewAndModified,
  type NewAndModified,
} from '../../native/autoExport';
import {findRecordings, type Found} from '../../native/audio';
import {readAudioState} from '../../native/audioStore';
import {readBackupInfo, type BackupInfo} from '../../native/backup';
import {readSdCopyInfo, type SdCopyInfo} from '../../native/sdCopy';
import {readKDriveInfo} from '../../native/kdriveCopy';
import {getKDriveAuth} from '../../native/kdrive';
import {
  AUDIO_MODELS,
  EUR_PER_USD,
  audioModelId,
} from '../../core/audio/voxtral';
import {modelSpec} from '../../core/mistral/transcribe';
import {plural} from '../../core/util/text';

const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const p2 = (n: number): string => String(n).padStart(2, '0');
const when = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${p2(d.getHours())}:${p2(
    d.getMinutes(),
  )}`;
};
const minutes = (s: number | null): string =>
  s === null ? '' : ` · ${Math.max(1, Math.round(s / 60))} min`;
const MAX_NAMES = 5;

export function ExportHub(props: {
  s: Settings;
  onAudio: () => void; // the recordings' list
}): React.JSX.Element {
  const z = useSizes();
  const {s} = props;
  const [nm, setNm] = useState<NewAndModified | null | 'error'>(null);
  const [audio, setAudio] = useState<Found | null>(null);
  const [checks, setChecks] = useState(0);
  const [mem, setMem] = useState<BackupInfo | null>(null);
  const [sd, setSd] = useState<SdCopyInfo | null>(null);
  const [kd, setKd] = useState<{auth: boolean; at: number | null} | null>(null);
  const [noKey, setNoKey] = useState(false);
  const [loaded, setLoaded] = useState(false);
  useEffect(
    () =>
      subscribeKeys(() => {
        listKeys()
          .then(r => setNoKey(r !== null && r.slots.every(k => !k)))
          .catch(() => undefined);
      }),
    [],
  );
  // 1.3.10: every look runs at once, the screen is drawn ONCE when all are
  // in, and their times go to the journal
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
      timed('checks', readAudioState()),
      timed('cache backup', readBackupInfo()),
      timed('SD', readSdCopyInfo()),
      timed(
        'kDrive',
        Promise.all([getKDriveAuth(), readKDriveInfo()]).then(([a, i]) => ({
          auth: a !== null,
          at: i?.at ?? null,
        })),
      ),
      listKeys().catch(() => null),
    ]).then(([n, a, st, m, sdi, k, keys]) => {
      if (!live) {
        return;
      }
      unstable_batchedUpdates(() => {
        setNm(n ?? 'error');
        setAudio(a);
        // only recordings still listed (a check of one copied again is old)
        const known = new Set(
          [...(a?.prepared ?? []), ...(a?.done ?? [])].map(r => r.stem),
        );
        setChecks(
          Object.keys(st?.checks ?? {}).filter(x => known.has(x)).length,
        );
        setMem(m);
        setSd(sdi);
        setKd(k);
        setNoKey(keys !== null && keys.slots.every(x => !x));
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

  // the recordings Do all will transcribe: the new ones, then those prepared
  const recs = [
    ...(audio?.groups ?? []).map(g => ({
      at: g.start?.getTime() ?? null,
      seconds: g.seconds,
    })),
    ...(audio?.prepared ?? []).map(r => ({at: r.start, seconds: r.seconds})),
  ];
  const notes = nm !== null && nm !== 'error' ? nm : null;
  // what Do all can cost at most, in euros (every page of a changed note is
  // counted; only the changed ones are sent)
  const usdMin = Object.values(AUDIO_MODELS).find(
    m => m.id === audioModelId(s.audioModel, s.audioCustom),
  )?.usdPerMin;
  const audioMin = recs.reduce((n, r) => n + (r.seconds ?? 0), 0) / 60;
  const perPage = modelSpec(s.mistralModel, s.mistralCustom).eurPer1000;
  const eur =
    (s.mistralMd && perPage !== undefined && notes !== null
      ? (notes.pages * perPage) / 1000
      : 0) + (usdMin !== undefined ? audioMin * usdMin * EUR_PER_USD : 0);
  const cost =
    eur <= 0 ? '' : eur < 0.01 ? ' · < 0.01 €' : ` · ≤ ${eur.toFixed(2)} €`;

  const label = (t: string): React.JSX.Element => (
    <Text
      style={{
        fontSize: z.small,
        fontWeight: '700',
        letterSpacing: 1.2,
        color: C.dim,
      }}>
      {t}
    </Text>
  );
  const line = (t: string, dim = false): React.JSX.Element => (
    <Text
      key={t}
      style={{fontSize: z.small + 1, color: dim ? C.dim : C.fg}}
      numberOfLines={1}>
      {t}
    </Text>
  );
  const names = (list: string[]): React.JSX.Element[] => [
    ...list.slice(0, MAX_NAMES).map(n => line(n)),
    ...(list.length > MAX_NAMES
      ? [line(`… and ${list.length - MAX_NAMES} more`, true)]
      : []),
  ];
  const backupLine = [
    s.autoCacheBackup && `cache ${mem ? `✓ ${when(mem.at)}` : 'not yet'}`,
    s.autoSdCopy && `SD card ${sd ? `✓ ${when(sd.at)}` : 'not yet'}`,
    s.autoKDrive &&
      `kDrive ${
        kd === null
          ? '…'
          : !kd.auth
          ? '⚠ not connected'
          : kd.at
          ? `✓ ${when(kd.at)}`
          : 'not yet'
      }`,
  ].filter(Boolean) as string[];

  return (
    <View style={{padding: z.pad, gap: z.gap}}>
      {noKey && line('⚠ No Mistral key: add one in Settings (⚙).')}
      <View style={{gap: 3}}>
        {label(`NOTES${notes !== null ? ` · ${notes.notes}` : ''}`)}
        {nm === null
          ? line('Looking…', true)
          : nm === 'error'
          ? line('Could not read Note and Document.')
          : nm.notes === 0
          ? line('Every note is up to date.', true)
          : names(nm.names)}
      </View>
      <View style={{gap: 3}}>
        {label(`RECORDINGS${audio !== null ? ` · ${recs.length}` : ''}`)}
        {audio === null
          ? line(
              loaded ? 'Could not look (close and reopen).' : 'Looking…',
              true,
            )
          : recs.length === 0
          ? line(
              audio.sources.length === 0
                ? 'Nothing new · no mic plugged in, no folder.'
                : 'Nothing new.',
              true,
            )
          : names(
              recs.map(r =>
                r.at !== null
                  ? `${when(r.at)}${minutes(r.seconds)}`
                  : `Recording${minutes(r.seconds)}`,
              ),
            )}
        <View style={{flexDirection: 'row', marginTop: 4}}>
          {/* 1.7: a real button (a line of text at the bottom went unseen) */}
          <Btn
            label={
              checks > 0
                ? `🎙 ${plural(checks, 'recording')} to check ›`
                : 'Recordings ›'
            }
            on={checks > 0}
            onPress={props.onAudio}
          />
        </View>
      </View>
      <View style={{flexDirection: 'row'}}>
        <Btn
          label={`▶ Do all${cost}`}
          on
          grow
          // never greyed on a count that may be a minute old (a page just
          // written): the export looks again itself
          onPress={() => exportNewAndModified()}
        />
      </View>
      {line(
        backupLine.length > 0
          ? `Backups · ${backupLine.join(' · ')}`
          : 'No backup after Do all (Settings → Export & backups).',
        true,
      )}
    </View>
  );
}

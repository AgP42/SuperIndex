// SuperIndex 1.1: the recordings' list of the floating window (Export tab →
// "Recordings ›"). New recordings (the DJI Mic plugged in, the folders chosen
// in Settings) are listed, the parts of one meeting together: tick and
// Prepare (compressed, kept on the SD card), or Ignore. Prepared recordings
// are transcribed now, or by the next "Do all" when ticked in Settings.
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {ScrollView, Text, TouchableOpacity, View} from 'react-native';
import {C, useSizes} from '../theme';
import {Btn, Check} from '../kit';
import {type Settings, workKey} from '../../native/settings';
import {journal} from '../../native/journal';
import {
  findRecordings,
  forgetIgnored,
  ignoreGroup,
  unprepare,
  type Found,
} from '../../native/audio';
import {startAudioPrepare, startAudioTranscribe} from '../../native/exportJob';
import {AUDIO_MODELS, audioModelId, clock} from '../../core/audio/voxtral';
import {groupStem, type AudioGroup} from '../../core/audio/group';

const mb = (b: number): string => `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`;
const short = (p: string): string =>
  p
    .replace(/^\/storage\/emulated\/0\//, '')
    .replace(/^\/(storage|mnt\/media_rw)\/[0-9A-F-]+\//i, 'USB or card/');

export function AudioTab(props: {
  s: Settings;
  onSettings: () => void;
}): React.JSX.Element {
  const z = useSizes();
  const {s} = props;
  const [found, setFound] = useState<Found | null>(null);
  const [err, setErr] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // 1.3.6: a recording seen before keeps its tick (a new look re-ticked
  // all); a new one is ticked
  const seen = useRef(new Set<string>());
  const live = useRef(true);
  useEffect(
    () => () => {
      live.current = false;
    },
    [],
  );
  const key = workKey(s);
  const look = useCallback((): void => {
    setFound(null);
    setErr('');
    const t0 = Date.now();
    findRecordings(s)
      .then(f => {
        journal(
          `  perf · Recordings in ${Date.now() - t0} ms: ${
            f.groups.length
          } new, ${f.prepared.length} prepared, ${f.sources.length} source(s)`,
        ).catch(() => undefined);
        if (!live.current) {
          return;
        }
        const fresh = new Set(
          f.groups.filter(g => !seen.current.has(g.id)).map(g => g.id),
        );
        f.groups.forEach(g => seen.current.add(g.id));
        setFound(f);
        setPicked(
          prev =>
            new Set(
              f.groups
                .filter(g => prev.has(g.id) || fresh.has(g.id))
                .map(g => g.id),
            ),
        );
      })
      .catch(
        e => live.current && setErr(`Could not look: ${(e as Error).message}`),
      );
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(look, [look]);
  const oops = (e: unknown): void =>
    setErr(`Could not do it: ${(e as Error).message}`);

  const model = audioModelId(s.audioModel, s.audioCustom);
  const usdMin = Object.values(AUDIO_MODELS).find(
    m => m.id === model,
  )?.usdPerMin;
  const label = (t: string): React.JSX.Element => (
    <Text
      style={{
        fontSize: z.small - 1,
        fontWeight: '700',
        letterSpacing: 1.2,
        color: C.dim,
        marginTop: z.gap,
        marginBottom: 4,
      }}>
      {t}
    </Text>
  );
  const describe = (g: AudioGroup): string => {
    const size = g.files.reduce((n, f) => n + f.size, 0);
    const kinds = [
      ...new Set(g.files.map(f => f.name.replace(/^.*\./, '.'))),
    ].join(' ');
    return [
      g.seconds !== null ? clock(g.seconds) : null,
      g.files.length > 1 ? `${g.files.length} parts` : null,
      kinds,
      mb(size),
    ]
      .filter(Boolean)
      .join(' · ');
  };
  const toggle = (id: string): void =>
    setPicked(prev => {
      const n = new Set(prev);
      if (n.has(id)) {
        n.delete(id);
      } else {
        n.add(id);
      }
      return n;
    });

  if (err !== '') {
    return (
      <View style={{padding: z.pad}}>
        <Text style={{fontSize: z.font, color: C.fg}}>{err}</Text>
        <View style={{flexDirection: 'row', marginTop: z.gap}}>
          <Btn label="Look again" onPress={look} />
        </View>
      </View>
    );
  }
  if (found === null) {
    return (
      <View style={{padding: z.pad}}>
        <Text style={{fontSize: z.font, color: C.dim}}>
          Looking for recordings…
        </Text>
      </View>
    );
  }
  const chosen = found.groups.filter(g => picked.has(g.id));
  const preparedMin =
    found.prepared.reduce((n, r) => n + (r.seconds ?? 0), 0) / 60;
  return (
    <ScrollView
      style={{maxHeight: 640}}
      contentContainerStyle={{padding: z.pad}}>
      <Text style={{fontSize: z.small, color: C.dim}} numberOfLines={3}>
        {found.sources.length === 0
          ? 'No folder to look in: plug in the DJI Mic, or add a folder in Settings → Audio.'
          : `Looking in ${found.sources.map(short).join(', ')}`}
      </Text>
      <View style={{flexDirection: 'row', gap: 8, marginTop: z.gap}}>
        <Btn label="Look again" onPress={look} />
        <Btn label="Audio settings" onPress={props.onSettings} />
      </View>

      {label(`NEW · ${found.groups.length}`)}
      {found.groups.length === 0 ? (
        <Text style={{fontSize: z.font, color: C.fg}}>Nothing new.</Text>
      ) : (
        <>
          {found.groups.map(g => (
            <View
              key={g.id}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                borderBottomWidth: 1,
                borderColor: C.faint,
                paddingVertical: 4,
              }}>
              <View style={{flex: 1}}>
                <Check
                  label={groupStem(g)
                    .replace('_', ' ')
                    .replace(/(\d\d)(\d\d)$/, '$1:$2')}
                  hint={describe(g)}
                  on={picked.has(g.id)}
                  onPress={() => toggle(g.id)}
                />
              </View>
              <TouchableOpacity
                onPress={() => ignoreGroup(g).then(look).catch(oops)}
                style={{
                  paddingHorizontal: 10,
                  height: z.touch,
                  justifyContent: 'center',
                }}>
                <Text
                  style={{fontSize: z.small, fontWeight: '700', color: C.fg}}>
                  Ignore
                </Text>
              </TouchableOpacity>
            </View>
          ))}
          <View style={{flexDirection: 'row', marginTop: z.gap}}>
            <Btn
              label={`Prepare ${chosen.length}`}
              on
              grow
              disabled={chosen.length === 0}
              onPress={() => startAudioPrepare(chosen)}
            />
          </View>
          <Text style={{fontSize: z.small, color: C.dim, marginTop: 4}}>
            {s.audioKeep === 'none'
              ? 'Compressed for sending; nothing is kept.'
              : 'Compressed into one .aac per recording, kept on the SD card.'}{' '}
            Nothing is sent yet.
          </Text>
        </>
      )}

      {label(`PREPARED · ${found.prepared.length}`)}
      {found.prepared.length === 0 ? (
        <Text style={{fontSize: z.font, color: C.fg}}>None.</Text>
      ) : (
        <>
          {found.prepared.map(r => (
            <View
              key={r.id}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                borderBottomWidth: 1,
                borderColor: C.faint,
                paddingVertical: 6,
              }}>
              <View style={{flex: 1}}>
                <Text
                  style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
                  {r.stem.replace('_', ' ').replace(/(\d\d)(\d\d)$/, '$1:$2')}
                  {r.state === 'failed' ? '  ⚠' : ''}
                </Text>
                <Text
                  style={{fontSize: z.small, color: C.dim}}
                  numberOfLines={2}>
                  {[
                    r.seconds !== null ? clock(r.seconds) : null,
                    r.sources.length > 1 ? `${r.sources.length} parts` : null,
                    r.state === 'failed' ? `failed: ${r.error ?? ''}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => unprepare(r).then(look).catch(oops)}
                accessibilityLabel="Undo the preparation"
                style={{
                  paddingHorizontal: 10,
                  height: z.touch,
                  justifyContent: 'center',
                }}>
                <Text
                  style={{fontSize: z.small, fontWeight: '700', color: C.fg}}>
                  Undo
                </Text>
              </TouchableOpacity>
            </View>
          ))}
          <View style={{flexDirection: 'row', marginTop: z.gap}}>
            <Btn
              label={`Transcribe now${
                usdMin !== undefined && preparedMin > 0
                  ? ` (≈ ${(preparedMin * usdMin).toFixed(2)} $)`
                  : ''
              }`}
              on
              grow
              onPress={() => startAudioTranscribe()}
            />
          </View>
          <Text style={{fontSize: z.small, color: C.dim, marginTop: 4}}>
            {s.audioInExport
              ? 'Or let the next "Do all" do it.'
              : 'Transcripts go to Note/Audio/ (a copy in the export).'}
          </Text>
        </>
      )}
      {found.ignored > 0 && (
        <TouchableOpacity
          onPress={() => forgetIgnored().then(look).catch(oops)}
          style={{marginTop: z.gap}}>
          <Text
            style={{
              fontSize: z.small,
              color: C.dim,
              textDecorationLine: 'underline',
            }}>
            {found.ignored} ignored file{found.ignored === 1 ? '' : 's'} · show
            them again
          </Text>
        </TouchableOpacity>
      )}
    </ScrollView>
  );
}

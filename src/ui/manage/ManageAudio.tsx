// SuperIndex 1.13: Settings → Manage transcripts → Recordings. Every
// recording known and the audio kept; 1.13.2: a line tapped opens the
// recording's sheet (the same as in the floating window), Read opens it in
// the reader here.
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Dimensions, Text, TouchableOpacity, View} from 'react-native';
import {C, useSizes} from '../theme';
import {Btn, Section} from '../kit';
import type {Settings} from '../../native/settings';
import {
  deleteStray,
  listStoredAudio,
  type StoredAudio,
  type StoredRec,
} from '../../native/audioManage';
import {readAudioState, type AudioLink} from '../../native/audioStore';
import {deleteTranscript} from '../../native/audio';
import {clock} from '../../core/audio/voxtral';
import {RecordingSheet, recTitle as title} from '../audio/RecordingSheet';
import {ReaderOf} from '../audio/AudioTab';

const mb = (n: number): string =>
  n >= 1e6
    ? `${(n / 1e6).toFixed(1)} MB`
    : `${Math.max(1, Math.round(n / 1e3))} KB`;

export function ManageAudio(props: {s: Settings}): React.JSX.Element {
  const z = useSizes();
  const {s} = props;
  const [data, setData] = useState<StoredAudio | null>(null);
  const [links, setLinks] = useState<Record<string, AudioLink>>({});
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [reading, setReading] = useState<{stem: string; md: string} | null>(
    null,
  );
  const [askStray, setAskStray] = useState<string | null>(null);
  const live = useRef(true);
  useEffect(
    () => () => {
      live.current = false;
    },
    [],
  );
  const look = useCallback((): void => {
    setErr('');
    Promise.all([listStoredAudio(), readAudioState()])
      .then(([d, st]) => {
        if (live.current) {
          setData(d);
          setLinks(st.links ?? {});
        }
      })
      .catch(
        e => live.current && setErr(`Could not look: ${(e as Error).message}`),
      );
  }, []);
  useEffect(look, [look]);
  const say = (m: string): void => {
    if (live.current) {
      setMsg(m);
    }
  };

  if (reading !== null) {
    return (
      <Section title="Recordings">
        <ReaderOf
          s={s}
          md={reading.md}
          height={Math.round(Dimensions.get('window').height * 0.75)}
          onBack={() => {
            setReading(null);
            look();
          }}
          onDelete={(how, withAac) =>
            deleteTranscript(s, reading.stem, how, withAac)
          }
        />
      </Section>
    );
  }

  const small = (t: string, bold = false): React.JSX.Element => (
    <Text
      style={{
        fontSize: z.small,
        color: bold ? C.fg : C.dim,
        fontWeight: bold ? '700' : '400',
      }}>
      {t}
    </Text>
  );
  const row = {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    gap: 6,
  };

  const recRow = (r: StoredRec): React.JSX.Element => {
    const shown = open === r.stem;
    return (
      <View
        key={r.stem}
        style={{
          borderBottomWidth: 1,
          borderColor: C.faint,
          paddingVertical: 6,
          gap: 2,
        }}>
        <TouchableOpacity onPress={() => setOpen(shown ? null : r.stem)}>
          <Text style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
            {title(r.stem)}
            <Text style={{fontWeight: '400', color: C.dim}}>
              {r.seconds !== null ? `  ${clock(r.seconds)}` : ''}
              {`  · ${r.state}`}
              {r.check !== null ? ' · to check' : ''}
              {shown ? '  ▾' : '  ›'}
            </Text>
          </Text>
          {small(
            `${r.note !== null ? `🔗 ${r.note}` : 'no note'} · ${
              r.audio !== null ? `audio ${mb(r.audioBytes)}` : 'no audio kept'
            }${r.state === 'failed' && r.error ? ` · ${r.error}` : ''}`,
          )}
        </TouchableOpacity>
        {shown && (
          <RecordingSheet
            s={s}
            rec={r.rec}
            link={links[r.stem] ?? null}
            check={r.check}
            hasAudio={r.audio !== null}
            onRead={md => setReading({stem: r.stem, md})}
            onChanged={look}
            say={say}
          />
        )}
      </View>
    );
  };

  return (
    <Section title="Recordings">
      <Text style={{fontSize: z.small, color: C.dim}}>
        Every recording the plugin knows, and the audio it keeps (SD
        card/SuperIndex-Audio). Tap one for its sheet.
      </Text>
      <View style={[row, {marginTop: z.gap}]}>
        <Btn label="Look again" onPress={look} />
      </View>
      {msg !== '' && (
        <Text style={{fontSize: z.small, color: C.fg, marginTop: z.gap}}>
          {msg}
        </Text>
      )}
      {err !== '' ? (
        <Text style={{fontSize: z.font, color: C.fg, marginTop: z.gap}}>
          {err}
        </Text>
      ) : data === null ? (
        <Text style={{fontSize: z.font, color: C.dim, marginTop: z.gap}}>
          Looking…
        </Text>
      ) : (
        <>
          <Text style={{fontSize: z.font, color: C.fg, marginTop: z.gap}}>
            {data.recs.length} recording{data.recs.length === 1 ? '' : 's'} ·
            audio kept: {mb(data.bytes)}
            {data.sd === null ? ' · no SD card found' : ''}
          </Text>
          {data.recs.map(recRow)}
          {data.stray.length > 0 && (
            <View style={{marginTop: z.gap * 2, gap: 4}}>
              <Text style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
                Audio no recording uses · {data.stray.length}
              </Text>
              {small(
                'Left by an older version, or by a recording undone. Not a file of the mic.',
              )}
              {data.stray.map(f => (
                <View
                  key={f.path}
                  style={{
                    borderBottomWidth: 1,
                    borderColor: C.faint,
                    paddingVertical: 4,
                    gap: 4,
                  }}>
                  {small(
                    `${f.path.slice(f.path.lastIndexOf('/') + 1)} · ${mb(
                      f.bytes,
                    )}`,
                    true,
                  )}
                  <View style={row}>
                    {askStray === f.path ? (
                      <>
                        <Btn
                          label="Delete it"
                          onPress={() => {
                            setAskStray(null);
                            deleteStray(f.path)
                              .then(() => say('Unused audio deleted.'))
                              .catch(e =>
                                say(`Could not do it: ${(e as Error).message}`),
                              )
                              .finally(look);
                          }}
                        />
                        <Btn label="Cancel" onPress={() => setAskStray(null)} />
                      </>
                    ) : (
                      <Btn
                        label="Delete…"
                        onPress={() => setAskStray(f.path)}
                      />
                    )}
                  </View>
                </View>
              ))}
            </View>
          )}
        </>
      )}
    </Section>
  );
}

// SuperIndex 1.6: the recordings' list of the floating window (Export tab →
// "Recordings ›"). Do all copies, transcribes and links them by itself; this
// list shows what waits for the user ("to check": which note, or Voxtral
// repeated itself), the new ones (Ignore keeps one out), and the
// transcribed ones. 1.13.2: each opens the recording's sheet (the same as
// in Settings → Manage transcripts).
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {ScrollView, Text, TouchableOpacity, View} from 'react-native';
import {C, useSizes} from '../theme';
import {Btn} from '../kit';
import {type Settings, workKey} from '../../native/settings';
import {journal} from '../../native/journal';
import {
  deleteTranscript,
  findRecordings,
  forgetIgnored,
  ignoreGroup,
  unprepare,
  type Found,
} from '../../native/audio';
import {clock} from '../../core/audio/voxtral';
import {groupStem} from '../../core/audio/group';
import {
  readAudioState,
  type AudioCheck,
  type AudioLink,
  type AudioRec,
} from '../../native/audioStore';
import {stemOf} from '../../native/audioMd';
import {loadReaderDoc} from '../../native/reader';
import {
  audioSpeakers,
  editAudioSection,
  renameAudioSpeakers,
} from '../../native/edits';
import {MdReader} from '../reader/MdReader';
import {noteName} from '../../core/export/naming';
import {RecordingSheet, recTitle as title} from './RecordingSheet';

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
  const [links, setLinks] = useState<Record<string, AudioLink>>({});
  const [checks, setChecks] = useState<Record<string, AudioCheck>>({});
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState<string | null>(null); // a sheet open
  const [reading, setReading] = useState<{stem: string; md: string} | null>(
    null,
  );
  const live = useRef(true);
  useEffect(
    () => () => {
      live.current = false;
    },
    [],
  );
  const key = workKey(s);
  const look = useCallback((): void => {
    setErr('');
    const t0 = Date.now();
    Promise.all([findRecordings(s), readAudioState()])
      .then(([f, st]) => {
        journal(
          `  perf · Recordings in ${Date.now() - t0} ms: ${
            f.groups.length
          } new, ${f.prepared.length} prepared, ${f.sources.length} source(s)`,
        ).catch(() => undefined);
        if (live.current) {
          setFound(f);
          setLinks(st.links ?? {});
          setChecks(st.checks ?? {});
        }
      })
      .catch(
        e => live.current && setErr(`Could not look: ${(e as Error).message}`),
      );
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(look, [look]);
  const oops = (e: unknown): void =>
    setErr(`Could not do it: ${(e as Error).message}`);
  const say = (m: string): void => {
    if (live.current) {
      setMsg(m);
    }
  };

  if (reading !== null) {
    return (
      <ReaderOf
        s={s}
        md={reading.md}
        onBack={() => {
          setReading(null);
          look();
        }}
        onDelete={(how, withAac) =>
          deleteTranscript(s, reading.stem, how, withAac)
        }
      />
    );
  }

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
  const small = (t: string, bold = false): React.JSX.Element => (
    <Text
      style={{
        fontSize: z.small,
        color: bold ? C.fg : C.dim,
        fontWeight: bold ? '700' : '400',
      }}
      numberOfLines={2}>
      {t}
    </Text>
  );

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
  const all = [...found.prepared, ...found.done];
  const toCheck = all.filter(r => checks[r.stem] !== undefined);
  // a recording's line; tapped, its sheet (always open when to check)
  const row = (
    r: AudioRec,
    under: string,
    always = false,
  ): React.JSX.Element => {
    const shown = always || open === r.stem;
    return (
      <View
        key={r.id}
        style={{
          borderBottomWidth: 1,
          borderColor: C.faint,
          paddingVertical: 6,
        }}>
        <TouchableOpacity
          disabled={always}
          onPress={() => setOpen(shown ? null : r.stem)}>
          <Text style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
            {title(r.stem)}
            <Text style={{fontWeight: '400', color: C.dim}}>
              {r.seconds !== null ? `  ${clock(r.seconds)}` : ''}
              {always ? '' : shown ? '  ▾' : '  ›'}
            </Text>
          </Text>
          {!shown && small(under)}
        </TouchableOpacity>
        {shown && (
          <RecordingSheet
            s={s}
            rec={r}
            link={links[r.stem] ?? null}
            check={checks[r.stem] ?? null}
            onRead={md => setReading({stem: r.stem, md})}
            onChanged={look}
            say={say}
          />
        )}
      </View>
    );
  };
  const linkText = (stem: string): string =>
    links[stem] !== undefined
      ? `🔗 ${noteName(links[stem].note)} · p. ${links[stem].notePage + 1}`
      : 'no note linked';
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={{maxHeight: 640}}
      contentContainerStyle={{paddingHorizontal: z.pad, paddingBottom: z.pad}}>
      <Text style={{fontSize: z.small, color: C.dim}}>
        {found.sources.length === 0
          ? 'No mic plugged in, no folder chosen (Settings → Recordings).'
          : `Looking in ${found.sources.map(short).join(', ')}`}
      </Text>
      <View style={{flexDirection: 'row', gap: 8, marginTop: z.gap}}>
        <Btn label="Look again" onPress={look} />
        <Btn label="Audio settings" onPress={props.onSettings} />
      </View>
      {msg !== '' && (
        <Text style={{fontSize: z.small, color: C.fg, marginTop: z.gap}}>
          {msg}
        </Text>
      )}

      {toCheck.length > 0 && label(`TO CHECK · ${toCheck.length}`)}
      {toCheck.map(r => row(r, '', true))}

      {label(`NEW · ${found.groups.length + found.prepared.length}`)}
      {found.groups.length + found.prepared.length === 0 ? (
        <Text style={{fontSize: z.font, color: C.fg}}>Nothing new.</Text>
      ) : (
        small('"Do all" copies and transcribes them.')
      )}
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
          <Text style={{flex: 1, fontSize: z.font, color: C.fg}}>
            {title(groupStem(g))}
            <Text style={{color: C.dim}}>
              {g.seconds !== null ? `  ${clock(g.seconds)}` : ''}
              {g.files.length > 1 ? ` · ${g.files.length} parts` : ''}
            </Text>
          </Text>
          <Btn
            label="Ignore"
            onPress={() => ignoreGroup(g).then(look).catch(oops)}
          />
        </View>
      ))}
      {found.prepared
        .filter(r => checks[r.stem] === undefined)
        .map(r =>
          r.state === 'failed' ? (
            <View
              key={r.id}
              style={{
                borderBottomWidth: 1,
                borderColor: C.faint,
                paddingVertical: 6,
              }}>
              <Text style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
                {title(r.stem)}
              </Text>
              {small(`⚠ ${r.error ?? 'failed'}: tried again by "Do all"`)}
              <View style={{flexDirection: 'row', marginTop: 4}}>
                <Btn
                  label="Copy it again"
                  onPress={() => unprepare(r).then(look).catch(oops)}
                />
              </View>
            </View>
          ) : (
            row(r, 'copied, to transcribe')
          ),
        )}

      {label(`TRANSCRIBED · ${found.done.length}`)}
      {found.done.length > 0 && small('Tap one for its sheet.')}
      {found.done
        .filter(r => checks[r.stem] === undefined)
        .map(r => row(r, linkText(r.stem)))}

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

// A transcript read from the list (the reader of the search, with Delete).
export function ReaderOf(props: {
  s: Settings;
  md: string;
  onBack: () => void;
  onDelete?: (how: 'forever' | 'again', withAac: boolean) => Promise<void>;
  height?: number;
}): React.JSX.Element {
  const z = useSizes();
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    loadReaderDoc(props.s, props.md)
      .then(d => on && setText(d.md))
      .catch(() => on && setText(''));
    return () => {
      on = false;
    };
  }, [props.s, props.md]);
  if (text === null) {
    return (
      <Text style={{padding: z.pad, fontSize: z.font, color: C.dim}}>
        Opening…
      </Text>
    );
  }
  return (
    <View style={{height: props.height ?? 640}}>
      <MdReader
        md={text}
        note={short(props.md)}
        page={null}
        q={null}
        backLabel="Recordings"
        onBack={props.onBack}
        onDelete={props.onDelete}
        onEdit={(title, nth, body) =>
          editAudioSection(props.s, props.md, title, nth, body)
        }
        speakers={() => audioSpeakers(stemOf(props.md))}
        onSpeakers={names => renameAudioSpeakers(props.s, props.md, names)}
      />
    </View>
  );
}

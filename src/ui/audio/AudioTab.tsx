// SuperIndex 1.6: the recordings' list of the floating window (Export tab →
// "Recordings ›"). Do all copies, transcribes and links them by itself; this
// list shows what waits for the user ("to check": which note, or Voxtral
// repeated itself), the new ones (Ignore keeps one out), and the
// transcribed ones, opened in the reader (where one can be deleted).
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
  forgetRecording,
  ignoreGroup,
  recStart,
  unprepare,
  type Found,
} from '../../native/audio';
import {clock} from '../../core/audio/voxtral';
import {groupStem} from '../../core/audio/group';
import {
  findNoteCandidates,
  setAudioCheck,
  setAudioLink,
} from '../../native/noteLinks';
import {
  readAudioState,
  type AudioCheck,
  type AudioLink,
  type AudioRec,
} from '../../native/audioStore';
import {
  askTopics,
  readAudioData,
  saveAudioData,
  stemOf,
  writeAudioMd,
} from '../../native/audioMd';
import {loadReaderDoc} from '../../native/reader';
import {
  audioSpeakers,
  editAudioSection,
  renameAudioSpeakers,
} from '../../native/edits';
import {MdReader} from '../reader/MdReader';
import {noteName} from '../../core/export/naming';
import type {NoteCandidate} from '../../core/links';

const short = (p: string): string =>
  p
    .replace(/^\/storage\/emulated\/0\//, '')
    .replace(/^\/(storage|mnt\/media_rw)\/[0-9A-F-]+\//i, 'USB or card/');
const title = (stem: string): string =>
  stem.replace('_', ' ').replace(/(\d\d)(\d\d)$/, '$1:$2');
const WHY: Record<AudioCheck, string> = {
  several: 'several notes were stamped near it',
  none: 'no note stamped within 15 min',
  lost: 'its linked page was not found any more',
  loop: 'Voxtral repeated itself: some text is missing',
};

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
  // the candidates shown for one recording
  const [cand, setCand] = useState<{
    stem: string;
    list: NoteCandidate[];
  } | null>(null);
  const [reading, setReading] = useState<{stem: string; md: string} | null>(
    null,
  );
  // the recording whose "Delete…" asks to confirm
  const [dropping, setDropping] = useState<string | null>(null);
  const busy = useRef(false); // one paid topics call at a time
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

  // a note chosen by hand: linked, and a transcribed recording asks Mistral
  // its topics again (the note gives the speakers' names)
  const pick = (r: AudioRec, c: NoteCandidate | null): void => {
    if (busy.current) {
      setMsg('Wait: Mistral is still answering for another recording.');
      return;
    }
    setCand(null);
    const link: AudioLink | null =
      c === null
        ? null
        : {
            note: c.path,
            notePage: c.page,
            ...(c.pageId !== undefined ? {pageId: c.pageId} : {}),
          };
    busy.current = true;
    setAudioLink(r.stem, link)
      .then(async () => {
        const d = r.state === 'done' ? await readAudioData(r.stem) : null;
        if (d === null) {
          return; // not transcribed yet: Do all uses the note
        }
        if (link === null) {
          // no note: its header and the names guessed from it go
          const nd = d.speakersOk === true ? d : {...d, speakers: undefined};
          await saveAudioData(nd);
          await writeAudioMd(s, nd);
          return;
        }
        if (d.edited !== undefined) {
          // corrected by hand: kept as it is, no paid call for nothing
          await writeAudioMd(s, d);
          setMsg(
            `${title(r.stem)}: linked (corrected by hand, kept as it is).`,
          );
          return;
        }
        setMsg(`Asking Mistral the topics of ${title(r.stem)}…`);
        const t = await askTopics(s, d);
        await writeAudioMd(s, t.data);
        setMsg(`${title(r.stem)}: topics and names updated.`);
      })
      .then(look)
      .catch(oops)
      .finally(() => {
        busy.current = false;
      });
  };
  const drop = (r: AudioRec): void => {
    if (busy.current) {
      setMsg('Wait: Mistral is still answering for another recording.');
      return;
    }
    busy.current = true;
    setDropping(null);
    setCand(null);
    forgetRecording(s, r.stem)
      .then(() => setMsg(`${title(r.stem)}: deleted for good.`))
      .then(look)
      .catch(oops)
      .finally(() => {
        busy.current = false;
      });
  };
  const choose = (r: AudioRec): void => {
    setCand(null);
    setDropping(null);
    findNoteCandidates(s, recStart(r), r.seconds)
      .then(list => live.current && setCand({stem: r.stem, list}))
      .catch(oops);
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
  const linkText = (stem: string): string | null =>
    links[stem] !== undefined
      ? `🔗 ${noteName(links[stem].note)} · p. ${links[stem].notePage + 1}`
      : null;
  const candBlock = (r: AudioRec): React.JSX.Element | null =>
    cand === null || cand.stem !== r.stem ? null : (
      <View style={{gap: 4, paddingTop: 4}}>
        {cand.list.length === 0 &&
          small('No note stamped within 15 min of this recording.')}
        <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 6}}>
          {cand.list.slice(0, 5).map(c => (
            <Btn
              key={`${c.path}:${c.page}`}
              label={`${noteName(c.path)} p. ${c.page + 1}`}
              onPress={() => pick(r, c)}
            />
          ))}
          <Btn label="No note" onPress={() => pick(r, null)} />
        </View>
      </View>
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
  const row = (
    r: AudioRec,
    body: React.ReactNode,
    onPress?: () => void,
  ): React.JSX.Element => (
    <View
      key={r.id}
      style={{borderBottomWidth: 1, borderColor: C.faint, paddingVertical: 6}}>
      <TouchableOpacity disabled={onPress === undefined} onPress={onPress}>
        <Text style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
          {title(r.stem)}
          <Text style={{fontWeight: '400', color: C.dim}}>
            {r.seconds !== null ? `  ${clock(r.seconds)}` : ''}
          </Text>
        </Text>
      </TouchableOpacity>
      {body}
    </View>
  );
  return (
    <ScrollView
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
      {toCheck.map(r =>
        row(
          r,
          <>
            {small(WHY[checks[r.stem]], true)}
            {linkText(r.stem) !== null && small(linkText(r.stem) as string)}
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                gap: 6,
                marginTop: 4,
              }}>
              {checks[r.stem] === 'loop' ? (
                <Btn
                  label="OK"
                  onPress={() =>
                    setAudioCheck(r.stem, null).then(look).catch(oops)
                  }
                />
              ) : (
                <>
                  <Btn label="Choose a note…" onPress={() => choose(r)} />
                  <Btn label="No note" onPress={() => pick(r, null)} />
                </>
              )}
              {r.md !== undefined && (
                <Btn
                  label="Read"
                  onPress={() => setReading({stem: r.stem, md: r.md as string})}
                />
              )}
              <Btn
                label="Delete…"
                onPress={() => {
                  setCand(null);
                  setDropping(r.stem);
                }}
              />
            </View>
            {dropping === r.stem && (
              <View style={{gap: 4, paddingTop: 4}}>
                {small(
                  'Delete this recording for good? Its transcript (.txt, export .md, search) and the audio the plugin made (.aac on the SD card) go; the original files on the mic are not touched (if they were deleted after the transcription, this .aac is the last copy of the audio), and it is never brought back.',
                )}
                <View style={{flexDirection: 'row', gap: 6}}>
                  <Btn label="Delete for good" onPress={() => drop(r)} />
                  <Btn label="Cancel" onPress={() => setDropping(null)} />
                </View>
              </View>
            )}
            {candBlock(r)}
          </>,
        ),
      )}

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
      {found.prepared.map(r =>
        row(
          r,
          r.state === 'failed' ? (
            <>
              {small(`⚠ ${r.error ?? 'failed'}: tried again by "Do all"`)}
              <View style={{flexDirection: 'row', marginTop: 4}}>
                <Btn
                  label="Copy it again"
                  onPress={() => unprepare(r).then(look).catch(oops)}
                />
              </View>
            </>
          ) : (
            small('copied, to transcribe')
          ),
        ),
      )}

      {label(`TRANSCRIBED · ${found.done.length}`)}
      {found.done.length > 0 && small('Tap one to read it.')}
      {found.done.map(r =>
        row(
          r,
          <>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}>
              {small(linkText(r.stem) ?? 'no note linked')}
              <TouchableOpacity
                onPress={() => choose(r)}
                style={{paddingHorizontal: 8, paddingVertical: 4}}>
                <Text
                  style={{fontSize: z.small, fontWeight: '700', color: C.fg}}>
                  Note…
                </Text>
              </TouchableOpacity>
            </View>
            {candBlock(r)}
          </>,
          r.md !== undefined
            ? () => setReading({stem: r.stem, md: r.md as string})
            : undefined,
        ),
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

// A transcript read from the list (the reader of the search, with Delete).
function ReaderOf(props: {
  s: Settings;
  md: string;
  onBack: () => void;
  onDelete: (how: 'forever' | 'again', withAac: boolean) => Promise<void>;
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
    <View style={{height: 640}}>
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

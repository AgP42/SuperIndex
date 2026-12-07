// SuperIndex 1.13.2: one recording's sheet, the same in the floating window
// (Export → Recordings) and in Settings → Manage transcripts: read it,
// choose its note (or none), transcribe it again, delete its audio, delete
// it for good. Each paid or destructive action asks first.
import React, {useEffect, useRef, useState} from 'react';
import {Text, View} from 'react-native';
import {C, useSizes} from '../theme';
import {Btn, Field} from '../kit';
import type {Settings} from '../../native/settings';
import {recStart} from '../../native/audio';
import {panelKeyboard} from '../../native/panelWindow';
import {
  audioCostEur,
  deleteAudioOnly,
  forgetRecordingNow,
  hasOwnAudio,
  transcribeAgain,
} from '../../native/audioManage';
import {
  findNotePicks,
  pickNotePage,
  setAudioCheck,
  setAudioLink,
} from '../../native/noteLinks';
import type {AudioCheck, AudioLink, AudioRec} from '../../native/audioStore';
import {
  askTopics,
  readAudioData,
  saveAudioData,
  writeAudioMd,
} from '../../native/audioMd';
import {noteName} from '../../core/export/naming';
import type {NoteCandidate, NotePageIds} from '../../core/links';

type Picks = {
  stamped: NoteCandidate[];
  written: NoteCandidate[];
  notes: NotePageIds[];
};
const hhmm = (ms: number): string => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(
    d.getMinutes(),
  ).padStart(2, '0')}`;
};

export const recTitle = (stem: string): string =>
  stem.replace('_', ' ').replace(/(\d\d)(\d\d)$/, '$1:$2');

export const WHY: Record<AudioCheck, string> = {
  several: 'several notes were stamped near it',
  none: 'no note stamped within 15 min',
  lost: 'its linked page was not found any more',
  loop: 'Voxtral repeated itself: some text is missing',
};

// one paid topics call (or one change) at a time, wherever it comes from
let busy = false;

type Act = 'again' | 'audio' | 'forever';
const LABEL: Record<Act, string> = {
  again: 'Transcribe again',
  audio: 'Delete the audio',
  forever: 'Delete for good',
};

export function RecordingSheet(props: {
  s: Settings;
  rec: AudioRec;
  link: AudioLink | null;
  check: AudioCheck | null;
  hasAudio?: boolean; // its audio kept by the plugin is there (unknown: asked)
  onRead: (md: string) => void;
  onChanged: () => void; // look again
  say: (msg: string) => void;
}): React.JSX.Element {
  const z = useSizes();
  const {s, rec: r} = props;
  const [cand, setCand] = useState<Picks | null>(null);
  const [looking, setLooking] = useState(false);
  const [byName, setByName] = useState('');
  const ask0 = useRef(0); // a lookup answered after another action: dropped
  const [ask, setAsk] = useState<Act | null>(null);
  const [found, setFound] = useState<boolean | null>(props.hasAudio ?? null);
  useEffect(() => {
    if (props.hasAudio !== undefined) {
      setFound(props.hasAudio);
      return;
    }
    let on = true;
    hasOwnAudio(props.rec)
      .then(x => on && setFound(x))
      .catch(() => on && setFound(false));
    return () => {
      on = false;
    };
  }, [props.hasAudio, props.rec]);
  // the floating window takes the keyboard only while the picker is open
  // (the name typed); given back when it closes
  const picking = cand !== null;
  useEffect(() => {
    if (!picking) {
      return;
    }
    return () => panelKeyboard(false);
  }, [picking]);
  const hasAudio = found === true;
  const t = recTitle(r.stem);
  const gone = r.deleted === true;
  const notYet = r.state !== 'done';

  const run = (what: () => Promise<string | void>): void => {
    if (busy) {
      props.say('Wait: the last change is not finished.');
      return;
    }
    busy = true;
    ask0.current++;
    setAsk(null);
    setCand(null);
    what()
      .then(m => m && props.say(m))
      .catch(e => props.say(`Could not do it: ${(e as Error).message}`))
      .finally(() => {
        busy = false;
        props.onChanged();
      });
  };

  // a note chosen by hand (or none): a transcribed recording asks Mistral
  // its topics again (the note gives the speakers' names)
  const pick = (c: NoteCandidate | null): void =>
    run(async () => {
      const link: AudioLink | null =
        c === null
          ? null
          : {
              note: c.path,
              notePage: c.page,
              ...(c.pageId !== undefined ? {pageId: c.pageId} : {}),
            };
      await setAudioLink(r.stem, link);
      const d = r.state === 'done' ? await readAudioData(r.stem) : null;
      if (d === null) {
        return `${t}: ${link === null ? 'no note' : 'linked'}.`;
      }
      if (link === null) {
        // no note: its header and the names guessed from it go
        const nd = d.speakersOk === true ? d : {...d, speakers: undefined};
        await saveAudioData(nd);
        await writeAudioMd(s, nd);
        return `${t}: no note.`;
      }
      if (d.edited !== undefined) {
        await writeAudioMd(s, d); // corrected by hand: kept as it is
        return `${t}: linked (corrected by hand, kept as it is).`;
      }
      props.say(`Asking Mistral the topics of ${t}…`);
      const tp = await askTopics(s, d);
      await writeAudioMd(s, tp.data);
      return `${t}: linked, topics and names updated.`;
    });

  const confirmText = (a: Act): string => {
    if (a === 'again') {
      const eur = audioCostEur(s, r.seconds);
      return `Send its audio to Voxtral again with the next Do all${
        eur !== null ? ` (≈ ${eur.toFixed(2)} €)` : ''
      }?${
        r.md !== undefined
          ? ' Its transcript now is deleted (and a correction made by hand with it).'
          : ''
      }`;
    }
    if (a === 'audio') {
      return notYet
        ? 'Delete its audio (.aac)? It has no transcript yet, and it will never be transcribed.'
        : 'Delete its audio (.aac)? Its transcript stays, but it can no longer be transcribed again.';
    }
    return 'Delete this recording for good? Its transcript (.txt, export .md, search) and its audio kept by the plugin go; the originals on the mic are not touched (if they were deleted after the transcription, this .aac was the last copy). It is never brought back.';
  };
  const doIt = (a: Act): void =>
    a === 'again'
      ? run(async () => {
          await transcribeAgain(s, r.stem);
          return `${t}: transcribed again by the next Do all.`;
        })
      : a === 'audio'
      ? run(async () => {
          await deleteAudioOnly(r.stem);
          return `${t}: audio deleted.`;
        })
      : run(async () => {
          await forgetRecordingNow(s, r.stem);
          return `${t}: deleted for good.`;
        });

  const acts: Act[] = [];
  if (hasAudio && !(notYet && !gone && r.silent !== true)) {
    acts.push('again');
  }
  if (hasAudio && !gone) {
    acts.push('audio');
  }
  if (!gone || hasAudio) {
    acts.push('forever');
  }
  const small = (x: string, bold = false): React.JSX.Element => (
    <Text
      style={{
        fontSize: z.small,
        color: bold ? C.fg : C.dim,
        fontWeight: bold ? '700' : '400',
      }}>
      {x}
    </Text>
  );
  const row = {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    gap: 6,
  };

  return (
    <View style={{gap: 4, paddingTop: 4}}>
      {props.check !== null && small(WHY[props.check], true)}
      {small(
        props.link !== null
          ? `🔗 ${noteName(props.link.note)} · p. ${props.link.notePage + 1}`
          : 'no note linked',
      )}
      {ask === null ? (
        <View style={row}>
          {r.md !== undefined && (
            <Btn label="Read" onPress={() => props.onRead(r.md as string)} />
          )}
          {!gone && r.silent !== true && (
            <>
              <Btn
                label="Note…"
                onPress={() => {
                  if (looking) {
                    return;
                  }
                  setCand(null);
                  setByName('');
                  setLooking(true);
                  const n = ++ask0.current;
                  findNotePicks(s, recStart(r), r.seconds)
                    .then(x => n === ask0.current && setCand(x))
                    .catch(e =>
                      props.say(`Could not look: ${(e as Error).message}`),
                    )
                    .finally(() => setLooking(false));
                }}
              />
              {props.link !== null || props.check !== null ? (
                <Btn label="No note" onPress={() => pick(null)} />
              ) : null}
            </>
          )}
          {props.check === 'loop' && (
            <Btn
              label="OK"
              onPress={() =>
                run(async () => {
                  await setAudioCheck(r.stem, null);
                })
              }
            />
          )}
          {acts.map(a => (
            <Btn
              key={a}
              label={`${LABEL[a]}…`}
              onPress={() => {
                ask0.current++;
                setCand(null);
                setAsk(a);
              }}
            />
          ))}
        </View>
      ) : (
        <View style={{gap: 4}}>
          {small(confirmText(ask), true)}
          <View style={row}>
            <Btn label={LABEL[ask]} onPress={() => doIt(ask)} />
            <Btn label="Cancel" onPress={() => setAsk(null)} />
          </View>
        </View>
      )}
      {looking && small('Looking for its note…')}
      {cand !== null && (
        <View style={{gap: 4}}>
          {cand.stamped.length > 0 && small('Stamped near it:')}
          {cand.stamped.length > 0 && (
            <View style={row}>
              {cand.stamped.slice(0, 5).map(c => (
                <Btn
                  key={`${c.path}:${c.page}`}
                  label={`${noteName(c.path)} p. ${c.page + 1}`}
                  onPress={() => pick(c)}
                />
              ))}
            </View>
          )}
          {cand.written.length > 0 && small('Pages written that day:')}
          {cand.written.length > 0 && (
            <View style={row}>
              {cand.written.slice(0, 6).map(c => (
                <Btn
                  key={`${c.path}:${c.page}`}
                  label={`${noteName(c.path)} p. ${c.page + 1} · ${hhmm(
                    c.stampMs,
                  )}`}
                  onPress={() => pick(c)}
                />
              ))}
            </View>
          )}
          {cand.stamped.length + cand.written.length === 0 &&
            small('No note stamped near it, no page written that day.')}
          {small('Another note, by its name:')}
          <Field
            value={byName}
            onTouch={() => panelKeyboard(true)}
            onFocus={() => panelKeyboard(true)}
            onChangeText={setByName}
            placeholder="a few letters of its name"
          />
          {byName.trim() !== '' && (
            <View style={row}>
              {(() => {
                const q = byName.trim().toLowerCase();
                const hits = cand.notes.filter(n =>
                  noteName(n.path).toLowerCase().includes(q),
                );
                return hits.length === 0
                  ? small('No note of that name (private ones are not shown).')
                  : hits.slice(0, 8).map(n => {
                      const c = pickNotePage(recStart(r), r.seconds, n);
                      return (
                        <Btn
                          key={n.path}
                          label={`${noteName(n.path)} p. ${c.page + 1}`}
                          onPress={() => pick(c)}
                        />
                      );
                    });
              })()}
            </View>
          )}
          <View style={row}>
            <Btn label="No note" onPress={() => pick(null)} />
            <Btn
              label="Cancel"
              onPress={() => {
                ask0.current++;
                setCand(null);
              }}
            />
          </View>
        </View>
      )}
    </View>
  );
}

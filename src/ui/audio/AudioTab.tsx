// SuperIndex 1.1: the recordings' list of the floating window (Export tab →
// "Recordings ›"). New recordings (the DJI Mic plugged in, the folders chosen
// in Settings) are listed, the parts of one meeting together: tick and
// Prepare (compressed, kept on the SD card), or Ignore. Prepared recordings
// are transcribed now, or by the next "Do all" when ticked in Settings.
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {ScrollView, Text, TouchableOpacity, View} from 'react-native';
import {C, useSizes} from '../theme';
import {Btn, Check, Field} from '../kit';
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
import {findNoteCandidates, setAudioLink} from '../../native/noteLinks';
import {readAudioState} from '../../native/audioStore';
import {
  askTopics,
  readAudioData,
  saveAudioData,
  writeAudioMd,
} from '../../native/audioMd';
import {noteName} from '../../core/export/naming';
import type {NoteCandidate} from '../../core/links';
import type {AudioData} from '../../core/audio/audioData';

const mb = (b: number): string => `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`;
const short = (p: string): string =>
  p
    .replace(/^\/storage\/emulated\/0\//, '')
    .replace(/^\/(storage|mnt\/media_rw)\/[0-9A-F-]+\//i, 'USB or card/');

// 1.5.4: a file's date is when it was closed, at the END of the recording.
// With no date in the name, its start is the last part's date minus the
// length (the parts follow each other).
const startFromMtime = (
  files: ReadonlyArray<{mtime: number}>,
  seconds: number | null,
): number | null => {
  const last = files[files.length - 1];
  return last === undefined || last.mtime <= 0
    ? null
    : last.mtime - (seconds ?? 0) * 1000;
};
export function AudioTab(props: {
  s: Settings;
  onSettings: () => void;
}): React.JSX.Element {
  const z = useSizes();
  const {s} = props;
  const [found, setFound] = useState<Found | null>(null);
  const [err, setErr] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // 1.5: the note linked to a recording (by stem), the candidates shown for
  // one, and the speakers Mistral proposed (waiting for confirmation)
  const [links, setLinks] = useState<
    Record<string, {note: string; notePage: number}>
  >({});
  const [cand, setCand] = useState<{
    stem: string;
    list: NoteCandidate[];
  } | null>(null);
  const [spk, setSpk] = useState<Record<string, AudioData | null>>({});
  const [spkEdit, setSpkEdit] = useState<Record<string, string>>({});
  // 1.5.4: the recordings whose topics are being asked again (one paid call each)
  const [asking, setAsking] = useState<Record<string, true>>({});
  const askingNow = useRef(new Set<string>());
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
        readAudioState()
          .then(st => live.current && setLinks(st.links ?? {}))
          .catch(() => undefined);
        Promise.all(
          [...f.prepared, ...f.done].map(
            async r =>
              [r.stem, await readAudioData(r.stem).catch(() => null)] as const,
          ),
        )
          .then(es => live.current && setSpk(Object.fromEntries(es)))
          .catch(() => undefined);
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

  // 1.5: link the recording to a handwritten note (its stamped page feeds
  // the topics call). Ticked with no link yet: look for candidates.
  const toggleLink = (stem: string, startMs: number | null): void => {
    if (links[stem] !== undefined) {
      setAudioLink(stem, null)
        .then(() =>
          setLinks(l => {
            const n = {...l};
            delete n[stem];
            return n;
          }),
        )
        .catch(oops);
      return;
    }
    setCand(null);
    findNoteCandidates(s, startMs)
      .then(list => live.current && setCand({stem, list}))
      .catch(oops);
  };
  const pickCandidate = (stem: string, c: NoteCandidate): void => {
    setAudioLink(stem, {note: c.path, notePage: c.page})
      .then(() => {
        setLinks(l => ({...l, [stem]: {note: c.path, notePage: c.page}}));
        setCand(null);
      })
      .catch(oops);
  };
  const candBlock = (stem: string): React.JSX.Element | null => {
    if (cand === null || cand.stem !== stem) {
      return null;
    }
    return (
      <View style={{paddingLeft: z.pad + 30, paddingBottom: 6}}>
        {cand.list.length === 0 ? (
          <Text style={{fontSize: z.small, color: C.dim}}>
            No note stamped within 15 min of this recording.
          </Text>
        ) : (
          cand.list
            .slice(0, 5)
            .map(c => (
              <Check
                key={`${c.path}:${c.page}`}
                label={`${noteName(c.path)} · p. ${c.page + 1} · ${Math.round(
                  c.deltaMin,
                )} min away`}
                on={false}
                onPress={() => pickCandidate(stem, c)}
              />
            ))
        )}
      </View>
    );
  };
  const linkLine = (stem: string): React.JSX.Element | null =>
    links[stem] === undefined ? null : (
      <Text
        style={{
          fontSize: z.small,
          color: C.fg,
          paddingLeft: z.pad + 30,
          paddingBottom: 6,
        }}>
        🔗 {noteName(links[stem].note)} · p. {links[stem].notePage + 1} — its
        page feeds the topics (title, participants)
      </Text>
    );
  // 1.5: the speakers Mistral named from the note: confirm or correct, then
  // they go into the .md as they are
  // 1.5: ask Mistral again, now with the linked note (a transcript made
  // before the link was set has no note-fed overview / speaker names)
  // the names typed for a recording, forgotten once saved or replaced
  const dropEdits = (stem: string): void =>
    setSpkEdit(e =>
      Object.fromEntries(
        Object.entries(e).filter(([k]) => !k.startsWith(`${stem}|`)),
      ),
    );
  const rerunTopics = (stem: string): void => {
    const d = spk[stem];
    if (d === null || d === undefined || askingNow.current.has(stem)) {
      return;
    }
    askingNow.current.add(stem); // set at once: a second tap cannot pass
    setAsking(a => ({...a, [stem]: true}));
    askTopics(s, d)
      .then(async r => {
        await writeAudioMd(s, r.data);
        setSpk(p => ({...p, [stem]: r.data}));
        dropEdits(stem);
      })
      .catch(oops)
      .finally(() => {
        askingNow.current.delete(stem);
        setAsking(a => {
          const n = {...a};
          delete n[stem];
          return n;
        });
      });
  };
  const confirmSpeakers = (stem: string): void => {
    const d = spk[stem];
    if (d?.speakers === undefined) {
      return;
    }
    const speakers: Record<string, string> = {};
    for (const [k, v] of Object.entries(d.speakers)) {
      const nv = (spkEdit[`${stem}|${k}`] ?? v).trim();
      if (nv !== '') {
        speakers[k] = nv.slice(0, 60);
      }
    }
    const nd: AudioData = {...d, speakers, speakersOk: true};
    saveAudioData(nd)
      .then(() => writeAudioMd(s, nd))
      .then(() => {
        setSpk(p => ({...p, [stem]: nd}));
        dropEdits(stem);
      })
      .catch(oops);
  };
  const spkBlock = (stem: string): React.JSX.Element | null => {
    const d = spk[stem];
    // hidden while Mistral is asked again: its answer replaces these names
    if (d?.speakers === undefined || d.speakersOk === true || asking[stem]) {
      return null;
    }
    return (
      <View
        style={{
          marginLeft: z.pad + 30,
          marginBottom: 6,
          borderWidth: 1,
          borderColor: C.faint,
          borderRadius: z.radius,
          padding: 6,
        }}>
        <Text style={{fontSize: z.small, fontWeight: '700', color: C.fg}}>
          Speaker names (from the linked note) — confirm or correct:
        </Text>
        {Object.entries(d.speakers).map(([k, v]) => (
          <View
            key={k}
            style={{flexDirection: 'row', alignItems: 'center', marginTop: 4}}>
            <Text style={{width: 96, fontSize: z.small, color: C.dim}}>
              Speaker {k.replace(/^speaker_/, '')} →
            </Text>
            <View style={{flex: 1}}>
              <Field
                value={spkEdit[`${stem}|${k}`] ?? v}
                onChangeText={t =>
                  setSpkEdit(e => ({...e, [`${stem}|${k}`]: t}))
                }
              />
            </View>
          </View>
        ))}
        <View style={{flexDirection: 'row', marginTop: 6}}>
          <Btn label="Use these names" onPress={() => confirmSpeakers(stem)} />
        </View>
      </View>
    );
  };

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
          {found.groups.map(g => {
            const stem = groupStem(g);
            return (
              <View
                key={g.id}
                style={{borderBottomWidth: 1, borderColor: C.faint}}>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    paddingVertical: 4,
                  }}>
                  <View style={{flex: 1}}>
                    <Check
                      label={stem
                        .replace('_', ' ')
                        .replace(/(\d\d)(\d\d)$/, '$1:$2')}
                      hint={describe(g)}
                      on={picked.has(g.id)}
                      onPress={() => toggle(g.id)}
                    />
                  </View>
                  <LinkToggle
                    on={links[stem] !== undefined}
                    onPress={() =>
                      toggleLink(
                        stem,
                        g.start?.getTime() ??
                          startFromMtime(g.files, g.seconds),
                      )
                    }
                  />
                  <TouchableOpacity
                    onPress={() => ignoreGroup(g).then(look).catch(oops)}
                    style={{
                      paddingHorizontal: 10,
                      height: z.touch,
                      justifyContent: 'center',
                    }}>
                    <Text
                      style={{
                        fontSize: z.small,
                        fontWeight: '700',
                        color: C.fg,
                      }}>
                      Ignore
                    </Text>
                  </TouchableOpacity>
                </View>
                {linkLine(stem)}
                {candBlock(stem)}
              </View>
            );
          })}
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
                borderBottomWidth: 1,
                borderColor: C.faint,
                paddingVertical: 6,
              }}>
              <View style={{flexDirection: 'row', alignItems: 'center'}}>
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
                <LinkToggle
                  on={links[r.stem] !== undefined}
                  onPress={() =>
                    toggleLink(
                      r.stem,
                      r.start ?? startFromMtime(r.sources, r.seconds),
                    )
                  }
                />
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
              {linkLine(r.stem)}
              {candBlock(r.stem)}
              {spkBlock(r.stem)}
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

      {label(`TRANSCRIBED · ${found.done.length}`)}
      {found.done.length > 0 &&
        found.done.map(r => (
          <View
            key={r.id}
            style={{
              borderBottomWidth: 1,
              borderColor: C.faint,
              paddingVertical: 6,
            }}>
            <View style={{flexDirection: 'row', alignItems: 'center'}}>
              <View style={{flex: 1}}>
                <Text
                  style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
                  {r.stem.replace('_', ' ').replace(/(\d\d)(\d\d)$/, '$1:$2')}
                </Text>
                <Text
                  style={{fontSize: z.small, color: C.dim}}
                  numberOfLines={1}>
                  {r.seconds !== null ? clock(r.seconds) : ''}
                </Text>
              </View>
              <LinkToggle
                on={links[r.stem] !== undefined}
                onPress={() =>
                  toggleLink(
                    r.stem,
                    r.start ?? startFromMtime(r.sources, r.seconds),
                  )
                }
              />
              {links[r.stem] !== undefined && (
                <Btn
                  label={asking[r.stem] ? 'Asking Mistral…' : 'Topics again'}
                  onPress={() => rerunTopics(r.stem)}
                />
              )}
            </View>
            {linkLine(r.stem)}
            {candBlock(r.stem)}
            {spkBlock(r.stem)}
          </View>
        ))}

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

// 1.5: a compact link toggle for the row (a full Check with its label would
// squeeze the title in the 540 dp window): a 🔗, dim when no note is linked.
function LinkToggle(props: {
  on: boolean;
  onPress: () => void;
}): React.JSX.Element {
  const z = useSizes();
  return (
    <TouchableOpacity
      onPress={props.onPress}
      accessibilityLabel="Link to a handwritten note"
      style={{
        width: 44,
        height: z.touch,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      <Text style={{fontSize: z.font + 2, color: props.on ? C.fg : C.dim}}>
        {'🔗'}
      </Text>
    </TouchableOpacity>
  );
}

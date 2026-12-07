// SuperIndex 1.13: Settings → Manage transcripts → Notes. What Mistral read
// of each note. 1.13.2: a line tapped opens the note's sheet: Read (its .md
// in the reader, corrections too), Transcribe again, Delete (read again in
// full by the next Do all), Delete and exclude; Include again for a private
// note; for a note no longer on the tablet, delete what is left of it.
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Dimensions, Text, TouchableOpacity, View} from 'react-native';
import {C, useSizes} from '../theme';
import {Btn, Check, Section} from '../kit';
import type {Settings} from '../../native/settings';
import {
  cancelRedo,
  deleteAndExclude,
  deleteGoneReadings,
  deleteNoteTranscript,
  includeAgain,
  listNoteTranscripts,
  redoEstimate,
  requestRedo,
  type NoteRow,
  type RedoAnswer,
} from '../../native/manageNotes';
import {loadReaderDoc, type ReaderDoc} from '../../native/reader';
import {editNoteSection} from '../../native/edits';
import {MdReader} from '../reader/MdReader';
import {ymd} from '../../core/export/naming';

const STATE: Record<NoteRow['state'], string> = {
  tablet: '',
  gone: ' · no longer on the tablet',
  unknown: ' · not found',
  private: ' · private',
};
const NO: Record<Exclude<RedoAnswer, 'ok'>, string> = {
  running: 'an export is running: try again when it is over',
  private: 'this note is private',
  gone: 'this note is no longer on the tablet',
  'no mistral': 'Mistral is off (Notes → Transcript)',
  'nothing read': 'Mistral has read nothing of it',
  already: 'it is already waiting to be read again',
};

type Act = 'again' | 'delete' | 'exclude' | 'gone';
const LABEL: Record<Act, string> = {
  again: 'Transcribe again',
  delete: 'Delete',
  exclude: 'Delete and exclude',
  gone: 'Delete its readings',
};

export function ManageNotes(props: {s: Settings}): React.JSX.Element {
  const z = useSizes();
  const {s} = props;
  const [rows, setRows] = useState<NoteRow[] | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState<string | null>(null); // a note's path
  const [ask, setAsk] = useState<Act | null>(null);
  const [withCorr, setWithCorr] = useState(false);
  const [reading, setReading] = useState<{
    path: string;
    doc: ReaderDoc;
  } | null>(null);
  const busy = useRef(false);
  const live = useRef(true);
  useEffect(
    () => () => {
      live.current = false;
    },
    [],
  );
  const look = useCallback((): void => {
    setErr('');
    listNoteTranscripts(s)
      .then(r => live.current && setRows(r))
      .catch(
        e => live.current && setErr(`Could not look: ${(e as Error).message}`),
      );
  }, [s]);
  useEffect(look, []); // eslint-disable-line react-hooks/exhaustive-deps

  const run = (what: () => Promise<string>): void => {
    if (busy.current) {
      return;
    }
    busy.current = true;
    setAsk(null);
    what()
      .then(t => live.current && setMsg(t))
      .catch(
        e => live.current && setMsg(`Could not do it: ${(e as Error).message}`),
      )
      .finally(() => {
        busy.current = false;
        look();
      });
  };
  const read = (path: string): void => {
    loadReaderDoc(s, path)
      .then(doc => live.current && setReading({path, doc}))
      .catch(e => setMsg(`Could not open it: ${(e as Error).message}`));
  };

  if (reading !== null) {
    const r = reading;
    return (
      <Section title="Notes">
        <View
          style={{height: Math.round(Dimensions.get('window').height * 0.75)}}>
          <MdReader
            md={r.doc.md}
            note={`${r.doc.title}${
              r.doc.source === 'tablet' ? " · the tablet's reading" : ''
            }`}
            page={null}
            q={null}
            backLabel="Notes"
            onBack={() => {
              setReading(null);
              look();
            }}
            onEdit={
              r.doc.source === 'mistral'
                ? (title, _nth, body) => editNoteSection(s, r.path, title, body)
                : undefined
            }
          />
        </View>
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
  const rowStyle = {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    gap: 6,
  };

  const confirm = (r: NoteRow, a: Act): React.JSX.Element => {
    // Delete: every page is read again (blank ones too)
    const est = redoEstimate(
      s,
      r,
      withCorr,
      a === 'delete' ? r.pagesRead : undefined,
    );
    const cost = `about ${est.pages} page(s)${
      est.eur !== null ? `, ≈ ${est.eur.toFixed(2)} €` : ''
    } with ${est.model}`;
    const text =
      a === 'again'
        ? `Send its pages to Mistral again with the next Do all: ${cost}. Their new reading replaces the one now.`
        : a === 'delete'
        ? `Delete its transcript everywhere (the export, the PC copy, the search) and what Mistral read, corrections by hand included? The next Do all reads the whole note again: ${cost}.`
        : a === 'exclude'
        ? 'Make this note private (unticked in "Which notes": never read, sent or exported again) and delete its transcript everywhere (the export, the PC copy, the search, what Mistral and the tablet read)? Only its name stays in Search. Ticked again later, it is read again in full (paid).'
        : 'Delete what is left of what Mistral read of this note? If you moved or renamed it, run Do all first: its new place takes these readings (not paid again).';
    return (
      <View style={{gap: 4, marginTop: 4}}>
        {small(text, true)}
        {a === 'again' && r.corrected > 0 && (
          <Check
            label={`Also the ${r.corrected} page(s) corrected by hand`}
            hint="their correction is lost"
            on={withCorr}
            onPress={() => setWithCorr(v => !v)}
          />
        )}
        <View style={rowStyle}>
          <Btn label={LABEL[a]} onPress={() => doIt(r, a)} />
          <Btn label="Cancel" onPress={() => setAsk(null)} />
        </View>
      </View>
    );
  };
  const doIt = (r: NoteRow, a: Act): void =>
    run(async () => {
      if (a === 'again') {
        const x = await requestRedo(s, r.path, withCorr);
        return x === 'ok'
          ? `${r.name}: read again by the next Do all.`
          : `${r.name}: not done, ${NO[x]}.`;
      }
      if (a === 'delete') {
        const x = await deleteNoteTranscript(s, r.path);
        return x === 'ok'
          ? `${r.name}: transcript deleted, read again by the next Do all.`
          : `${r.name}: not done, ${NO[x]}.`;
      }
      if (a === 'exclude') {
        const x = await deleteAndExclude(s, r.path);
        return x === 'ok'
          ? `${r.name}: private, its transcript deleted.`
          : `${r.name}: not done, ${NO[x]}.`;
      }
      const x = await deleteGoneReadings(r.path);
      return x === 'ok'
        ? `${r.name}: its readings deleted.`
        : x === 'running'
        ? `${r.name}: not done, ${NO.running}.`
        : `${r.name}: it is on the tablet again, kept.`;
    });

  const sheet = (r: NoteRow): React.JSX.Element => {
    if (ask !== null) {
      return confirm(r, ask);
    }
    const acts: Act[] =
      r.state === 'tablet'
        ? r.redoLeft === null
          ? ['again', 'delete', 'exclude']
          : ['exclude']
        : r.state === 'gone'
        ? ['gone']
        : [];
    return (
      <View style={[rowStyle, {marginTop: 4}]}>
        {r.state !== 'private' && (
          <Btn label="Read" onPress={() => read(r.path)} />
        )}
        {r.redoLeft !== null && r.pagesRead > 0 && (
          <Btn
            label="Cancel reading again"
            onPress={() =>
              run(async () =>
                (await cancelRedo(r.path)) === 'ok'
                  ? `${r.name}: reading again cancelled.`
                  : `${r.name}: not done, ${NO.running}.`,
              )
            }
          />
        )}
        {r.state === 'private' && (
          <Btn
            label="Include again"
            onPress={() =>
              run(async () =>
                (await includeAgain(r.path)) === 'ok'
                  ? `${r.name}: ticked again, exported by the next Do all.`
                  : `${r.name}: its folder is private, change it in Notes → Which notes.`,
              )
            }
          />
        )}
        {acts.map(a => (
          <Btn
            key={a}
            label={`${LABEL[a]}…`}
            onPress={() => {
              setWithCorr(false);
              setAsk(a);
            }}
          />
        ))}
      </View>
    );
  };

  const noteRow = (r: NoteRow, i: number, all: NoteRow[]) => {
    const head = i === 0 || all[i - 1].folder !== r.folder;
    const shown = open === r.path;
    return (
      <View key={r.path}>
        {head && (
          <Text
            style={{
              fontSize: z.small - 1,
              fontWeight: '700',
              letterSpacing: 1.2,
              color: C.dim,
              marginTop: z.gap,
            }}>
            {r.folder.toUpperCase()}
          </Text>
        )}
        <View
          style={{
            borderBottomWidth: 1,
            borderColor: C.faint,
            paddingVertical: 6,
            gap: 2,
          }}>
          <TouchableOpacity
            onPress={() => {
              setAsk(null);
              setOpen(shown ? null : r.path);
            }}>
            <Text style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
              {r.name}
              <Text style={{fontWeight: '400', color: C.dim}}>
                {STATE[r.state]}
                {shown ? '  ▾' : '  ›'}
              </Text>
            </Text>
            {small(
              `${r.pagesRead} page${r.pagesRead === 1 ? '' : 's'} read${
                r.corrected > 0 ? ` · ${r.corrected} corrected by hand` : ''
              }${r.lastAt > 0 ? ` · last ${ymd(new Date(r.lastAt))}` : ''}${
                r.eur !== null ? ` · ≈ ${r.eur.toFixed(2)} €` : ''
              }`,
            )}
            {r.redoLeft !== null &&
              small(
                `To read again with the next Do all${
                  r.redoLeft === 'all' ? '' : `: ${r.redoLeft} page(s) left`
                }`,
                true,
              )}
          </TouchableOpacity>
          {shown && sheet(r)}
        </View>
      </View>
    );
  };

  const total =
    rows?.reduce<number | null>(
      (n, r) => (n === null || r.eur === null ? null : n + r.eur),
      0,
    ) ?? null;
  return (
    <Section title="Notes">
      <Text style={{fontSize: z.small, color: C.dim}}>
        What Mistral read of each note. A page is never paid twice, unless you
        ask here to read it again. Tap a note for its sheet.
      </Text>
      <View style={[rowStyle, {marginTop: z.gap}]}>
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
      ) : rows === null ? (
        <Text style={{fontSize: z.font, color: C.dim, marginTop: z.gap}}>
          Looking…
        </Text>
      ) : (
        <>
          <Text style={{fontSize: z.font, color: C.fg, marginTop: z.gap}}>
            {rows.length} note{rows.length === 1 ? '' : 's'} ·{' '}
            {rows.reduce((n, r) => n + r.pagesRead, 0)} pages read
            {total !== null ? ` · ≈ ${total.toFixed(2)} € in all` : ''}
          </Text>
          {rows.map(noteRow)}
        </>
      )}
    </Section>
  );
}

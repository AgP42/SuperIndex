// The Search mode of the floating window (v0.6, spec SPEC-v0.6-search,
// design artifact "SuperIndex floating window"): the thin bar kept on
// screen, and the full window — field, results (names, then transcribed
// text), Deep search. A file name opens the file and folds back to the bar;
// a text result opens the reader at its page (SuperIndex 1.0).
import {deleteTranscript} from '../../native/audio';
import {stemOf} from '../../native/audioMd';
import {
  audioSpeakers,
  editAudioSection,
  editNoteSection,
  renameAudioSpeakers,
} from '../../native/edits';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {FlatList, Text, TextInput, TouchableOpacity, View} from 'react-native';
import {C, useSizes} from '../theme';
import {isActive, parseQuery} from '../../core/search/query';
import {
  MAX_RESULTS,
  searchNames,
  searchText,
  type NameEntry,
  type Segment,
  type TextDoc,
  type TextGroup,
} from '../../core/search/search';
import {
  deepSearch,
  loadNames,
  loadTexts,
  openAt,
  placePages,
  relPath,
  type DeepProgress,
  type DeepResult,
} from '../../native/searchSource';
import {
  readSettings,
  updateSettings,
  workKey,
  type Settings,
} from '../../native/settings';
import {loadReaderDoc, type ReaderDoc} from '../../native/reader';
import {MdReader} from '../reader/MdReader';
import {FileBrowser} from './FileBrowser';
import {clock} from '../../core/audio/voxtral';
import {isExcluded} from '../../core/export/exclude';
import {log} from '../../core/util/log';
import {isPdfName, stripDocExt} from '../../core/util/docPath';
import {fileDocKind} from '../../core/docs/docs';

export const GRAMMAR =
  'word · "phrase" · =whole · a|b · !not · n:note · f:folder · d:2026-11-21 (or 21/11, 2026-11, today, week…)';

// Where the file browser starts (its volumes are offered as chips).
const BROWSE_START = '/storage/emulated/0';

const baseName = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
const dirRel = (p: string): string => {
  const r = relPath(p);
  return r.slice(0, Math.max(0, r.lastIndexOf('/'))).replace(/\//g, ' / ');
};

const remember = (q: string): void => {
  const t = q.trim();
  if (t.length < 2) {
    return;
  }
  // the history as saved now (the view's settings may be older)
  readSettings()
    .then(cur =>
      updateSettings({
        searchHistory: [t, ...cur.searchHistory.filter(h => h !== t)].slice(
          0,
          5,
        ),
      }),
    )
    .catch(() => undefined);
};

// ---- The thin bar -----------------------------------------------------------

export function SearchBar(props: {
  query: string;
  count: number | null;
  dragHandlers: object;
  onOpen: () => void;
  onBrowse: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const z = useSizes();
  return (
    <View style={{flexDirection: 'row', alignItems: 'center', height: 48}}>
      <View
        {...props.dragHandlers}
        style={{
          width: 40,
          height: 48,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <Text style={{fontSize: z.big, color: C.fg}}>⠿</Text>
      </View>
      <TouchableOpacity
        onPress={props.onOpen}
        style={{
          flex: 1,
          height: 36,
          flexDirection: 'row',
          alignItems: 'center',
          borderWidth: 1,
          borderColor: C.line,
          borderRadius: z.radius,
          paddingHorizontal: 10,
        }}>
        <Text
          style={{flex: 1, fontSize: z.font, color: props.query ? C.fg : C.dim}}
          numberOfLines={1}>
          {props.query || 'Search'}
        </Text>
        {props.count !== null && props.query !== '' && (
          <Text style={{fontSize: z.small, color: C.dim}}>{props.count}</Text>
        )}
      </TouchableOpacity>
      <TouchableOpacity
        onPress={props.onBrowse}
        accessibilityLabel="Browse files"
        style={{
          width: 44,
          height: 48,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <Text style={{fontSize: z.font + 2, color: C.fg}}>{'📁'}</Text>
      </TouchableOpacity>
      <TouchableOpacity
        onPress={props.onClose}
        accessibilityLabel="Close"
        style={{
          width: 44,
          height: 48,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <Text style={{fontSize: z.font + 2, fontWeight: '700', color: C.fg}}>
          ✕
        </Text>
      </TouchableOpacity>
    </View>
  );
}

// ---- The full window ----------------------------------------------------------

type Row =
  | {t: 'label'; s: string}
  | {t: 'name'; n: NameEntry; isNew: boolean}
  | {
      t: 'note';
      path: string;
      count: number;
      deep: boolean;
      priv?: boolean;
      audio?: boolean;
      doc?: 'pdf' | 'epub';
    }
  | {
      t: 'hit';
      path: string;
      key: string;
      p: number | null;
      snippet: Segment[];
      deep: boolean;
      audio?: boolean;
      doc?: 'pdf' | 'epub';
    }
  | {t: 'info'; s: string};

// The number of results the bar shows: names + text pages.
export type SearchCount = (n: number | null) => void;

// 1.3.6: drawn again only when its own props change (not on every export
// tick of the window around it)
export const SearchView = React.memo(
  SearchViewInner,
  (a, b) =>
    a.query === b.query &&
    a.setQuery === b.setQuery &&
    a.onCount === b.onCount &&
    a.onJump === b.onJump &&
    a.onFocusField === b.onFocusField &&
    a.autoFocus === b.autoFocus &&
    a.browseTick === b.browseTick &&
    // the settings and the history, not the window's place
    workKey(a.s) === workKey(b.s) &&
    a.s.searchHistory.join('\n') === b.s.searchHistory.join('\n'),
);

function SearchViewInner(props: {
  s: Settings;
  query: string;
  setQuery: (q: string) => void;
  onCount: SearchCount;
  onJump: () => void; // a row was opened: fold to the bar
  onFocusField: (on: boolean) => void; // the keyboard needs a focusable window
  autoFocus: boolean;
  browseTick: number; // > 0: the bar's 📁 was tapped, open the file browser
}): React.JSX.Element {
  const z = useSizes();
  const {s, query, setQuery} = props;
  const [texts, setTexts] = useState<TextDoc[] | null>(null);
  const [names, setNames] = useState<NameEntry[] | null>(null);
  const [placed, setPlaced] = useState<
    Map<string, {p: number | null; changed: boolean}>
  >(new Map());
  const [deep, setDeep] = useState<{q: string; r: DeepResult} | null>(null);
  const [progress, setProgress] = useState<DeepProgress | null>(null);
  const stopDeep = useRef(false);
  const input = useRef<TextInput>(null);
  // The reader, open on one text result.
  const [reading, setReading] = useState<{
    path: string;
    key: string;
    p: number | null; // the page now (opening the note)
    mdP: number | null; // the page as its .md numbers it (the reader)
    doc: ReaderDoc;
    audio: boolean;
    kind?: 'pdf' | 'epub' | 'file' | 'browsed'; // browsed: from 📁 (1.5.4)
  } | null>(null);
  // The file browser (📁): the folder shown now, null = closed. Kept while
  // reading, so the reader's "Files" goes back to it.
  const [browsing, setBrowsing] = useState<string | null>(null);

  useEffect(() => {
    if (props.browseTick > 0) {
      setBrowsing(b => b ?? BROWSE_START);
    }
  }, [props.browseTick]);

  useEffect(() => {
    let live = true;
    loadTexts().then(t => live && setTexts(t));
    loadNames().then(n => live && setNames(n));
    return () => {
      live = false;
      stopDeep.current = true;
    };
  }, []);

  // 1.3.6: the search runs once the typing pauses (every key searched all
  // the pages and redrew the list on the e-ink screen)
  const [typed, setTyped] = useState(query);
  const typing = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdTyping = (): void => {
    if (typing.current !== null) {
      clearTimeout(typing.current);
      typing.current = null;
    }
  };
  useEffect(() => {
    if (query === '' || typed === '') {
      setTyped(query); // cleared, or a first letter after a clear: at once
      return;
    }
    typing.current = setTimeout(() => {
      typing.current = null;
      setTyped(query);
    }, 350);
    return holdTyping;
  }, [query]); // eslint-disable-line react-hooks/exhaustive-deps
  const q = useMemo(() => parseQuery(typed), [typed]);
  const active = isActive(q);
  const nameHits = useMemo(
    () => (active && names ? searchNames(q, names, relPath) : []),
    [q, active, names],
  );
  // An excluded note is out of the text search too (its name stays).
  // 1.3.6: keyed on the list's content (any settings write, e.g. moving the
  // window, made a new array and ran the whole search again)
  const exclKey = s.excluded.join('\n');
  const shown = useMemo(
    () =>
      texts === null
        ? null
        : texts.filter(
            d => d.audio === true || !isExcluded(d.path, s.excluded),
          ),
    [texts, exclKey], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const text = useMemo(
    () =>
      active && shown
        ? searchText(q, shown)
        : {groups: [] as TextGroup[], total: 0, truncated: false},
    [q, active, shown],
  );
  const deepNow = deep !== null && deep.q === query ? deep.r : null;

  const count = active ? nameHits.length + text.total : null;
  useEffect(() => props.onCount(count), [count]); // eslint-disable-line react-hooks/exhaustive-deps

  // Where each hit's page is now (~3 small reads per note), after showing.
  // 1.3.6: one update when all are placed (the list was redrawn per note)
  useEffect(() => {
    let live = true;
    (async () => {
      const all = new Map<string, {p: number | null; changed: boolean}>();
      for (const g of text.groups) {
        if (g.audio || g.doc) {
          continue; // a recording or a document has no pages to place
        }
        const m = await placePages(g.path, g.hits);
        if (!live) {
          return;
        }
        m.forEach((v, k) => all.set(k, v));
      }
      if (all.size > 0) {
        setPlaced(prev => {
          const next = new Map(prev);
          all.forEach((v, k) => next.set(k, v));
          return next;
        });
      }
    })();
    return () => {
      live = false;
    };
  }, [text]);

  const rows = useMemo((): Row[] => {
    const out: Row[] = [];
    if (!active) {
      return out;
    }
    const names2 = [...nameHits];
    const added = deepNow?.added ?? new Set<string>();
    const shownNames = names2.slice(0, MAX_RESULTS);
    if (shownNames.length > 0) {
      out.push({t: 'label', s: 'FOLDERS AND FILES'});
      shownNames
        .sort(
          (a, b) =>
            Number(b.dir) - Number(a.dir) || a.path.localeCompare(b.path),
        )
        .forEach(n => out.push({t: 'name', n, isNew: added.has(n.path)}));
      if (names2.length > MAX_RESULTS) {
        out.push({
          t: 'info',
          s: `${names2.length - MAX_RESULTS} more names — refine the search`,
        });
      }
    }
    const groupRows = (groups: TextGroup[], isDeep: boolean): void => {
      for (const g of groups) {
        out.push({
          t: 'note',
          path: g.path,
          count: g.hits.length,
          deep: isDeep,
          priv: g.private === true,
          audio: g.audio === true,
          doc: g.doc,
        });
        for (const h of g.hits) {
          out.push({
            t: 'hit',
            path: g.path,
            key: h.key,
            p: h.p,
            snippet: h.snippet,
            deep: isDeep || h.local === true,
            audio: g.audio === true,
            doc: g.doc,
          });
        }
      }
    };
    if (text.groups.length > 0) {
      out.push({t: 'label', s: 'TRANSCRIBED TEXT'});
      groupRows(text.groups, false);
      if (text.truncated) {
        out.push({
          t: 'info',
          s: `More than ${MAX_RESULTS} pages (${text.total}) — refine the search`,
        });
      }
    }
    if (deepNow !== null && deepNow.groups.length > 0) {
      out.push({t: 'label', s: 'SUPERNOTE TEXT · NOT TRANSCRIBED'});
      groupRows(deepNow.groups, true);
      if (deepNow.total > MAX_RESULTS) {
        out.push({
          t: 'info',
          s: `More than ${MAX_RESULTS} pages — refine the search`,
        });
      }
    }
    if (out.length === 0 && texts !== null && names !== null) {
      out.push({
        t: 'info',
        s:
          deepNow !== null
            ? 'Nothing found, even in the Supernote text.'
            : 'Nothing in the names or the transcribed pages. Deep search also reads the Supernote text of every note.',
      });
    }
    return out;
  }, [active, nameHits, text, deepNow, texts, names]);

  const open = async (
    path: string,
    key: string | null,
    p: number | null,
  ): Promise<void> => {
    remember(query);
    props.onFocusField(false);
    input.current?.blur();
    holdTyping();
    setTyped(query); // the bar's count for what is typed
    props.onJump();
    await openAt(path, key, p);
  };

  // A text result: the reader, at the page found.
  const read = async (
    path: string,
    key: string,
    p: number | null,
    audio = false,
    kind?: 'pdf' | 'epub' | 'file',
    mdP: number | null = p,
  ): Promise<void> => {
    remember(query);
    props.onFocusField(false);
    input.current?.blur();
    // the reader keeps the search of the row tapped (redrawn once, not when
    // a pending search lands); the list catches up on the way back
    holdTyping();
    const doc = await loadReaderDoc(s, path);
    setReading({path, key, p, mdP, doc, audio, kind});
  };

  // A file picked in the browser: the reader from its first page, no words
  // marked. The window stays full; the browser stays open underneath, the
  // reader's "Files" goes back to it.
  const openFile = async (path: string): Promise<void> => {
    props.onFocusField(false);
    input.current?.blur();
    holdTyping();
    const doc = await loadReaderDoc(s, path);
    setReading({
      path,
      key: '',
      p: null,
      mdP: null,
      doc,
      audio: false,
      kind: 'browsed',
    });
  };

  const runDeep = async (): Promise<void> => {
    if (progress !== null || !isActive(parseQuery(query))) {
      return;
    }
    const qq = query;
    stopDeep.current = false;
    setProgress({done: 0, total: 0, current: ''});
    try {
      const r = await deepSearch(
        parseQuery(query), // the text as typed (q may lag)
        setProgress,
        () => stopDeep.current,
      );
      setDeep({q: qq, r});
      setNames(await loadNames());
    } catch (e) {
      log('[SuperIndex.search]', `deep search failed: ${String(e)}`);
    }
    setProgress(null);
  };

  const hl = (segs: Segment[], color: string): React.JSX.Element => (
    <Text style={{fontSize: z.font, lineHeight: z.font * 1.4, color}}>
      {segs.map((sg, i) =>
        sg.hit ? (
          <Text
            key={i}
            style={{
              fontWeight: '700',
              textDecorationLine: 'underline',
              color: C.fg,
            }}>
            {sg.s}
          </Text>
        ) : (
          sg.s
        ),
      )}
    </Text>
  );

  const renderRow = ({item}: {item: Row}): React.JSX.Element => {
    switch (item.t) {
      case 'label':
        return (
          <Text
            style={{
              fontSize: z.small - 1,
              fontWeight: '700',
              letterSpacing: 1.2,
              color: C.dim,
              paddingHorizontal: z.pad,
              paddingTop: z.gap + 6,
              paddingBottom: 4,
            }}>
            {item.s}
          </Text>
        );
      case 'name': {
        const {n} = item;
        return (
          <TouchableOpacity
            onPress={() =>
              n.dir
                ? setQuery(`f:"${relPath(n.path)}"`)
                : fileDocKind(n.path) !== null
                ? read(n.path, '', null, false, 'file') // 1.2: the tablet cannot open them
                : open(n.path, null, null)
            }
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              minHeight: z.touch + 8,
              paddingHorizontal: z.pad,
              paddingVertical: 4,
              borderBottomWidth: 1,
              borderColor: C.faint,
            }}>
            <Text style={{width: 30, fontSize: z.big, color: C.fg}}>
              {n.dir ? '▸' : '▫'}
            </Text>
            <View style={{flex: 1}}>
              <Text
                style={{fontSize: z.font + 1, color: C.fg}}
                numberOfLines={1}>
                {n.dir ? baseName(n.path) : stripDocExt(baseName(n.path))}
              </Text>
              <Text style={{fontSize: z.small, color: C.dim}} numberOfLines={1}>
                {dirRel(n.path)}
                {n.dir
                  ? ' · folder'
                  : isPdfName(n.path)
                  ? ' · document'
                  : fileDocKind(n.path) !== null
                  ? ' · text, opens in the reader'
                  : ''}
                {isExcluded(n.path, s.excluded) ? ' · excluded' : ''}
              </Text>
            </View>
            {item.isNew && <Tag s="NEW" />}
          </TouchableOpacity>
        );
      }
      case 'note':
        return (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'baseline',
              paddingHorizontal: z.pad,
              paddingTop: z.gap,
              paddingBottom: 2,
              borderTopWidth: 1,
              borderColor: C.line,
            }}>
            <Text
              style={{fontSize: z.font + 2, fontWeight: '700', color: C.fg}}
              numberOfLines={1}>
              {item.audio
                ? `🎙 ${baseName(item.path).replace(/_Voxtral\.md$/i, '')}`
                : item.doc
                ? `📄 ${stripDocExt(baseName(item.path))}`
                : stripDocExt(baseName(item.path))}
            </Text>
            <Text
              style={{flex: 1, fontSize: z.small, color: C.dim, marginLeft: 10}}
              numberOfLines={1}>
              {item.audio
                ? `recording · ${item.count} passage${
                    item.count === 1 ? '' : 's'
                  }`
                : item.doc
                ? `${dirRel(item.path)} · ${item.count} ${
                    item.doc === 'epub' ? 'chapter' : 'page'
                  }${item.count === 1 ? '' : 's'}`
                : `${item.priv ? '🔒 private · ' : ''}${dirRel(item.path)} · ${
                    item.count
                  } page${item.count === 1 ? '' : 's'}`}
            </Text>
          </View>
        );
      case 'hit': {
        const pl = item.deep ? undefined : placed.get(item.key);
        const p = pl ? pl.p : item.p;
        return (
          <TouchableOpacity
            onPress={() =>
              read(
                item.path,
                item.key,
                p,
                item.audio === true,
                item.doc,
                item.p, // 1.3.5: the .md's own page numbering
              )
            }
            style={{
              flexDirection: 'row',
              paddingHorizontal: z.pad,
              paddingTop: 6,
              paddingBottom: 8,
              borderBottomWidth: 1,
              borderColor: C.faint,
            }}>
            <Text
              style={{
                width: 54,
                fontSize: z.font,
                fontWeight: '700',
                color: C.fg,
              }}>
              {item.audio
                ? clock(item.p ?? 0)
                : item.doc === 'epub'
                ? `ch. ${(item.p ?? 0) + 1}`
                : p !== null
                ? `p. ${p + 1}`
                : 'p. ?'}
            </Text>
            <View style={{flex: 1}}>
              {hl(item.snippet, item.deep ? C.dim : C.fg)}
              {pl?.changed === true && <Tag s="CHANGED SINCE" />}
            </View>
          </TouchableOpacity>
        );
      }
      case 'info':
        return (
          <Text style={{fontSize: z.small, color: C.dim, padding: z.pad}}>
            {item.s}
          </Text>
        );
    }
  };

  const loading = texts === null || names === null;
  const summary = !active
    ? ''
    : loading
    ? 'Loading…'
    : `${nameHits.length} name${nameHits.length === 1 ? '' : 's'} · ${
        text.total
      } page${text.total === 1 ? '' : 's'} in ${text.groups.length} note${
        text.groups.length === 1 ? '' : 's'
      }${deepNow !== null ? ` · ${deepNow.total} in the Supernote text` : ''}`;

  if (reading !== null) {
    const r = reading;
    return (
      <MdReader
        md={r.doc.md}
        note={`${relPath(r.path)}${
          r.doc.source === 'tablet' ? " · the tablet's reading" : ''
        }`}
        page={
          !r.audio && r.kind !== 'epub' && r.mdP !== null ? r.mdP + 1 : null
        }
        anchor={r.kind === 'epub' ? `Chapter ${(r.mdP ?? 0) + 1}` : undefined}
        atTime={r.audio ? r.mdP ?? 0 : undefined}
        q={active && r.kind !== 'browsed' ? q : null}
        backLabel={r.kind === 'browsed' ? 'Files' : 'Results'}
        onBack={() => {
          setReading(null);
          setTyped(query);
        }}
        onDelete={
          r.audio
            ? (how, withAac) =>
                deleteTranscript(s, stemOf(r.path), how, withAac)
            : undefined
        }
        // 1.7: a recording's transcript, or a note's Mistral transcript,
        // corrected here
        onEdit={
          r.audio
            ? (title, nth, body) =>
                editAudioSection(s, r.path, title, nth, body)
            : r.kind === undefined && r.doc.source === 'mistral'
            ? (title, _nth, body) => editNoteSection(s, r.path, title, body)
            : undefined
        }
        speakers={r.audio ? () => audioSpeakers(stemOf(r.path)) : undefined}
        onSpeakers={
          r.audio ? names => renameAudioSpeakers(s, r.path, names) : undefined
        }
        onOpenNote={
          r.audio || r.kind !== undefined
            ? undefined
            : () => {
                setReading(null);
                open(r.path, r.key, r.p);
              }
        }
      />
    );
  }

  return (
    <View style={{flex: 1}}>
      <View
        style={{paddingHorizontal: z.pad, paddingTop: z.pad, paddingBottom: 6}}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            borderWidth: 2,
            borderColor: C.line,
            borderRadius: z.radius,
            paddingLeft: 10,
          }}
          onTouchStart={() => props.onFocusField(true)}>
          <TextInput
            ref={input}
            value={query}
            onChangeText={setQuery}
            autoFocus={props.autoFocus}
            onFocus={() => props.onFocusField(true)}
            onSubmitEditing={() => {
              remember(query);
              props.onFocusField(false);
            }}
            placeholder="Note, folder or word…"
            placeholderTextColor={C.dim}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            style={{
              flex: 1,
              fontSize: z.big,
              color: C.fg,
              minHeight: z.touch,
              paddingVertical: 4,
            }}
          />
          <TouchableOpacity
            onPress={() => setBrowsing(b => b ?? BROWSE_START)}
            accessibilityLabel="Browse files"
            style={{
              width: z.touch,
              height: z.touch,
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <Text style={{fontSize: z.font + 2, color: C.fg}}>{'📁'}</Text>
          </TouchableOpacity>
          {query !== '' && (
            <TouchableOpacity
              onPress={() => setQuery('')}
              accessibilityLabel="Clear"
              style={{
                width: z.touch,
                height: z.touch,
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <Text style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
                ✕
              </Text>
            </TouchableOpacity>
          )}
        </View>
        <Text
          style={{fontSize: z.small, color: C.dim, marginTop: 6}}
          numberOfLines={1}>
          {active ? summary : GRAMMAR}
        </Text>
      </View>

      {progress !== null && (
        <View
          style={{
            marginHorizontal: z.pad,
            marginBottom: 8,
            borderWidth: 2,
            borderColor: C.line,
            borderRadius: z.radius,
            padding: 10,
          }}>
          <View style={{flexDirection: 'row', alignItems: 'center'}}>
            <View style={{flex: 1}}>
              <Text style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
                {progress.total > 0
                  ? `Deep search · ${progress.done} / ${progress.total} notes`
                  : 'Deep search'}
              </Text>
              <Text style={{fontSize: z.small, color: C.dim}} numberOfLines={1}>
                {progress.current}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => {
                stopDeep.current = true;
              }}
              style={{
                minHeight: z.touch,
                paddingHorizontal: z.pad,
                borderWidth: 2,
                borderColor: C.line,
                borderRadius: z.radius,
                justifyContent: 'center',
              }}>
              <Text style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
                Stop
              </Text>
            </TouchableOpacity>
          </View>
          <View
            style={{
              height: 10,
              borderWidth: 1.5,
              borderColor: C.line,
              borderRadius: z.radius,
              marginTop: 8,
            }}>
            <View
              style={{
                height: '100%',
                width: `${
                  progress.total > 0
                    ? Math.round((progress.done / progress.total) * 100)
                    : 0
                }%`,
                backgroundColor: C.fg,
              }}
            />
          </View>
        </View>
      )}

      {browsing !== null ? (
        <FileBrowser
          cur={browsing}
          onNavigate={setBrowsing}
          onPick={f => {
            openFile(f).catch(() => undefined); // unreadable: stays in the browser
          }}
          onClose={() => setBrowsing(null)}
        />
      ) : active ? (
        <FlatList
          style={{flex: 1, borderTopWidth: 1, borderColor: C.line}}
          data={rows}
          renderItem={renderRow}
          keyExtractor={(r, i) => `${r.t}${i}`}
          keyboardShouldPersistTaps="handled"
          persistentScrollbar
          showsVerticalScrollIndicator
          initialNumToRender={20}
          windowSize={7}
        />
      ) : (
        <View style={{flex: 1, borderTopWidth: 1, borderColor: C.line}}>
          {/* 1.11: the pages created then (add words to narrow) */}
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              gap: 8,
              paddingHorizontal: z.pad,
              paddingTop: z.gap,
            }}>
            {(
              [
                ['Today', 'd:today'],
                ['Yesterday', 'd:yesterday'],
                ['7 days', 'd:week'],
                ['30 days', 'd:month'],
              ] as const
            ).map(([label, v]) => (
              <TouchableOpacity
                key={v}
                onPress={() => setQuery(`${v} `)}
                accessibilityLabel={`Pages created: ${label}`}
                style={{
                  minHeight: z.touch,
                  paddingHorizontal: z.pad,
                  borderWidth: 2,
                  borderColor: C.line,
                  borderRadius: z.radius,
                  justifyContent: 'center',
                }}>
                <Text style={{fontSize: z.font, color: C.fg}}>📅 {label}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {s.searchHistory.length > 0 && (
            <Text
              style={{
                fontSize: z.small - 1,
                fontWeight: '700',
                letterSpacing: 1.2,
                color: C.dim,
                paddingHorizontal: z.pad,
                paddingTop: z.gap + 6,
                paddingBottom: 4,
              }}>
              RECENT
            </Text>
          )}
          {s.searchHistory.map(h => (
            <TouchableOpacity
              key={h}
              onPress={() => setQuery(h)}
              style={{
                minHeight: z.touch,
                justifyContent: 'center',
                paddingHorizontal: z.pad,
                borderBottomWidth: 1,
                borderColor: C.faint,
              }}>
              <Text style={{fontSize: z.font + 1, color: C.fg}}>{h}</Text>
            </TouchableOpacity>
          ))}
          {texts !== null && texts.length === 0 && (
            <Text style={{fontSize: z.small, color: C.dim, padding: z.pad}}>
              No transcribed note yet: export with a Mistral transcript first.
              Folder and file names are found anyway.
            </Text>
          )}
        </View>
      )}

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          borderTopWidth: 2,
          borderColor: C.line,
          paddingLeft: z.pad,
          paddingVertical: 8,
        }}>
        <Text style={{flex: 1, fontSize: z.small, color: C.dim}}>
          New files, and the text of{'\n'}notes never exported yet
        </Text>
        <TouchableOpacity
          disabled={!active || progress !== null}
          onPress={runDeep}
          style={{
            minHeight: z.touch,
            paddingHorizontal: z.pad + 4,
            borderWidth: 2,
            borderColor: !active || progress !== null ? C.faint : C.line,
            borderRadius: z.radius,
            justifyContent: 'center',
          }}>
          <Text
            style={{
              fontSize: z.font,
              fontWeight: '700',
              color: !active || progress !== null ? C.faint : C.fg,
            }}>
            Deep search
          </Text>
        </TouchableOpacity>
        {/* room for the window's resize corner (Panel) */}
        <View style={{width: 44, height: z.touch}} />
      </View>
    </View>
  );
}

function Tag(props: {s: string}): React.JSX.Element {
  const z = useSizes();
  return (
    <View
      style={{
        alignSelf: 'flex-start',
        borderWidth: 1,
        borderColor: C.line,
        borderRadius: z.radius,
        paddingHorizontal: 6,
        marginTop: 4,
        marginLeft: 6,
      }}>
      <Text
        style={{
          fontSize: z.tiny,
          fontWeight: '700',
          letterSpacing: 1,
          color: C.fg,
        }}>
        {props.s}
      </Text>
    </View>
  );
}

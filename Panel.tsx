/**
 * SuperIndex floating window: its own React root in the native overlay
 * window ("SuperIndexPanel"), above the note. Two tabs: Export (one
 * button, "Export new & modified", then its progress) and Search.
 */
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {needsImport, type ImportOffer} from './src/native/backup';
import {
  Dimensions,
  PanResponder,
  PixelRatio,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {PluginManager} from 'sn-plugin-lib';
import {overlayModule as ov} from './src/native/overlayModule';
import {C, ScaleContext, makeSizes, type Sizes} from './src/ui/theme';
import {Btn, Progress} from './src/ui/kit';
import {timeLine} from './src/core/export/timeLine';
import {
  readSettings,
  subscribeSettings,
  updateSettings,
  DEFAULTS,
  type Settings,
} from './src/native/settings';
import {
  clearJob,
  jobState,
  retryJob,
  stopJob,
  subscribeJob,
  type BatchRow,
  type JobState,
} from './src/native/exportJob';
import {requestView, type ViewName} from './src/native/viewRequest';
import {
  panelView,
  setPanelView,
  subscribePanelView,
  type PanelView,
} from './src/native/panelMode';
import {loadTexts} from './src/native/searchSource';
import {SearchBar, SearchView} from './src/ui/search/SearchView';
import {AudioTab} from './src/ui/audio/AudioTab';
import {ExportHub} from './src/ui/export/ExportHub';

const PANEL_W = 540; // dp
const BAR_W = 360; // dp: the search bar kept on screen
const CHROME_PX = 4; // the native frame, top + bottom
type XY = {x: number; y: number};
type WH = {w: number; h: number};
// Screen in physical pixels: estimated from Dimensions, then the native value.
const screenPx = {
  w: Math.round(Dimensions.get('screen').width * (PixelRatio.get() || 1)),
  h: Math.round(Dimensions.get('screen').height * (PixelRatio.get() || 1)),
};
const MIN_W = 400; // dp, full search window
const MIN_H = 360;
// Full search window size (dp). With `at` (px) it must also fit from that
// top-left corner, so the resize handle (bottom right) stays on screen.
const clampSize = (w: number, h: number, at: XY = {x: 0, y: 0}): WH => {
  const r = PixelRatio.get() || 1;
  const maxW = Math.max(MIN_W, (screenPx.w - at.x - CHROME_PX) / r);
  const maxH = Math.max(MIN_H, (screenPx.h - at.y - CHROME_PX) / r);
  return {
    w: Math.round(Math.min(Math.max(w, MIN_W), maxW)),
    h: Math.round(Math.min(Math.max(h, MIN_H), maxH)),
  };
};
const defaultSearchSize = (): WH =>
  clampSize(PANEL_W, (screenPx.h / (PixelRatio.get() || 1)) * 0.6);
// Top-left corner (px) that keeps a w×h px window entirely on screen.
const fitPos = (p: XY, w: number, h: number): XY => ({
  x: Math.round(Math.min(Math.max(0, p.x), Math.max(0, screenPx.w - w))),
  y: Math.round(Math.min(Math.max(0, p.y), Math.max(0, screenPx.h - h))),
});

const PX = (dp: number): number => Math.round(dp * PixelRatio.get());
const closePanel = (): void => {
  try {
    ov()?.close?.();
  } catch {}
};
const setFocusable = (f: boolean): void => {
  try {
    ov()?.setPanelFocusable?.(f);
  } catch {}
};
function TimeLine(props: {job: JobState; z: Sizes}): React.JSX.Element {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(id);
  }, []);
  return (
    <Text style={{flex: 1, fontSize: props.z.small, color: C.dim}}>
      {timeLine(props.job, Math.max(now, props.job.leftAt))} · you can keep
      writing
    </Text>
  );
}

export default function Panel(): React.JSX.Element {
  const [s, setS] = useState<Settings>(DEFAULTS);
  // 1.3.12: the Export tab waits for the real settings (it looked at
  // everything once with the defaults, then again)
  const [ready, setReady] = useState(false);
  const [offer, setOffer] = useState<ImportOffer | null>(null);
  const [audioOpen, setAudioOpen] = useState(false); // the recordings' list
  const [job, setJob] = useState<JobState>(jobState());
  // v0.6: one window, two modes (Export, Search); Search as a thin bar or full.
  const [view, setView] = useState<PanelView>(panelView());
  const [query, setQuery] = useState('');
  const [count, setCount] = useState<number | null>(null);
  const [browseTick, setBrowseTick] = useState(0); // 📁 in the bar: open the browser
  const [openedFromBar, setOpenedFromBar] = useState(false);
  const [size, setSize] = useState<{w: number; h: number}>(defaultSearchSize);
  // 1.3: the full window can fill the screen (⛶), e.g. to read a transcript
  const [max, setMax] = useState(false);
  // 1.6: the toolbar's two buttons switch the one window: "Search" asks
  // for the keyboard, "Do all" gives the pen back to the note
  useEffect(() => {
    const onView = (v: PanelView): void => {
      setView(v);
      if (v.focus === true) {
        setFocusable(true);
        setOpenedFromBar(true);
        setBrowseTick(0);
        setPanelView({focus: false});
      } else if (v.mode === 'export') {
        setFocusable(false);
        setOpenedFromBar(false);
      }
    };
    onView(panelView());
    return subscribePanelView(onView);
  }, []);
  const pos = useRef<XY>({x: 0, y: 120}); // set at mount from where index.js opened it
  const posKnown = useRef(false); // until then, never move the window
  const win = useRef<WH>({w: 0, h: 0}); // native window size now (px)
  const lastMove = useRef(0);
  // v0.7.1: every size change goes through here. The window is shrunk to the
  // screen and shifted back inside it, so ⚙ and ✕ can't end up off screen.
  const place = useCallback((wPx: number, hPx: number): void => {
    const w = Math.min(Math.round(wPx), screenPx.w);
    const h = Math.min(Math.round(hPx), screenPx.h);
    win.current = {w, h};
    if (posKnown.current) {
      const p = fitPos(pos.current, w, h);
      if (p.x !== pos.current.x || p.y !== pos.current.y) {
        pos.current = p; // not saved: the user's spot is kept for next time
        ov()?.move?.(p.x, p.y);
      }
    }
    ov()?.resize?.(w, h);
  }, []);
  const replace = useCallback((): void => {
    if (win.current.w > 0) {
      place(win.current.w, win.current.h);
    }
  }, [place]);
  useEffect(() => {
    ov()
      ?.getScreenSize?.()
      .then(sz => {
        if (
          typeof sz?.width === 'number' &&
          typeof sz.height === 'number' &&
          sz.width > 0 &&
          sz.height > 0
        ) {
          screenPx.w = sz.width;
          screenPx.h = sz.height;
          replace();
        }
      })
      .catch(() => undefined);
  }, [replace]);

  // Settings once, then follow them (the Settings screen may change them).
  useEffect(() => {
    let first = true;
    const load = (): void => {
      readSettings().then(st => {
        setS(st);
        setReady(true);
        if (first) {
          first = false;
          if (st.searchSize) {
            setSize(clampSize(st.searchSize.w, st.searchSize.h));
          }
          if (st.panel) {
            pos.current = st.panel;
            posKnown.current = true;
            replace();
          } else {
            // Same default as panelWindow.ts: top right.
            ov()
              ?.getScreenSize?.()
              .then(sz => {
                if (typeof sz?.width === 'number' && sz.width > 0) {
                  pos.current = {
                    x: Math.max(0, sz.width - (PX(PANEL_W) + CHROME_PX) - 40),
                    y: 120,
                  };
                  posKnown.current = true;
                  replace();
                }
              })
              .catch(() => undefined);
          }
        }
      });
    };
    load();
    return subscribeSettings(load);
  }, [replace]);
  useEffect(() => subscribeJob(setJob), []);
  // 1.3.11: the search's texts are read in the background once the window
  // is open (9 s the first time Search opened)
  useEffect(() => {
    const id = setTimeout(() => {
      loadTexts().catch(() => undefined);
    }, 2500);
    return () => clearTimeout(id);
  }, []);

  const exportForm = view.mode === 'export' && job.phase !== 'running';
  useEffect(() => {
    setFocusable(false);
    return () => setFocusable(false);
  }, []);
  // SuperExport's memory, not imported yet: offered on the Export tab.
  useEffect(() => {
    if (!exportForm) {
      return;
    }
    let live = true;
    needsImport()
      .then(o => live && setOffer(o))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [exportForm]);

  const openView = (v: ViewName): void => {
    requestView(v);
    closePanel(); // the panel would float above the full-screen view otherwise
    try {
      (PluginManager as any).showPluginView?.();
    } catch {}
  };

  // Window size: the export form and the search bar follow their content;
  // the full search window has the size the user gave it (resize handle).
  const full = view.mode === 'search' && !view.compact;
  const panelW =
    view.mode === 'search' ? (view.compact ? BAR_W : size.w) : PANEL_W;
  const onLayout = (h: number): void => {
    if (!full) {
      place(PX(panelW) + CHROME_PX, PX(h) + CHROME_PX);
    }
  };
  // Full window: its content fills the window (flex: 1), so it always
  // matches what the native window shows, also while being resized.
  useEffect(() => {
    if (full && max) {
      // the whole screen; the user's spot is kept for when it shrinks back
      win.current = {w: screenPx.w, h: screenPx.h};
      ov()?.move?.(0, 0);
      ov()?.resize?.(screenPx.w, screenPx.h);
    } else if (full) {
      if (posKnown.current) {
        ov()?.move?.(pos.current.x, pos.current.y);
      }
      const n = clampSize(size.w, size.h);
      place(PX(n.w) + CHROME_PX, PX(n.h) + CHROME_PX);
    }
  }, [full, max, size.w, size.h, place]);
  // leaving the full window (Export, the bar): out of full screen, back to
  // the user's spot
  useEffect(() => {
    if (!full && max) {
      setMax(false);
      if (posKnown.current) {
        ov()?.move?.(pos.current.x, pos.current.y);
      }
    }
  }, [full, max]);
  // 1.3.6: stable, so the search list is not redrawn by every export tick
  const toBar = useCallback((): void => {
    setMax(false);
    setFocusable(false);
    setOpenedFromBar(false);
    setPanelView({compact: true});
  }, []);
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const resizeStart = useRef(size);
  const resize = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        // start from what the window shows (the saved size may not fit)
        resizeStart.current = clampSize(
          sizeRef.current.w,
          sizeRef.current.h,
          pos.current,
        );
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_e, g) => {
        const now = Date.now();
        if (now - lastMove.current < 80) {
          return;
        }
        lastMove.current = now;
        const n = clampSize(
          resizeStart.current.w + g.dx,
          resizeStart.current.h + g.dy,
          pos.current,
        );
        win.current = {w: PX(n.w) + CHROME_PX, h: PX(n.h) + CHROME_PX};
        ov()?.resize?.(win.current.w, win.current.h);
      },
      onPanResponderRelease: (_e, g) => {
        const n = clampSize(
          resizeStart.current.w + g.dx,
          resizeStart.current.h + g.dy,
          pos.current,
        );
        setSize(n);
        updateSettings({searchSize: n});
      },
      onPanResponderTerminate: (_e, g) => {
        // gesture taken over: keep what the window shows now
        const n = clampSize(
          resizeStart.current.w + g.dx,
          resizeStart.current.h + g.dy,
          pos.current,
        );
        setSize(n);
        win.current = {w: PX(n.w) + CHROME_PX, h: PX(n.h) + CHROME_PX};
        ov()?.resize?.(win.current.w, win.current.h);
      },
    }),
  ).current;
  const drag = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_e, g) => {
        const now = Date.now();
        if (now - lastMove.current < 80) {
          return;
        }
        lastMove.current = now;
        const p = fitPos(
          {x: pos.current.x + PX(g.dx), y: pos.current.y + PX(g.dy)},
          win.current.w,
          win.current.h,
        );
        ov()?.move?.(p.x, p.y);
      },
      onPanResponderRelease: (_e, g) => {
        // kept entirely on screen, so ⚙ and ✕ stay reachable
        pos.current = fitPos(
          {x: pos.current.x + PX(g.dx), y: pos.current.y + PX(g.dy)},
          win.current.w,
          win.current.h,
        );
        posKnown.current = true;
        ov()?.move?.(pos.current.x, pos.current.y);
        updateSettings({panel: pos.current});
      },
      onPanResponderTerminate: () => {
        ov()?.move?.(pos.current.x, pos.current.y); // back where it was
      },
    }),
  ).current;

  const z = useMemo(() => makeSizes(s.textScale), [s.textScale]);
  const running = job.phase === 'running';
  const finished =
    job.phase === 'done' || job.phase === 'error' || job.phase === 'stopped';
  const isSearch = view.mode === 'search';
  // 1.6: the step running among every step listed (notes, recordings,
  // package, backups)
  const all = rowsOf(job);
  const badge = running
    ? all.length > 0
      ? `${Math.min(
          all.filter(r => r.state !== 'waiting' && r.state !== 'running')
            .length + 1,
          all.length,
        )}/${all.length}`
      : '…'
    : '';

  const headerBtn = {
    width: z.touch,
    height: z.touch,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  };
  const seg = (label: string, on: boolean, onPress: () => void, extra = '') => (
    <TouchableOpacity
      onPress={onPress}
      style={{
        minWidth: 110,
        height: z.touch - 6,
        paddingHorizontal: 10,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: on ? C.fg : C.bg,
      }}>
      <Text
        style={{
          fontSize: z.font + 1,
          fontWeight: on ? '700' : '400',
          color: on ? C.bg : C.fg,
        }}>
        {label}
      </Text>
      {extra !== '' && (
        <Text
          style={{
            fontSize: z.small,
            fontWeight: '700',
            color: on ? C.bg : C.fg,
            borderWidth: 1,
            borderColor: on ? C.bg : C.fg,
            borderRadius: z.radius,
            paddingHorizontal: 4,
            marginLeft: 6,
          }}>
          {extra}
        </Text>
      )}
    </TouchableOpacity>
  );

  const header = (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        borderBottomWidth: 2,
        borderColor: C.line,
      }}>
      <View {...(max ? {} : drag.panHandlers)} style={headerBtn}>
        <Text style={{fontSize: z.huge, color: C.fg}}>⠿</Text>
      </View>
      <View style={{flex: 1, alignItems: 'center'}}>
        <View
          style={{
            flexDirection: 'row',
            borderWidth: 1.5,
            borderColor: C.line,
            borderRadius: z.radius,
            overflow: 'hidden',
          }}>
          {seg(
            'Export',
            !isSearch,
            () => {
              // the export form needs no keyboard: the pen reaches the note again
              setFocusable(false);
              setOpenedFromBar(false);
              setPanelView({mode: 'export'});
            },
            badge,
          )}
          {seg('Search', isSearch, () => {
            setBrowseTick(0); // the results, not the file browser (1.5.4)
            setPanelView({mode: 'search', compact: false});
          })}
        </View>
      </View>
      {full && (
        <TouchableOpacity
          onPress={() => setMax(m => !m)}
          accessibilityLabel={max ? 'Back to the window' : 'Full screen'}
          style={headerBtn}>
          <Text style={{fontSize: z.big, fontWeight: '700', color: C.fg}}>
            {max ? '❐' : '⛶'}
          </Text>
        </TouchableOpacity>
      )}
      <TouchableOpacity onPress={() => openView('settings')} style={headerBtn}>
        <Text style={{fontSize: z.big, color: C.fg}}>⚙</Text>
      </TouchableOpacity>
      {isSearch ? (
        <TouchableOpacity
          onPress={toBar}
          accessibilityLabel="Fold to the search bar"
          style={headerBtn}>
          <Text style={{fontSize: z.big, fontWeight: '700', color: C.fg}}>
            —
          </Text>
        </TouchableOpacity>
      ) : (
        <TouchableOpacity onPress={closePanel} style={headerBtn}>
          <Text style={{fontSize: z.big, fontWeight: '700', color: C.fg}}>
            ✕
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );

  const offerPart = (
    <View
      style={{
        paddingHorizontal: z.pad,
        paddingTop: offer !== null ? z.pad : 0,
      }}>
      {offer !== null && (
        <View
          style={{
            borderWidth: 2,
            borderColor: C.line,
            borderRadius: z.radius,
            padding: z.pad,
            marginBottom: z.gap,
          }}>
          <Text style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
            Import your backup first
          </Text>
          <Text style={{fontSize: z.small, color: C.dim, marginTop: 4}}>
            {`A reinstall: the backup holds ${offer.pages} transcribed page${
              offer.pages === 1 ? '' : 's'
            } of ${offer.notes} note${
              offer.notes === 1 ? '' : 's'
            }. Imported (Settings → Export & backups → Plugin cache backup → Import backup), none is sent to Mistral again.`}
          </Text>
          <View style={{flexDirection: 'row', marginTop: z.gap}}>
            <Btn label="Open Settings" onPress={() => openView('settings')} />
          </View>
        </View>
      )}
    </View>
  );

  return (
    <ScaleContext.Provider value={z}>
      <View
        style={
          full
            ? {flex: 1, backgroundColor: C.bg}
            : {width: panelW, backgroundColor: C.bg}
        }
        onLayout={e => onLayout(e.nativeEvent.layout.height)}>
        {isSearch && view.compact ? (
          <SearchBar
            query={query}
            count={count}
            dragHandlers={drag.panHandlers}
            onOpen={() => {
              setFocusable(true);
              setOpenedFromBar(true);
              setPanelView({compact: false});
              setBrowseTick(0); // a search, not the file browser (1.5.4)
            }}
            onBrowse={() => {
              // no keyboard in the browser: the pen reaches the note again
              setFocusable(false);
              setPanelView({compact: false});
              setBrowseTick(t => t + 1);
            }}
            onClose={closePanel}
          />
        ) : (
          <>
            {header}
            {isSearch ? (
              <SearchView
                s={s}
                query={query}
                setQuery={setQuery}
                onCount={setCount}
                onJump={toBar}
                onFocusField={setFocusable}
                autoFocus={openedFromBar}
                browseTick={browseTick}
              />
            ) : running ? (
              <View style={{padding: z.pad}}>
                <RunningView job={job} z={z} />
              </View>
            ) : finished ? (
              <View style={{padding: z.pad}}>
                <FinishedView
                  job={job}
                  z={z}
                  onOk={() => {
                    clearJob();
                    setJob(jobState());
                    closePanel(); // 1.6: "OK - Close", after reading the report
                  }}
                />
              </View>
            ) : audioOpen ? (
              <>
                <TouchableOpacity
                  onPress={() => setAudioOpen(false)}
                  style={{
                    paddingHorizontal: z.pad,
                    height: z.touch,
                    justifyContent: 'center',
                  }}>
                  <Text
                    style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
                    ‹ Export
                  </Text>
                </TouchableOpacity>
                <AudioTab s={s} onSettings={() => openView('settings')} />
              </>
            ) : (
              <>
                {offerPart}
                {ready && (
                  <ExportHub s={s} onAudio={() => setAudioOpen(true)} />
                )}
              </>
            )}
          </>
        )}
        {full && !max && !(isSearch && view.compact) && (
          <View
            {...resize.panHandlers}
            accessibilityLabel="Resize the window"
            style={{
              position: 'absolute',
              right: 0,
              bottom: 0,
              width: 48,
              height: 48,
              alignItems: 'flex-end',
              justifyContent: 'flex-end',
              zIndex: 10,
            }}>
            <Text style={{fontSize: z.big, color: C.fg, paddingRight: 4}}>
              ◢
            </Text>
          </View>
        )}
      </View>
    </ScaleContext.Provider>
  );
}

// 1.6: every step of the run, in its order: the notes, the recordings, the
// change package, the backups.
const rowsOf = (job: JobState): BatchRow[] => [
  ...(job.batch?.rows ?? []),
  ...job.audio,
  ...job.pkg,
  ...job.backup,
];

function RunningView(props: {job: JobState; z: Sizes}): React.JSX.Element {
  const {job, z} = props;
  const listRows = rowsOf(job);
  return (
    <>
      {listRows.length > 0 && <BatchList rows={listRows} z={z} />}
      <Text
        style={{
          fontSize: z.font,
          color: C.fg,
          marginBottom: z.gap,
          marginTop: listRows.length > 0 ? z.gap : 0,
        }}
        numberOfLines={2}>
        {job.step}
      </Text>
      <Progress frac={job.total > 0 ? job.done / job.total : 0} />
      <View
        style={{flexDirection: 'row', alignItems: 'center', marginTop: z.gap}}>
        <TimeLine job={job} z={z} />
        <Btn label="Stop" onPress={stopJob} />
      </View>
    </>
  );
}

function FinishedView(props: {
  job: JobState;
  z: Sizes;
  onOk: () => void; // acknowledged: the window closes
}): React.JSX.Element {
  const {job, z} = props;
  const listRows = rowsOf(job);
  return (
    <>
      {listRows.length > 0 && <BatchList rows={listRows} z={z} />}
      {job.report.length === 0 ? (
        <Text
          style={{
            fontSize: z.font,
            fontWeight: '700',
            color: C.fg,
            marginTop: listRows.length > 0 ? z.gap : 0,
          }}>
          {job.message}
        </Text>
      ) : (
        // 1.3.11: one line per subject, its own OK or Warning
        <View style={{marginTop: listRows.length > 0 ? z.gap : 0}}>
          <Text style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
            {((first: string) =>
              job.phase === 'error'
                ? first
                : first.includes(' — ')
                ? first
                    .split(' — ')[0]
                    .replace(
                      /Done/,
                      job.phase === 'stopped' ? 'Stopped' : 'Done',
                    )
                : `${first.split(' ')[0]} ${
                    job.phase === 'stopped' ? 'Stopped' : 'Done'
                  }`)(job.message.split('\n')[0])}
          </Text>
          {job.report.map((l, k) => (
            <View
              key={k}
              style={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: 10,
                paddingVertical: 5,
                borderBottomWidth: 1,
                borderColor: C.faint,
              }}>
              <Text style={{flex: 1, fontSize: z.small + 1, color: C.fg}}>
                {l.text}
              </Text>
              <Text
                style={{
                  fontSize: z.small + 1,
                  fontWeight: '700',
                  color: C.fg,
                  borderWidth: l.ok ? 0 : 1.5,
                  borderColor: C.line,
                  paddingHorizontal: 4,
                }}>
                {l.ok ? 'OK' : 'Warning'}
              </Text>
            </View>
          ))}
        </View>
      )}
      {job.failed.map(f => (
        <Text
          key={f}
          style={{
            fontSize: z.small,
            color: C.fg,
            marginTop: 4,
          }}>{`• ${f}`}</Text>
      ))}
      <View style={{flexDirection: 'row', gap: 10, marginTop: z.gap}}>
        {job.retry && <Btn label="Retry" on onPress={() => retryJob()} />}
        <Btn label="OK - Close" on={!job.retry} grow onPress={props.onOk} />
      </View>
      {job.retry && (
        <Text style={{fontSize: z.small, color: C.dim, marginTop: 4}}>
          Retry continues: what is already exported is kept, only the rest is
          redone.
        </Text>
      )}
    </>
  );
}

const fmtSecs = (s: number): string =>
  s < 60
    ? `${s} s`
    : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}`;

// The notes of a batch: Done, a bar for the one running, Waiting for the rest.
function BatchList(props: {rows: BatchRow[]; z: Sizes}): React.JSX.Element {
  const {rows, z} = props;
  const rowH = z.font + 18;
  return (
    <ScrollView style={{maxHeight: rowH * 12}} nestedScrollEnabled>
      {rows.map((r, k) => (
        <View
          key={k}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            minHeight: rowH,
            borderBottomWidth: 1,
            borderColor: C.faint,
          }}>
          <Text
            style={{
              flex: 1,
              fontSize: z.font,
              color: C.fg,
              fontWeight: r.state === 'running' ? '700' : '400',
            }}
            numberOfLines={1}>
            {r.name}
            <Text
              style={{
                fontSize: z.small,
                color: C.dim,
              }}>
              {r.pages > 0 ? `  ${r.pages} p` : ''}
            </Text>
          </Text>
          <View style={{width: 190, alignItems: 'flex-end'}}>
            {r.state === 'running' ? (
              <View style={{width: 190}}>
                <Progress frac={r.frac} />
              </View>
            ) : (
              <Text
                style={{
                  fontSize: z.small,
                  color: r.state === 'waiting' ? C.dim : C.fg,
                  fontWeight: r.state === 'failed' ? '700' : '400',
                }}
                numberOfLines={1}>
                {r.state === 'done'
                  ? `Done · ${fmtSecs(r.secs ?? 0)}${
                      r.error !== '' ? ` · ${r.error}` : ''
                    }`
                  : r.state === 'failed'
                  ? 'Failed'
                  : r.state === 'stopped'
                  ? 'Stopped'
                  : 'Waiting'}
              </Text>
            )}
          </View>
        </View>
      ))}
      {rows
        .filter(r => r.state === 'failed')
        .map((r, k) => (
          <Text
            key={`e${k}`}
            style={{fontSize: z.small, color: C.fg, marginTop: 4}}>
            {`${r.name}: ${r.error}`}
          </Text>
        ))}
    </ScrollView>
  );
}

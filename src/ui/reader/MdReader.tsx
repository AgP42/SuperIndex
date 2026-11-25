// The plugin's Markdown reader (SuperIndex 1.0). The tablet cannot open .md
// files: this shows a transcript as e-ink friendly text, opened at the page
// a search found, the searched words in bold and underlined. ▲ ▼ turn a
// screen at a time (no scrolling animation on e-ink).
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {ScrollView, Text, TouchableOpacity, View} from 'react-native';
import {C, useSizes} from '../theme';
import {
  blocksToPlain,
  headings,
  inlineRuns,
  parseMd,
  sectionOf,
  type Block,
} from '../../core/text/mdBlocks';
import {copyText} from '../../native/noteInsert';
import {markAll, type Segment} from '../../core/search/search';
import type {Query} from '../../core/search/query';

export function MdReader(props: {
  md: string;
  note: string; // under the title: where it comes from
  page: number | null; // 1-based page to open at
  anchor?: string; // or the heading with this text ("Chapter 3")
  atTime?: number; // or a recording's last heading at or before this second
  q: Query | null; // words to mark
  onBack: () => void;
  backLabel: string;
  onOpenNote?: () => void; // open the note itself at this page
}): React.JSX.Element {
  const z = useSizes();
  const doc = useMemo(() => parseMd(props.md), [props.md]);
  const scroll = useRef<ScrollView>(null);
  const tops = useRef(new Map<number, number>());
  const [height, setHeight] = useState(0);
  const y = useRef(0);
  const placed = useRef(false);
  // 1.2: the table of contents (the headings, where each one is drawn)
  const heads = useRef(new Map<number, number>());
  const toc = useMemo(() => headings(doc).filter(h => h.level <= 3), [doc]);
  // 1.3: a recording opens at its last heading ("## 12:40 · Budget",
  // "## 05:00", "## 03:12 · Speaker 2") at or before the passage found
  const timeHead = useMemo((): number | null => {
    if (props.atTime === undefined) {
      return null;
    }
    let best: number | null = null;
    for (const h of headings(doc)) {
      const m = /^(?:(\d+):)?(\d{2}):(\d{2})\b/.exec(h.text);
      if (m !== null) {
        const sec = Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
        if (sec <= props.atTime + 0.5) {
          best = h.i;
        }
      }
    }
    return best;
  }, [doc, props.atTime]);
  // and, under it, the first block holding the words searched (the search
  // only knows the 2-minute block the passage is in)
  const hitBlock = useMemo((): number | null => {
    if (timeHead === null || props.q === null) {
      return null;
    }
    const q = props.q;
    const text = (b: Block): string =>
      b.t === 'table'
        ? b.rows.map(r => r.join(' ')).join(' ')
        : b.t === 'rule'
        ? ''
        : b.text;
    for (let i = timeHead + 1; i < doc.blocks.length; i++) {
      if (markAll(q, text(doc.blocks[i])).some(sg => sg.hit)) {
        return i;
      }
    }
    return null;
  }, [doc, timeHead, props.q]);
  const target = hitBlock ?? timeHead;
  // 1.3.12: a long document is drawn a few sections at a time (a page, a
  // chapter, a time), around the place it opens at; the rest when asked.
  // Drawing a 100-page note whole took seconds before anything showed.
  const secs = useMemo((): number[] => {
    const starts = [0];
    doc.blocks.forEach((b, i) => {
      if (i > 0 && b.t === 'h' && b.level <= 2) {
        starts.push(i);
      }
    });
    return starts;
  }, [doc]);
  const windowed = doc.blocks.length > 300 && secs.length > 6;
  const secOf = (i: number): number => {
    let k = 0;
    for (let j = 0; j < secs.length && secs[j] <= i; j++) {
      k = j;
    }
    return k;
  };
  const around = (s: number): {from: number; to: number} => ({
    from: Math.max(0, s - 1),
    to: Math.min(secs.length - 1, s + 1),
  });
  // the block the reader opens at
  const firstBlock = useMemo((): number => {
    if (props.page !== null) {
      const i = doc.blocks.findIndex(b => b.t === 'h' && b.page === props.page);
      if (i >= 0) {
        return i;
      }
    }
    if (props.anchor !== undefined) {
      const i = doc.blocks.findIndex(
        b => b.t === 'h' && b.text === props.anchor,
      );
      if (i >= 0) {
        return i;
      }
    }
    return target ?? 0;
  }, [doc, props.page, props.anchor, target]);
  const [win, setWin] = useState(() => around(secOf(firstBlock)));
  useEffect(() => {
    const w = around(secOf(firstBlock));
    setWin(cur => (cur.from === w.from && cur.to === w.to ? cur : w));
  }, [secs, firstBlock]); // eslint-disable-line react-hooks/exhaustive-deps
  // a heading to scroll to once it is drawn (sections added above, a jump)
  const pending = useRef<number | null>(null);
  const contentH = useRef(0);
  const afterGrow = useRef<number | null>(null);
  const moreUp = (): void => {
    if (windowed && win.from > 0) {
      pending.current = secs[win.from]; // stay on what was at the top
      setWin({from: Math.max(0, win.from - 3), to: win.to});
    }
  };
  const moreDown = (): void => {
    if (windowed && win.to < secs.length - 1) {
      setWin({from: win.from, to: Math.min(secs.length - 1, win.to + 3)});
    }
  };
  const [showToc, setShowToc] = useState(false);
  // 1.3: Copy the section shown at the top of the screen
  const [showAct, setShowAct] = useState(false);
  const [actMsg, setActMsg] = useState('');
  const here = (): {title: string; text: string} => {
    // the last heading drawn above the top of the screen; none (the top of
    // what is drawn): the first section drawn — never the whole document
    let at = -1;
    let first = -1;
    for (const [i, top] of heads.current) {
      if (top <= y.current + 12 && i > at) {
        at = i;
      }
      if (first < 0 || i < first) {
        first = i;
      }
    }
    let from = at >= 0 ? at : first >= 0 ? first : lo;
    // above the first page (the title, the introduction): the first page,
    // not the whole document (only a file without pages is copied whole)
    if (
      !doc.blocks.slice(0, from + 1).some(b => b.t === 'h' && b.level === 2)
    ) {
      const next = doc.blocks.findIndex(
        (b, i) => i >= from && b.t === 'h' && b.level === 2,
      );
      if (next >= 0) {
        from = next;
      }
    }
    const sec = sectionOf(doc, from);
    return {
      title: inlineRuns(sec.title)
        .map(r => r.s)
        .join(''),
      text: blocksToPlain(sec.blocks),
    };
  };
  const act = async (what: 'copy' | 'all'): Promise<void> => {
    const sec =
      what === 'all'
        ? {title: 'the whole file', text: blocksToPlain(doc.blocks)}
        : here();
    if (sec.text === '') {
      setActMsg('Nothing to copy here.');
      return;
    }
    setActMsg(
      (await copyText(sec.text))
        ? `${sec.title || 'The text'} copied: paste it with a long press.`
        : 'Could not copy.',
    );
  };
  const jump = (i: number): void => {
    setShowToc(false);
    const s = secOf(i);
    if (windowed && (s < win.from || s > win.to)) {
      // not drawn yet: its sections, then scroll to it once it is there
      heads.current.clear();
      pending.current = i;
      setWin(around(s));
      return;
    }
    const top = heads.current.get(i);
    if (top !== undefined) {
      // after the list closes and the text is drawn again
      setTimeout(
        () =>
          scroll.current?.scrollTo({y: Math.max(0, top - 8), animated: false}),
        50,
      );
    }
  };

  useEffect(() => {
    placed.current = false;
    tops.current.clear();
  }, [props.md, props.page]);

  const goTo = (): void => {
    if (
      placed.current ||
      (props.page === null && props.anchor === undefined && target === null)
    ) {
      return;
    }
    const top = tops.current.get(props.page ?? -1);
    if (top !== undefined) {
      placed.current = true;
      scroll.current?.scrollTo({y: Math.max(0, top - 8), animated: false});
    }
  };

  const turn = (dir: 1 | -1): void => {
    const next = Math.max(0, y.current + dir * Math.round(height * 0.85));
    if (dir === -1 && y.current <= 4 && windowed && win.from > 0) {
      moreUp(); // the top of what is drawn: the sections before
      return;
    }
    if (
      dir === 1 &&
      windowed &&
      win.to < secs.length - 1 &&
      next + height >= contentH.current - height
    ) {
      moreDown(); // near the end of what is drawn: the next sections
      afterGrow.current = next; // scrolled to once they are laid out
      return;
    }
    scroll.current?.scrollTo({y: next, animated: false});
  };

  const marked = (text: string, bold: boolean, key: string) => {
    const segs: Segment[] =
      props.q !== null ? markAll(props.q, text) : [{s: text, hit: false}];
    return segs.map((sg, i) => (
      <Text
        key={`${key}-${i}`}
        style={
          sg.hit
            ? {fontWeight: '700', textDecorationLine: 'underline'}
            : bold
            ? {fontWeight: '700'}
            : undefined
        }>
        {sg.s}
      </Text>
    ));
  };
  const inline = (text: string, key: string) =>
    inlineRuns(text).flatMap((r, i) => marked(r.s, r.bold, `${key}-${i}`));

  const block = (b: Block, i: number): React.JSX.Element => {
    const base = {
      fontSize: z.font + 1,
      lineHeight: Math.round((z.font + 1) * 1.45),
      color: C.fg,
    };
    switch (b.t) {
      case 'h':
        return (
          <View
            key={i}
            onLayout={e => {
              heads.current.set(i, e.nativeEvent.layout.y);
              if (pending.current === i) {
                pending.current = null;
                scroll.current?.scrollTo({
                  y: Math.max(0, e.nativeEvent.layout.y - 8),
                  animated: false,
                });
              }
              if (b.page !== null) {
                tops.current.set(b.page, e.nativeEvent.layout.y);
                if (b.page === props.page) {
                  goTo();
                }
              } else if (
                (props.anchor !== undefined && b.text === props.anchor) ||
                i === target
              ) {
                tops.current.set(-1, e.nativeEvent.layout.y);
                goTo();
              }
            }}
            style={{
              marginTop: b.level <= 2 ? z.gap * 2 : z.gap,
              marginBottom: z.gap / 2,
              borderBottomWidth: b.level <= 2 ? 2 : 0,
              borderColor: C.line,
              paddingBottom: 2,
            }}>
            <Text
              style={{
                fontSize:
                  b.level === 1 ? z.huge : b.level === 2 ? z.big : z.font + 2,
                fontWeight: '700',
                color: C.fg,
              }}>
              {inline(b.text, `h${i}`)}
            </Text>
          </View>
        );
      case 'p':
        return (
          <Text key={i} style={{...base, marginBottom: z.gap}}>
            {inline(b.text, `p${i}`)}
          </Text>
        );
      case 'li':
        return (
          <View
            key={i}
            style={{
              flexDirection: 'row',
              marginLeft: b.indent * 18,
              marginBottom: 3,
            }}>
            <Text style={{...base, width: 26}}>{b.marker}</Text>
            <Text style={{...base, flex: 1}}>{inline(b.text, `l${i}`)}</Text>
          </View>
        );
      case 'quote':
        return (
          <View
            key={i}
            style={{
              borderLeftWidth: 3,
              borderColor: C.line,
              paddingLeft: 10,
              marginBottom: z.gap,
            }}>
            <Text style={{...base, color: C.dim}}>
              {inline(b.text, `q${i}`)}
            </Text>
          </View>
        );
      case 'table':
        return (
          <View
            key={i}
            style={{borderWidth: 1, borderColor: C.line, marginBottom: z.gap}}>
            {b.rows.map((r, k) => (
              <View
                key={k}
                style={{
                  flexDirection: 'row',
                  borderTopWidth: k === 0 ? 0 : 1,
                  borderColor: C.faint,
                }}>
                {r.map((c, j) => (
                  <Text
                    key={j}
                    style={{
                      flex: 1,
                      fontSize: z.font,
                      fontWeight: k === 0 ? '700' : '400',
                      color: C.fg,
                      padding: 4,
                    }}>
                    {inline(c, `t${i}-${k}-${j}`)}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        );
      case 'pre':
        return (
          <View
            key={i}
            style={{
              borderWidth: 1,
              borderColor: C.faint,
              padding: 8,
              marginBottom: z.gap,
            }}>
            <Text
              style={{
                fontFamily: 'monospace',
                fontSize: z.font - 1,
                color: C.fg,
              }}>
              {marked(b.text, false, `c${i}`)}
            </Text>
          </View>
        );
      case 'rule':
        return (
          <View
            key={i}
            style={{
              borderTopWidth: 1,
              borderColor: C.line,
              marginVertical: z.gap,
            }}
          />
        );
    }
  };

  const meta = [
    doc.meta.note_modified && `changed ${doc.meta.note_modified}`,
    doc.meta.document_modified && `changed ${doc.meta.document_modified}`,
    doc.meta.exported_at && `exported ${doc.meta.exported_at}`,
  ]
    .filter(Boolean)
    .join(' · ');
  const small = {fontSize: z.small, color: C.dim};
  const btn = (label: string, onPress: () => void, a11y: string) => (
    <TouchableOpacity
      onPress={onPress}
      accessibilityLabel={a11y}
      style={{
        minWidth: z.touch,
        height: z.touch,
        paddingHorizontal: 10,
        borderWidth: 2,
        borderColor: C.line,
        borderRadius: z.radius,
        alignItems: 'center',
        justifyContent: 'center',
        marginLeft: 6,
      }}>
      <Text style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
        {label}
      </Text>
    </TouchableOpacity>
  );

  // 1.3.6: the document is drawn once, not again on every tap (☰, ⧉, a
  // message): a long transcript is thousands of blocks on e-ink
  const lo = windowed ? secs[win.from] : 0;
  const hi = !windowed
    ? doc.blocks.length
    : win.to + 1 < secs.length
    ? secs[win.to + 1]
    : doc.blocks.length;
  const body = useMemo(
    () =>
      doc.blocks.length === 0 ? (
        <Text style={small}>Empty.</Text>
      ) : (
        doc.blocks.slice(lo, hi).map((b, k) => {
          const i = lo + k;
          // (a heading places itself: wrapped, its own place would read 0)
          return i === hitBlock && b.t !== 'h' ? (
            <View
              key={i}
              onLayout={e => {
                tops.current.set(-1, e.nativeEvent.layout.y);
                goTo();
              }}>
              {block(b, i)}
            </View>
          ) : (
            block(b, i)
          );
        })
      ),
    [doc, props.q, z, hitBlock, props.page, props.anchor, target, lo, hi], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const more = (label: string, onPress: () => void): React.JSX.Element => (
    <TouchableOpacity
      onPress={onPress}
      style={{
        minHeight: z.touch,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: C.faint,
        marginVertical: z.gap,
      }}>
      <Text style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
        {label}
      </Text>
    </TouchableOpacity>
  );

  return (
    <View style={{flex: 1}}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: z.pad,
          paddingVertical: 6,
          borderBottomWidth: 1,
          borderColor: C.line,
        }}>
        <TouchableOpacity
          onPress={props.onBack}
          style={{height: z.touch, justifyContent: 'center'}}>
          <Text style={{fontSize: z.font, fontWeight: '700', color: C.fg}}>
            ‹ {props.backLabel}
          </Text>
        </TouchableOpacity>
        <View style={{flex: 1, marginLeft: 10}}>
          <Text style={{fontSize: z.small, color: C.dim}} numberOfLines={1}>
            {props.note}
            {meta !== '' ? ` · ${meta}` : ''}
          </Text>
        </View>
        {props.onOpenNote &&
          btn(
            props.page !== null ? `Open p. ${props.page}` : 'Open',
            props.onOpenNote,
            'Open the note',
          )}
        {btn(
          showAct ? '✕' : '⧉',
          () => {
            setShowAct(v => !v);
            setActMsg('');
          },
          'Copy or insert',
        )}
        {toc.length > 1 &&
          btn(showToc ? '✕' : '☰', () => setShowToc(v => !v), 'Contents')}
        {btn('▲', () => turn(-1), 'Previous screen')}
        {btn('▼', () => turn(1), 'Next screen')}
      </View>
      {showAct && (
        <View
          style={{
            paddingHorizontal: z.pad,
            paddingVertical: 6,
            borderBottomWidth: 1,
            borderColor: C.line,
          }}>
          <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 6}}>
            {btn(
              'Copy this section',
              () => {
                act('copy');
              },
              'Copy the section at the top of the screen',
            )}
            {btn(
              'Copy all',
              () => {
                act('all');
              },
              'Copy the whole file',
            )}
          </View>
          <Text
            style={{
              fontSize: z.small,
              color: actMsg ? C.fg : C.dim,
              marginTop: 4,
            }}>
            {actMsg ||
              'The section at the top of the screen (a page, a chapter, a time), or the whole file. Paste it with a long press.'}
          </Text>
        </View>
      )}
      {showToc && (
        <ScrollView
          style={{
            position: 'absolute',
            top: z.touch + 13,
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 2,
            backgroundColor: C.bg,
          }}
          contentContainerStyle={{padding: z.pad}}>
          <Text
            style={{
              fontSize: z.small,
              fontWeight: '700',
              letterSpacing: 1.2,
              color: C.dim,
              marginBottom: 6,
            }}>
            CONTENTS · {toc.length}
          </Text>
          {toc.map(h => (
            <TouchableOpacity
              key={h.i}
              onPress={() => jump(h.i)}
              style={{
                paddingVertical: 8,
                paddingLeft: (h.level - 1) * 18,
                borderBottomWidth: 1,
                borderColor: C.faint,
              }}>
              <Text
                style={{
                  fontSize: z.font,
                  fontWeight: h.level <= 2 ? '700' : '400',
                  color: C.fg,
                }}
                numberOfLines={2}>
                {inlineRuns(h.text)
                  .map(r => r.s)
                  .join('')}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}
      <ScrollView
        ref={scroll}
        onLayout={e => setHeight(e.nativeEvent.layout.height)}
        onScroll={e => {
          y.current = e.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={100}
        onContentSizeChange={(_w, h) => {
          contentH.current = h;
          if (afterGrow.current !== null) {
            const to = afterGrow.current;
            afterGrow.current = null;
            scroll.current?.scrollTo({y: to, animated: false});
          }
        }}
        contentContainerStyle={{padding: z.pad, paddingBottom: z.pad * 4}}>
        {windowed && win.from > 0 && more('▲ Earlier', moreUp)}
        {body}
        {windowed &&
          win.to < secs.length - 1 &&
          more(`▼ More (${secs.length - 1 - win.to} sections left)`, moreDown)}
      </ScrollView>
    </View>
  );
}

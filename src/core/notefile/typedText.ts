// Pure: the TYPED text of a page — text boxes (types 500/501/502, e.g.
// handwriting converted to text) and converted headings (a Title, type 100,
// that carries its own text). The recognizer only takes strokes, so without
// this a converted heading or paragraph never reached the transcript
// (user feedback 2026-11-07). Top to bottom; the same text twice (a converted title
// and the text box under it) is kept once.

const isTextBox = (e: any): boolean =>
  e && (e.type === 500 || e.type === 501 || e.type === 502);

const clean = (s: unknown): string =>
  typeof s === 'string'
    ? s
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map(l => l.replace(/[ \t]+/g, ' ').trim())
        .filter(Boolean)
        .join('\n')
    : '';

export const pageTypedText = (els: readonly any[]): string[] => {
  const found: Array<{top: number; text: string}> = [];
  for (const e of els ?? []) {
    if (isTextBox(e)) {
      const text = clean(e.textBox?.textContentFull);
      if (text) {
        const top = e.textBox?.textRect?.top;
        found.push({
          top: typeof top === 'number' ? top : Number.MAX_SAFE_INTEGER,
          text,
        });
      }
    } else if (e && e.type === 100 && e.title) {
      const text = clean(e.title.textContentFull || e.title.text);
      if (text) {
        found.push({
          top:
            typeof e.title.Y === 'number' ? e.title.Y : Number.MAX_SAFE_INTEGER,
          text,
        });
      }
    }
  }
  found.sort((a, b) => a.top - b.top);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const f of found) {
    const k = f.text.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      out.push(f.text);
    }
  }
  return out;
};

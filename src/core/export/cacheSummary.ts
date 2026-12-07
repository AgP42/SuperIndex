// SuperIndex 1.13: what Mistral's readings of one note hold (Manage
// transcripts → Notes): pages read, corrected by hand, when, and about what
// they cost. Pure.
import {idOf} from '../mistral/redo';

export type CacheSummary = {
  pagesRead: number; // pages (PAGEIDs) with a reading
  textPages: number; // of them, with text (not blank)
  corrected: number; // corrected by hand
  lastAt: number; // last reading written (or kept at a re-save)
  eur: number | null; // about what the readings cost; null: a model unpriced
  redoLeft: number | 'all' | null; // pages still to read again
};

type Page = {md: string; at: number; orig?: string};

export const summarizeCache = (
  c: {
    pages: Readonly<Record<string, Page>>;
    redo?: {ids?: string[]};
  },
  priceOf: (modelId: string) => number | undefined, // € per page
): CacheSummary => {
  // the latest reading of each page
  const last = new Map<string, Page>();
  // what was paid: one reading per page, model and text (a re-save copies
  // the same text under a new key: not paid again)
  const paid = new Set<string>();
  let eur: number | null = 0;
  let lastAt = 0;
  for (const [k, v] of Object.entries(c.pages)) {
    const bar = k.lastIndexOf('|');
    const id = idOf(bar < 0 ? k : k.slice(0, bar));
    const model = bar < 0 ? '' : k.slice(bar + 1);
    const was = last.get(id);
    if (was === undefined || v.at >= was.at) {
      last.set(id, v);
    }
    lastAt = Math.max(lastAt, v.at);
    const text = v.orig ?? v.md;
    const one = `${id}|${model}|${text}`;
    if (text !== '' && !paid.has(one)) {
      paid.add(one);
      const price = priceOf(model);
      eur = price === undefined || eur === null ? null : eur + price;
    }
  }
  const all = [...last.values()];

  return {
    pagesRead: all.length,
    textPages: all.filter(v => v.md !== '').length,
    corrected: all.filter(v => v.orig !== undefined).length, // latest reading
    lastAt,
    eur,
    redoLeft:
      c.redo === undefined ? null : c.redo.ids?.length ?? ('all' as const),
  };
};

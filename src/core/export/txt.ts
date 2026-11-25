// Pure: the text of a page as the tablet holds it.

// Typed blocks (text boxes, converted headings) first, then the stored or
// recognized handwriting — a typed block already present in it is not
// repeated.
export const mergeTyped = (typed: readonly string[], hand: string): string => {
  const low = hand.toLowerCase();
  const extra = typed.filter(t => !low.includes(t.toLowerCase()));
  return [...extra, hand].filter(s => s.trim().length > 0).join('\n');
};

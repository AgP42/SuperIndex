// Pure (1.12.3): a recording's transcript as plain text for the tablet,
// which cannot open a .md (Note/Audio/<stem>_Voxtral.txt). The export keeps
// the .md. Headings become lines of their own, Markdown marks go, the text
// and its line breaks stay.

export const tabletTextPath = (md: string): string =>
  md.replace(/\.md$/i, '.txt');

export const mdToTabletText = (md: string): string => {
  let text = md.replace(/\r\n?/g, '\n');
  // the YAML header goes: the introduction under the title says it
  const fm = /^---\n[\s\S]*?\n---\n/.exec(text);
  if (fm !== null) {
    text = text.slice(fm[0].length);
  }
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    let l = raw
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<\/?[a-zA-Z][^<>]*>/g, '') // HTML tags only (not "x < 5 > 3")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[\[[^\]|]*\|([^\]]+)\]\]/g, '$1')
      .replace(/\[\[([^\]]+)\]\]/g, '$1')
      .replace(/\[([^\]]+)\]\((<[^>]*>|[^)\s]*)\)/g, '$1')
      .replace(/\*\*|__/g, '')
      .replace(/\s+$/, '');
    const h = /^(#{1,6})\s+(.*)$/.exec(l);
    if (h !== null) {
      const t = h[2].replace(/\s#+$/, '').trim();
      l =
        h[1].length <= 1
          ? t.toUpperCase()
          : h[1].length === 2
          ? `== ${t} ==`
          : `-- ${t} --`;
      if (out.length > 0 && out[out.length - 1] !== '') {
        out.push('');
      }
      out.push(l);
      continue;
    }
    l = l.replace(/^>\s?/, '');
    if (/^\s*(---|\*\*\*)\s*$/.test(l)) {
      l = '';
    }
    out.push(l);
  }
  return `${out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()}\n`;
};

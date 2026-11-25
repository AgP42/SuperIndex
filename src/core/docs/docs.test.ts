import {docKind, docMd, docName, fileDocKind} from './docs';

describe('documents', () => {
  it('knows its files', () => {
    expect(docKind('a.PDF')).toBe('pdf');
    expect(docKind('b.epub')).toBe('epub');
    expect(docKind('c.note')).toBeNull();
    expect(docName('/x/Rapport annuel.pdf')).toBe('Rapport annuel');
    expect(fileDocKind('a.MD')).toBe('md');
    expect(fileDocKind('b.Txt')).toBe('txt');
    expect(fileDocKind('c.note')).toBeNull();
    expect(fileDocKind('d.markdown')).toBeNull();
  });
  it('writes a PDF page by page and a book chapter by chapter', () => {
    const pdf = docMd({
      name: 'Rapport',
      path: 'Document/Rapport.pdf',
      kind: 'pdf',
      modified: '2026-11-20 10:00',
      exportedAt: '2026-11-22',
      engine: 'mistral-ocr-latest',
      pages: [
        {p: 1, md: 'two'},
        {p: 0, md: '# Title'},
      ],
    });
    expect(pdf).toContain('type: pdf');
    expect(pdf).toContain('page_count: 2');
    expect(pdf.indexOf('## Page 1')).toBeLessThan(pdf.indexOf('## Page 2'));
    expect(pdf).toContain('## Page 1\n\n## Title');
    const epub = docMd({
      name: 'Livre',
      path: 'Document/Livre.epub',
      kind: 'epub',
      modified: '2026-11-20 10:00',
      exportedAt: '2026-11-22',
      engine: 'epub (tablet)',
      author: 'A. B.',
      chapters: [{title: 'Début', text: 'Il était une fois.'}],
    });
    expect(epub).toContain('author: "A. B."');
    expect(epub).toContain('## Chapter 1\n\n**Début**\n\nIl était une fois.');
  });
});

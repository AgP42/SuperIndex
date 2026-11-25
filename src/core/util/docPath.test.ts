import {
  basename,
  dirname,
  isDocName,
  isNoteName,
  isPdfName,
  stripDocExt,
} from './docPath';

describe('docPath', () => {
  it('classifies extensions case-insensitively', () => {
    expect(isNoteName('/Note/A.NOTE')).toBe(true);
    expect(isPdfName('/Document/x.epub')).toBe(true);
    expect(isPdfName('/Document/x.mark')).toBe(false);
    expect(isDocName('/Note/Work')).toBe(false);
    expect(isDocName('/Document/x.EPUB')).toBe(true);
  });
  it('strips only document extensions', () => {
    expect(stripDocExt('Pelican.note')).toBe('Pelican');
    expect(stripDocExt('notes.txt')).toBe('notes.txt');
    expect(stripDocExt('book.PDF')).toBe('book');
  });
  it('splits paths without truncating slash-less inputs', () => {
    expect(basename('/a/b/c.note')).toBe('c.note');
    expect(basename('c.note')).toBe('c.note');
    expect(dirname('/a/b/c.note')).toBe('/a/b');
    expect(dirname('c.note')).toBe('');
  });
});

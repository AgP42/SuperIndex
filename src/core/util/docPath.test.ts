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

describe('relPath (1.12.3)', () => {
  const {relPath} = require('./docPath');
  it('goes up and down', () => {
    expect(
      relPath(
        '/E/Notes/Pro/00-Tasks',
        '/E/Notes/Pro/Projects/Project_B/Project_B_Mistral.md',
      ),
    ).toBe('../Projects/Project_B/Project_B_Mistral.md');
    expect(relPath('/E/a', '/E/a/x.md')).toBe('x.md');
  });
});

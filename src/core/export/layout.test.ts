import {
  AUDIO_NOTE_DIR,
  exportDirOf,
  exportPaths,
  moveUnder,
  newNoteDir,
  oldNoteDir,
} from './layout';

const R = '/storage/emulated/0/EXPORT/SuperIndex';

describe('export layout', () => {
  it('names the folders of the root', () => {
    expect(exportPaths(R)).toEqual({
      root: R,
      full: `${R}/EXPORT_FULL`,
      notes: `${R}/EXPORT_FULL/Notes`,
      docs: `${R}/EXPORT_FULL/Documents`,
      changes: `${R}/EXPORT_CHANGES`,
    });
  });
  it('mirrors Note and Document under their plural names', () => {
    expect(exportDirOf(R, '/storage/emulated/0/Note/Pro/Clients/X.note')).toBe(
      `${R}/EXPORT_FULL/Notes/Pro/Clients`,
    );
    expect(exportDirOf(R, '/storage/emulated/0/Note/X.note')).toBe(
      `${R}/EXPORT_FULL/Notes`,
    );
    expect(exportDirOf(R, '/storage/emulated/0/Document/Livres/a.epub')).toBe(
      `${R}/EXPORT_FULL/Documents/Livres`,
    );
    expect(exportDirOf(R, `${AUDIO_NOTE_DIR}/2026-11-19_1427_Voxtral.md`)).toBe(
      `${R}/EXPORT_FULL/Notes/Audio`,
    );
  });
});

describe('the move from the old layout', () => {
  const OLD = '/storage/emulated/0/EXPORT/SuperNote_Export';
  it('finds the old folder and the new one of a note', () => {
    const n = '/storage/emulated/0/Note/Pro/Learning/Course1.note';
    expect(oldNoteDir(OLD, n)).toBe(`${OLD}/Pro/Learning/Course1`);
    expect(newNoteDir(R, n)).toBe(
      `${R}/EXPORT_FULL/Notes/Pro/Learning/Course1`,
    );
    expect(oldNoteDir(OLD, '/storage/emulated/0/Note/A.note')).toBe(`${OLD}/A`);
    expect(newNoteDir(R, '/storage/emulated/0/Document/Cours/B.note')).toBe(
      `${R}/EXPORT_FULL/Documents/Cours/B`,
    );
  });
  it('moves paths under a folder only', () => {
    expect(moveUnder(`${OLD}/A/pages`, `${OLD}/A`, `${R}/x/A`)).toBe(
      `${R}/x/A/pages`,
    );
    expect(moveUnder(`${OLD}/AB/pages`, `${OLD}/A`, `${R}/x/A`)).toBe(
      `${OLD}/AB/pages`,
    );
    expect(moveUnder(`${OLD}/A`, `${OLD}/A`, `${R}/x/A`)).toBe(`${R}/x/A`);
  });
});

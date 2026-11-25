import {plural} from './text';

describe('plural', () => {
  it('adds an s unless there is exactly one', () => {
    expect(plural(1, 'note')).toBe('1 note');
    expect(plural(0, 'note')).toBe('0 notes');
    expect(plural(12, 'file')).toBe('12 files');
  });
});

import {changeSet, changesMd, packageName, relTo} from './changes';

const F = '/storage/emulated/0/EXPORT';

describe('change packages', () => {
  it('names a package after the minute', () => {
    expect(packageName(new Date(2026, 10, 19, 9, 5))).toBe('2026-11-19_0905');
  });

  it('keeps paths inside the export folder only', () => {
    expect(relTo(F, `${F}/A/b.md`)).toBe('A/b.md');
    expect(relTo(F, '/storage/emulated/0/EXPORTX/b.md')).toBeNull();
  });

  it('lists written and deleted files', () => {
    const s = changeSet(
      F,
      [`${F}/N/N_Mistral.md`, `${F}/EXPORT_INDEX.md`],
      [`${F}/N/pages/N_p01.png`, `${F}/N/N_Mistral.md`],
      [{from: `${F}/N/pages/N_p1.png`, to: `${F}/N/pages/N_p001.png`}],
    );
    expect(s).toEqual({
      written: ['EXPORT_INDEX.md', 'N/N_Mistral.md', 'N/pages/N_p001.png'],
      deleted: ['N/pages/N_p01.png', 'N/pages/N_p1.png'],
    });
  });

  it('writes CHANGES.md', () => {
    const md = changesMd({
      when: new Date(2026, 10, 19, 9, 5),
      folder: 'EXPORT',
      what: 'Batch · 1 note',
      set: {written: ['A/a.md'], deleted: []},
    });
    expect(md).toContain('# Changes of 2026-11-19 09:05');
    expect(md).toContain('## Added or updated (1)\n\n- A/a.md');
    expect(md).toContain('## Deleted (0)\n\n(none)');
  });
});

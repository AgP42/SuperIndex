import {packageName} from './changes';

describe('package names', () => {
  it('names after the minute', () => {
    expect(packageName(new Date(2026, 10, 19, 9, 5))).toBe('2026-11-19_0905');
  });
});

describe('one change package, completed by every export (1.7)', () => {
  const {pendingFiles, pendingMd, applyBat, underBase} = require('./changes');
  const p = {
    runs: [
      {
        when: new Date(2026, 10, 25, 14, 2).getTime(),
        what: 'Do all',
        written: ['Notes/Pro/A/A_Mistral.md', 'Notes/Perso/B/B_Mistral.md'],
        deleted: [],
      },
      {
        when: new Date(2026, 10, 26, 9, 0).getTime(),
        what: 'Do all',
        written: ['Notes/Pro/C/C_Mistral.md'],
        deleted: ['Notes/Pro/A/A_Mistral.md', 'Notes/Pro/Old/x 100%.png'],
      },
    ],
  };

  it('keeps each file once, as its last change', () => {
    expect(pendingFiles(p)).toEqual({
      written: ['Notes/Perso/B/B_Mistral.md', 'Notes/Pro/C/C_Mistral.md'],
      deleted: ['Notes/Pro/A/A_Mistral.md', 'Notes/Pro/Old/x 100%.png'],
    });
    expect(
      underBase(['Notes/Pro/C/c.md', 'Notes/Perso/b.md'], 'Notes/Pro'),
    ).toEqual(['C/c.md']);
  });

  it('lists every export, newest first', () => {
    const md = pendingMd(p, 'Notes/Pro');
    expect(md).toContain(
      'Since 2026-11-25 14:02: 2 file(s) to copy, 2 to delete.',
    );
    expect(md.indexOf('2026-11-26 09:00')).toBeLessThan(
      md.indexOf('2026-11-25 14:02 ·'),
    );
  });

  it('writes a .bat for the PC folder only, files deleted one by one', () => {
    const bat = applyBat(
      p,
      'Notes/Pro',
      'C:\\Users\\me\\OneDrive - Co\\06-Notes & Transcripts',
    );
    expect(bat).toContain(
      'set "TARGET=C:\\Users\\me\\OneDrive - Co\\06-Notes & Transcripts"',
    );
    expect(bat).toContain('robocopy "%~dp0Notes\\Pro" "%TARGET%" /E');
    expect(bat).toContain('if errorlevel 8');
    expect(bat).toContain('del /f /q "%TARGET%\\A\\A_Mistral.md"');
    expect(bat).toContain('"%TARGET%\\Old\\x 100%%.png"'); // % doubled
    expect(bat).not.toContain('Perso');
    expect(bat).not.toMatch(/del [^\r\n]*\*/); // never a wildcard
    expect(bat.includes('\r\n')).toBe(true);
  });
});

describe('the .bat with the whole of EXPORT_FULL (1.7)', () => {
  const {applyBat} = require('./changes');
  it('copies Notes and Documents only, never the package files', () => {
    const bat = applyBat(
      {runs: [{when: 1, what: 'x', written: ['Notes/a.md'], deleted: []}]},
      '',
      'C:\\N',
    );
    expect(bat).toContain('robocopy "%~dp0Notes" "%TARGET%\\Notes" /E');
    expect(bat).toContain('robocopy "%~dp0Documents" "%TARGET%\\Documents" /E');
    expect(bat).not.toMatch(/robocopy "%~dp0"/);
  });
});

describe('CHECK_PC_COPY.bat (1.9)', () => {
  const {checkBat} = require('./changes');
  it('checks the chosen folder against the PC copy, quoted for PowerShell', () => {
    const b = checkBat(
      'Notes/Pro',
      "C:\\Users\\me\\OneDrive - Co\\06-Notes & it's",
    );
    expect(b.startsWith('<# :')).toBe(true);
    expect(b).toContain("$src = Join-Path $env:HERE 'Notes\\Pro'");
    expect(b).toContain(
      "$dst = 'C:\\Users\\me\\OneDrive - Co\\06-Notes & it''s'",
    );
    expect(b).toContain('Get-FileHash');
    expect(b).toContain('-ErrorVariable +script:ge');
    expect(b).not.toContain('[IO.File]');
    expect(checkBat('', 'C:\\X')).toContain('$src = $env:HERE');
    expect(b).toContain("StartsWith($dst + '\\')");
    expect(b.includes('\r\n')).toBe(true);
  });
});

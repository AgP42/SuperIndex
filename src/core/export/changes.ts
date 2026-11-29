// Pure: the change package (v0.15.0; 1.7: one package, completed by every
// export): what EXPORT_CHANGES holds, its CHANGES.md and APPLY_CHANGES.bat.
import {pad2} from './naming';

// 2026-11-19 09:15 → '2026-11-19_0915'
export const packageName = (d: Date): string =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}_${pad2(
    d.getHours(),
  )}${pad2(d.getMinutes())}`;

// ---- 1.7: one change package, completed by every export -------------------
//
// EXPORT_CHANGES/ holds what changed since the user last took it to the PC
// (and emptied it): the files, in EXPORT_FULL's tree (Notes/…, Documents/…),
// CHANGES.md (one section per export, newest first) and APPLY_CHANGES.bat.
// Its memory is EXPORT_CHANGES/.pending.json: gone with the folder.

// One export's changes, relative to EXPORT_FULL ("Notes/Pro/X/X_Mistral.md").
export type PendingRun = {
  when: number;
  until?: number; // 1.7.1: the last save merged into it
  what: string;
  written: string[];
  deleted: string[];
};
export type Pending = {runs: PendingRun[]};

export const PENDING_NAME = '.pending.json';
export const CHANGES_NAME = 'CHANGES.md';
export const BAT_NAME = 'APPLY_CHANGES.bat';

// The package now: the files it holds, and those to delete from the copy.
// A file written then deleted (or the other way round) counts once, as its
// last change.
export const pendingFiles = (
  p: Pending,
): {written: string[]; deleted: string[]} => {
  const last = new Map<string, 'w' | 'd'>();
  for (const r of p.runs) {
    r.written.forEach(f => last.set(f, 'w'));
    r.deleted.forEach(f => last.set(f, 'd'));
  }
  const of = (k: 'w' | 'd'): string[] =>
    [...last]
      .filter(([, v]) => v === k)
      .map(([f]) => f)
      .sort((a, b) => a.localeCompare(b));
  return {written: of('w'), deleted: of('d')};
};

const stampOf = (ms: number): string => {
  const d = new Date(ms);
  return `${packageName(d).slice(0, 10)} ${pad2(d.getHours())}:${pad2(
    d.getMinutes(),
  )}`;
};

// base: the folder copied to the PC, inside EXPORT_FULL ('' = all of it).
export const pendingMd = (p: Pending, base: string): string => {
  const {written, deleted} = pendingFiles(p);
  const first = p.runs[0]?.when;
  const out = [
    '# Changes waiting for the PC',
    '',
    first !== undefined
      ? `Since ${stampOf(first)}: ${written.length} file(s) to copy, ${
          deleted.length
        } to delete.`
      : 'Nothing yet.',
    '',
    `On the PC, run ${BAT_NAME} (next to this file): it applies them to the copy of ${
      base === '' ? 'EXPORT_FULL' : base
    }, then offers to empty this package. Then delete or empty EXPORT_CHANGES on the tablet: the next export starts a new one.`,
    '',
  ];
  for (const r of [...p.runs].reverse()) {
    out.push(`## ${stampOf(r.when)} · ${r.what}`, '');
    out.push(
      ...(r.written.length > 0
        ? r.written.map(f => `- ${f}`)
        : ['- (nothing added or updated)']),
    );
    if (r.deleted.length > 0) {
      out.push('', 'Deleted:', '', ...r.deleted.map(f => `- ${f}`));
    }
    out.push('');
  }
  return out.join('\n');
};

// A path as a batch file line takes it: backslashes, and % doubled.
const win = (p: string): string => p.replace(/\//g, '\\').replace(/%/g, '%%');

// The paths under base, relative to it.
export const underBase = (files: readonly string[], base: string): string[] =>
  base === ''
    ? [...files]
    : files
        .filter(f => f.startsWith(`${base}/`))
        .map(f => f.slice(base.length + 1));

// APPLY_CHANGES.bat: on the PC, applies the package next to it to the copy
// of `base` at `target` (a Windows path, set once in the plugin). Deletes
// one file at a time, never with a wildcard, never outside the target.
// "APPLY_CHANGES.bat test" shows what it would do.
export const applyBat = (p: Pending, base: string, target: string): string => {
  const {written, deleted} = pendingFiles(p);
  const copy = underBase(written, base);
  const del = underBase(deleted, base);
  // what is copied: the chosen folder of the package (never its own files:
  // CHANGES.md, the .bat, its memory), to the target (no trailing "\\"
  // before a quote: robocopy would read it as a quote)
  const copies: Array<[string, string]> =
    base === ''
      ? [
          ['%~dp0Notes', '%TARGET%\\Notes'],
          ['%~dp0Documents', '%TARGET%\\Documents'],
        ]
      : [[`%~dp0${win(base)}`, '%TARGET%']];
  const lines = [
    '@echo off',
    'chcp 65001 >nul',
    'setlocal',
    `rem SuperIndex: applies this change package to the PC copy of ${
      base === '' ? 'EXPORT_FULL' : base
    }.`,
    `rem Changes since ${
      p.runs[0] !== undefined ? stampOf(p.runs[0].when) : '-'
    }. "${BAT_NAME} test" shows what it would do, without doing it.`,
    `set "TARGET=${target.replace(/%/g, '%%')}"`,
    'set "DO="',
    'if /i "%~1"=="test" set "DO=echo"',
    'if "%TARGET%"=="" (echo Set TARGET at the top of this file, or in the plugin. & pause & exit /b 1)',
    'if not exist "%TARGET%\\" (echo Folder not found: "%TARGET%" & pause & exit /b 1)',
    `echo ${copy.length} file(s) to copy, ${del.length} to delete, into "%TARGET%"`,
    'if /i not "%~1"=="test" (',
    '  choice /c YN /m "Apply them"',
    '  if errorlevel 2 exit /b 0',
    ')',
    ...del.map(
      f =>
        `if exist "%TARGET%\\${win(f)}" %DO% del /f /q "%TARGET%\\${win(f)}"`,
    ),
    // robocopy: 8 and more is a failure; then the package is kept
    ...(copy.length > 0
      ? copies.flatMap(([from, to]) => [
          `if exist "${from}\\" %DO% robocopy "${from}" "${to}" /E /NJH /NJS /NDL /NP`,
          'if errorlevel 8 (echo The copy FAILED: nothing is emptied. & pause & exit /b 1)',
        ])
      : []),
    'if exist "%~dp0README_COPILOT.md" %DO% copy /y "%~dp0README_COPILOT.md" "%TARGET%\\"',
    'if exist "%~dp0EXPORT_INDEX.md" %DO% copy /y "%~dp0EXPORT_INDEX.md" "%TARGET%\\"',
    'echo Done.',
    'if /i "%~1"=="test" (pause & exit /b 0)',
    'choice /c YN /m "Empty this change package now"',
    'if errorlevel 2 (pause & exit /b 0)',
    'for %%D in (Notes Documents) do if exist "%~dp0%%D\\" rd /s /q "%~dp0%%D"',
    `for %%F in (${CHANGES_NAME} README_COPILOT.md EXPORT_INDEX.md ${PENDING_NAME}) do if exist "%~dp0%%F" del /f /q "%~dp0%%F"`,
    'echo Emptied.',
    'pause',
  ];
  return `${lines.join('\r\n')}\r\n`;
};

// ---- 1.9: CHECK_PC_COPY.bat, to look for drift now and then ----------------
//
// In EXPORT_FULL. Copied to the PC with the folder it checks (e.g.
// Notes/Pro next to it), it compares that folder with the PC copy, file by
// file (size, then SHA-256), lists what is missing, different or only on the
// PC, and offers to copy the first two and delete the third, never outside
// the PC copy. A batch file that runs the PowerShell below it (the batch
// part is a PowerShell comment): batch alone cannot compare contents.
export const CHECK_BAT_NAME = 'CHECK_PC_COPY.bat';

const psQuote = (s: string): string => `'${s.replace(/'/g, "''")}'`;

// The script (the batch part first, the PowerShell under it).
const CHECK_PS =
  "<# : batch part, a PowerShell comment\n@echo off\nchcp 65001 >nul\nset \"SELF=%~f0\"\nset \"HERE=%~dp0\"\npowershell -NoProfile -ExecutionPolicy Bypass -Command \"iex (Get-Content -LiteralPath $env:SELF -Raw -Encoding UTF8)\"\npause\nexit /b\n#>\n# SuperIndex: compares the folder next to this file with the PC copy.\n__SRC__\n$dst = __DST__\nif ($dst -eq '') { 'Set the PC folder in the plugin (PC Pro & Copilot), then export again.'; return }\nif (-not (Test-Path -LiteralPath $src)) { \"Not found next to this file: $src (copy it here from the tablet).\"; return }\nif (-not (Test-Path -LiteralPath $dst)) { \"PC folder not found: $dst\"; return }\n$src = (Resolve-Path -LiteralPath $src).Path.TrimEnd('\\')\n$dst = (Resolve-Path -LiteralPath $dst).Path.TrimEnd('\\')\n# the PC copy's own guides, and this script, are not compared\n$skip = @('README_COPILOT.md', 'EXPORT_INDEX.md', 'CHECK_PC_COPY.bat')\n$ge = @()\nfunction Files($root) {\n  $h = @{}\n  Get-ChildItem -LiteralPath $root -Recurse -File -ErrorAction SilentlyContinue -ErrorVariable +script:ge | ForEach-Object {\n    $r = $_.FullName.Substring($root.Length).TrimStart('\\')\n    if ($skip -notcontains $r) { $h[$r] = $_ }\n  }\n  $h\n}\n\"Reading $src and $dst ...\"\n$s = Files $src\n$d = Files $dst\n# a folder or file that could not be read (a path too long, no access):\n# nothing is offered, or its files would look missing or extra\nif ($ge.Count -gt 0) { 'Some files could not be read: nothing is changed.'; $ge | Select-Object -First 20 | ForEach-Object { '  ' + $_.TargetObject }; return }\n# a hash that fails (a file in use, a download that fails) counts as different\nfunction Hash($f) { try { (Get-FileHash -LiteralPath $f -ErrorAction Stop).Hash } catch { [guid]::NewGuid().ToString() } }\n'(A file OneDrive keeps online only is downloaded to be compared.)'\n$missing = @($s.Keys | Where-Object { -not $d.ContainsKey($_) } | Sort-Object)\n$extra = @($d.Keys | Where-Object { -not $s.ContainsKey($_) } | Sort-Object)\n$diff = @($s.Keys | Where-Object { $d.ContainsKey($_) } | Where-Object {\n  $s[$_].Length -ne $d[$_].Length -or (Hash $s[$_].FullName) -ne (Hash $d[$_].FullName)\n} | Sort-Object)\n\"{0} files checked: {1} missing on the PC, {2} different, {3} only on the PC.\" -f $s.Count, $missing.Count, $diff.Count, $extra.Count\nfunction Show($t, $l) { if ($l.Count -gt 0) { ''; $t; $l | Select-Object -First 60 | ForEach-Object { '  ' + $_ }; if ($l.Count -gt 60) { '  ...' } } }\nShow 'Missing on the PC:' $missing\nShow 'Different:' $diff\nShow 'Only on the PC:' $extra\n$copy = @($missing + $diff)\nif ($copy.Count -gt 0 -and (Read-Host ('Copy the {0} missing or different files to the PC? (y/n)' -f $copy.Count)) -eq 'y') {\n  foreach ($r in $copy) {\n    $to = Join-Path $dst $r\n    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $to) | Out-Null\n    Copy-Item -LiteralPath $s[$r].FullName -Destination $to -Force\n  }\n  'Copied.'\n}\nif ($extra.Count -gt 0 -and (Read-Host ('Delete the {0} files only on the PC? (y/n)' -f $extra.Count)) -eq 'y') {\n  foreach ($r in $extra) {\n    $f = $d[$r].FullName\n    # never outside the PC copy\n    if ($f.StartsWith($dst + '\\')) { Remove-Item -LiteralPath $f -Force }\n  }\n  'Deleted.'\n}\nif ($copy.Count + $extra.Count -eq 0) { 'The PC copy is identical.' }";

export const checkBat = (base: string, target: string): string => {
  const sub = base === '' ? '' : base.replace(/\//g, '\\');
  return CHECK_PS.replace(
    '__SRC__',
    sub === ''
      ? '$src = $env:HERE'
      : `$src = Join-Path $env:HERE ${psQuote(sub)}`,
  )
    .replace('__DST__', () => psQuote(target))
    .split('\n')
    .join('\r\n')
    .concat('\r\n');
};

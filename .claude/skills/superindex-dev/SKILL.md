---
name: superindex-dev
description: How to work on SuperIndex, the Supernote Manta plugin in this repo (Mistral transcripts of .note files, Voxtral audio, search, SD card and kDrive backups). Load before changing, building, testing or deploying it, or before reading its log on the tablet.
---

# SuperIndex — taking over the work

SuperIndex is a React Native plugin (sn-plugin-lib) for the Supernote Manta,
written by and for one user (AgP42). It replaced the older SuperExport plugin.
Read `README.md` for what it does and the latest `spec/SPEC-1.x.md` for the
current decisions (1.6: Do all and recordings; 1.7 and 1.8 are planned
there). The older specs (`spec/SPEC-1.x.md`, `spec/superexport/`) explain
how it got there. The specs are written in French and the code in English.

## Talking with the user

- They write in French, informally; answer in French, short, outcome first.
- They test every build on their own tablet and send back what they saw.
  Often they just say "lis le journal": read the plugin's log over MTP (see below).
- They are not a developer at heart: avoid jargon, explain what changes for them.

## Rules that must not be broken

Each comes from a past incident.

1. **Keys and personal data.** The Mistral keys and the kDrive app password
   live only in the plugin's private dir. Never write them to the export,
   a backup, the log or the repo. No personal note names, device serials or
   card IDs in the repo.
2. **Excluded notes are totally excluded**: never read, never sent to
   Mistral, never written to the export. Only their names stay in Search.
   They ARE in the SD card and kDrive backups (complete by decision).
3. **Never pay Mistral twice for the same page.** A page key is
   `PAGEID@rev`, where `rev` is the page's address in the append-only .note.
   The tablet's own save moves the open page to a new address with the same
   ink. 1.4.1 handles this (`previousImage` in `src/core/export/pngPlan.ts`
   plus the native `sameFiles`): the cache entry is re-keyed, not re-sent.
   Never delete the old cache entry. After a Stop, that would cause a paid re-send.
4. **Long operations.** A *Check* never copies anything. Every long operation
   has a Stop. A missing backup folder is refused, never silently recreated
   (it would trigger a full re-copy).
5. **Backups never delete.** What the tablet no longer has goes to a dated
   `_Deleted/` bin inside the backup (`src/core/export/cleanPlan.ts`). The
   plugin only moves files it copied itself (its memory: `sdcopy.json`,
   `kdrive-copy.json`). A clean-up of more than 20 % of the backup is refused.
6. **Files the user edits on the device** (`prompt.md`, `glossary.txt`…):
   re-read and merge before overwriting.
7. **Ask before deleting any user file**, on the PC or the tablet. Never
   `rm -rf *` after a `cd`.
8. **Git: commit or push only when the user asks.**

## Method (since the 1.3.x regressions)

- One version = one build. Before building, have an **independent review**
  of the diff (a subagent with fresh context), fix what it finds, re-review
  if the fix is not trivial.
- Tests go in the existing jest setup, few and targeted. Do not add a new
  test framework or environment.
- Every change gets a short section in `spec/SPEC-1.4.md` (or a new
  `SPEC-1.5.md`), in French, saying what changed and why.
- Planned refactors, **each only with the user's go**: one module for
  the state files; one backup engine for the SD card and kDrive; split
  `src/native/exportJob.ts` and `App.tsx`.

## Layout

- `App.tsx`: the full-screen settings (1.8: six categories in a native-style
  rail, `CATS`, each showing its pages with `pageBody`). `Panel.tsx`: the floating
  window, opened by two toolbar buttons (index.js): "Do all" (Export tab,
  `src/ui/export/ExportHub.tsx`) and "Search" (keyboard ready).
- `src/core/`: pure logic, unit tested next to each file (`*.test.ts`).
  - `export/`: what to redo (`changes`, `pngPlan`), naming, the index for Copilot, the SD and clean-up plans;
  - `mistral/`: the HTTP client, the key ring, the rate governor and the transcription;
  - `audio/`: Voxtral, WAV;
  - `notefile/`: reading the .note footer and the tablet's own recognition;
  - `search/`, `kdrive/` (WebDAV).
- `src/native/`: everything that touches the device.
  - `exportJob.ts`: the "Do all" pipeline;
  - `afterExport.ts`: the cache backup, then the SD copy, then the kDrive upload;
  - `sdCopy.ts`, `kdriveCopy.ts`, `settings.ts`, `fs.ts`, `journal.ts`/`exportLog.ts` (the log).
- `src/native/testing/fakeDevice.ts` is an in-memory fake of the native module and the plugin dir.
  The tests in `src/native/__tests__/` run the real file code on it. When you add a native method, add it to the fake too.
- `src/native/overlayModule.ts` types the Kotlin module
  `android/app/src/main/java/com/superindex/SuperIndexOverlayModule.kt`.
  It handles file I/O, tree walks, file comparison and storage volumes, on a background `ioPool`.
- `src/ui/`: the search view, the Markdown reader, the export hub, the audio tab.

## Do all (since 1.6)

`exportJob.ts` runs, in this order: the recordings copied from the mic
(`prepareRecordings`, the mic can be unplugged), the notes, the recordings
transcribed (`transcribeRecordings`: links followed by PAGEID, then Voxtral,
link by itself, topics), the change package, the backups. Every step is
listed from the start (`JobState.batch/audio/pkg/backup` rows). A recording
waiting for the user has an `AudioState.checks` reason (several, none,
lost, loop). Voxtral loops are cut and the rest heard again (`findLoop`,
native `cutAdts`). A transcript is deleted from the reader
(`deleteTranscript`: for good, or to transcribe again).

## Change package and PC copy (since 1.7)

`changePackage.ts`: ONE `EXPORT_CHANGES/`, completed by every export
(`addToPackage`), its memory `.pending.json`; `core/export/changes.ts`
builds `CHANGES.md` and `APPLY_CHANGES.bat` (settings `pcRoot`, `pcFolder`).
A change made outside an export (reader correction or deletion, a
recording's copy moved) goes in with `addToPackage`/`packageDeleted`; during
an export (`inPackageRun()`) through `noteChanges`. A recording's export copy
sits next to its linked note (`audioExportCopy`, `AudioState.copies`).
Reader corrections: `src/native/edits.ts`.

## Dates, marks, drift check (1.9 to 1.11)

- `src/core/util/pageDate.ts`: a page's creation time is in its id
  (`P` + yyyyMMddHHmmss, local); `d:` in Search (`core/search/query.ts`) and
  the "Page created" line of the notes' .md use it. Ranges are calendar days
  (clock changes).
- `composeMistralMd` writes each page's image as an Obsidian embed (after an
  empty `<!-- source-image: -->`), then one marks line (date, ⭐, keywords from
  the `.note` snapshot). `mdBuild` brings older files to this form; the reader
  and corrections treat these lines as hidden (never edited, never cached).
- 1.11.1: `mdRebuild` adds the marks line to already exported notes from the
  `.note` snapshot (`withMarks`), skipped when `page_count` differs from the
  snapshot; `isBlank` ignores the marks line.
- `checkBat` (`core/export/changes.ts`) writes `EXPORT_FULL/CHECK_PC_COPY.bat`,
  a batch/PowerShell polyglot comparing the PC copy by SHA-256.

## Titles, changes, links (1.12)

- Native `noteDetails(path)` (Kotlin): FILE_ID, footer `TITLE_<page4>…` (level,
  rect, the tablet's words inside it) and `LINKO_<page4>…` (type 0 page, 1 note,
  4 web; `LINKFILEID`, target `PAGEID`, `OBJPAGE`, base64 `LINKFILE`/`SHOWTEXT`).
  `noteFileIds(paths)` reads FILE_IDs from headers (never of a private note).
- `core/notefile/pageInfo.ts` `withPageInfo(md, info)` is the one place that
  writes a page's heading title, marks line, `> Links:` line and `^pN` block id;
  idempotent; used by the export (after `composeMistralMd`) and by Rebuild.
- "Last modified" = transcript cache entry `mod` (set when Mistral reads a page
  that had an older ink, `hadOtherInk`; kept on re-key). The iink zip dates are
  NOT used: the tablet resets them on every save of the open note.
- `native/noteDetails.ts`: link targets by FILE_ID (stored paths can point at the
  SD backup), `links.json` (note → its FILE_ID and targets); after a run,
  `refreshNotes` rewrites the notes linking to the notes exported.

- 1.12.3: `s.mdStyle` ('standard' default | 'obsidian'): `withPageInfo(md, info, style)`
  converts any page image form (`IMAGE_LINE_RE`, `imagePathOf`) and writes `<a id="pN">`
  + `<img>` + relative links (`relPath`) or Obsidian's. A recording's transcript is
  `.txt` on the tablet (`core/export/tabletText.ts`), `.md` in the export;
  `readAudioMarkdown` reads the export copy (reader, edits, Rebuild).

## Checks (all must pass before a build)

```bash
npx tsc --noEmit -p .
npx eslint src App.tsx Panel.tsx index.js
npx jest
npx prettier --write <changed files>
```

## Version bump (three places, all together)

- `package.json`: `version`.
- `PluginConfig.json`: `versionName`, and `versionCode` + 1.
- `android/app/build.gradle`: `versionName`, and `versionCode` + 1.
  This code is not the same number as the one in PluginConfig.

## Build and deploy

```bash
JAVA_HOME=<JDK 21> ANDROID_HOME=~/Android/Sdk bash buildPlugin.sh
cp build/outputs/SuperIndex.snplg SuperIndex-x.y.z.snplg
```

The tablet is reached over MTP via gvfs (no adb available):

```bash
MTP=$(ls -d /run/user/$(id -u)/gvfs/mtp:host=Supernote_* | head -1)
# internal: "$MTP/Internal shared storage/"   SD card: "$MTP/SD_Card/"
gio remove "$MTP/Internal shared storage/MyStyle/SuperIndex-x.y.z.snplg" 2>/dev/null
gio copy SuperIndex-x.y.z.snplg "$MTP/Internal shared storage/MyStyle/"
```

- `gio copy` has no overwrite flag, so remove the target first.
- To rename on the device, use `gio rename`: it is instant, unlike a copy.
- After each build, delete the older `SuperIndex-*.snplg` files in the repo root and in `MyStyle/`.
  Never touch other plugins' packages there.
- The user installs the new package from the tablet. Right after an upgrade, "not compatible" can show up: wait, then reopen the plugin.

## Reading the tablet's state

- **Plugin log:** `Internal shared storage/MyStyle/Plugins/SuperIndex/SuperIndex-log.txt`.
  One block per run. Check the PNG line ("N unchanged, N renamed, N rendered"),
  the Mistral line ("N pages sent, N unchanged (N only saved again by the tablet)")
  and the backup lines (SD copy, kDrive, clean-up to the bin).
- **SD copy memory:** `MyStyle/Plugins/SuperIndex/backup/copies/sdcopy.json`.
- **SD backup:** in a folder set in Settings. A leading dot (e.g. `.Supernote-Backup`) hides it from the tablet's file manager (allowed since 1.4.2).
- **Export:** `EXPORT/EXPORT_FULL/` holds the current transcripts and pages, with
  `EXPORT_INDEX.md` for Copilot. `EXPORT/EXPORT_CHANGES/` is a transit folder and is excluded from the backups by design.

## Decisions to keep

- The SD card and kDrive backups are COMPLETE: private (excluded) notes are
  backed up too. "Excluded" means never read, never sent to Mistral, never
  written to the export or the PC copy — not left out of the backups
  (the user, 2026-11-26).

## Open questions with the user

- Should the kDrive backup folder get a dot name too? It does not need one.

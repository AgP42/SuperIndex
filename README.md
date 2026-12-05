# SuperIndex

A Supernote plugin that turns your handwritten notes into text you can search on the
tablet and read on a PC, and backs them up. It replaced SuperExport.

- **Export.** One button, **Do all**. Each changed note gets:
  - a clean transcript by Mistral (`<Note>_Mistral.md`, ready for Microsoft Copilot);
  - its pages as PNG images.

  Recordings (a DJI Mic plugged in, or a folder) are transcribed by Mistral Voxtral.
- **Private notes.** Notes and folders you untick are never read, never sent to
  Mistral and never written to the export folder. Only their names stay in Search.
- **Search.** Every transcript (notes and recordings), the tablet's own reading of the
  pages, the text of the PDF and EPUB documents read by earlier versions, and the names
  of every folder and file. A result opens in a built-in reader, at the page found.
- **Backup.** The plugin's memory, then your folders, to an SD card and to a kDrive
  (Infomaniak).

Only changed pages are redone, and no page is sent to Mistral twice.

The internet is used only for the Mistral transcript and for kDrive, and only if you turn
them on.

## The floating window

Two toolbar buttons open one floating window above the note: **Export all** (the
Export tab) and **Search** (keyboard ready). You can move it, resize it from its
bottom-right corner ◢, put it full screen with ⛶ (❐ to come back), and keep turning
pages underneath.

- **Export:** the notes and recordings to do, by name, then **▶ Do all** with what it
  can cost at most. Do all copies the recordings from the mic first (the mic can then
  be unplugged), exports the notes, transcribes the recordings, writes the change
  package, then runs the backups. Every step is listed from the start; **Stop** stops
  after the page, part or file in progress. At the end, a report (one line per
  subject) and **OK - Close**.
- **Recordings ›:** what waits for you (several notes stamped near a recording, none,
  a linked page not found, Voxtral repeating itself), the new ones (Ignore), and the
  transcribed ones (tap to read).
- **Search:** in the transcripts and the tablet's reading of the pages, grouped by
  note, and in the names of every folder and file of Note and Document.
  **By date:** the 📅 shortcuts (Today, Yesterday, 7 days, 30 days) or `d:2026-11-21`,
  `d:21/11`, `d:2026-11`, `d:2026-11-01..2026-11-15`, `d:week`… list the pages created
  then; add words to narrow (`d:week budget`). The tablet stamps every page with its
  creation time, old pages too; a recording is dated by its start.

  A result opens the **reader**: the transcript at the page found, the words searched
  in bold. ▲ ▼ turn a screen; ☰ lists the headings; **Open p. N** opens the note
  itself. ⧉ copies a section or the whole file, and corrects: **Correct this section**
  (a page of a note's transcript, or a passage of a recording), **Speakers** (rename
  them everywhere), **Delete this transcript…** (a recording: for good, or to
  transcribe again). A correction is the same everywhere (the plugin, the tablet, the
  export, the PC through the change package) and is never rebuilt over.

## What an export writes

One root folder, `EXPORT/SuperIndex/` by default (Settings → Export & backups):

```
SuperIndex/
  EXPORT_FULL/
    EXPORT_INDEX.md                index of every notebook, document and recording
    README_COPILOT.md              how the folder is organised, for an AI assistant
    Notes/                         mirrors Note/ on the tablet
      Pro/Meeting/
        Meeting_Mistral.md         transcript: front matter, then "## Page N" sections
        Meeting_2026-11-25_1430_Voxtral.md   a recording linked to this note
        pages/Meeting_p001.png     one image per page
      Audio/
        2026-11-19_1427_Voxtral.md a recording linked to no note
    Documents/                     the PDF and EPUB texts made up to 1.3 (kept, no longer updated)
  EXPORT_CHANGES/                  what changed since you last took it to the PC
    CHANGES.md  APPLY_CHANGES.bat  README_COPILOT.md  EXPORT_INDEX.md
    Notes/…                        only the files that changed
```

- **Recordings:** a recording is linked by itself to the handwritten page stamped
  within 15 minutes of its start (when there is only one), and the link follows that
  page if it moves to another note. Its transcript is written to `Note/Audio/` on the
  tablet; the export keeps a copy next to the linked note (else in `Notes/Audio/`).
  Mistral names the speakers from the note; rename them in the reader.
- **Documents** (PDF, EPUB) are no longer read since 1.4: the texts made by earlier
  versions stay in `EXPORT_FULL/Documents/` and in Search.
- **File names never change.** Each export replaces the previous version.
- **Mistral:** each page is sent once to the model you choose, with the tablet's own
  reading as a hint and your glossary; unchanged pages are reused. Up to 3 named
  Mistral API keys (Settings → Accounts), kept inside the plugin only.
- **The tablet's reading.** At each export the tablet reads every changed page of the
  notes exported (an excluded note is never read), at most 5 minutes per export.
- **Each page in the notes' .md** starts with its image, as Obsidian embeds it
  (`![[pages/Meeting_p001.png|400]]`: shown small, a tap opens it), then a line with
  its creation date, its star and its keywords from the tablet
  (`> Page created 2026-11-21 14:20 · ⭐ Starred page · Keywords: budget`); the header
  lists `starred_pages` and `keywords`.
- **Titles, changes and links (1.12).** A page you gave a title on the tablet is
  `## Page 7 - <title>` (Mistral's reading of it). Its marks line adds
  `Last modified <date>`: the Export all that saw the page's ink change (the tablet's
  own recognition dates are not used: it resets them when it saves a page again). A
  `> Links:` line turns the links drawn on the page into Obsidian links: a note
  `[[Project_B_Mistral|Project_B]]`, a page `[[Project_B_Mistral#^p24|Project_B, page 24]]`
  (`^p24` marks page 24 at the end of its image line), a page of the same note, a web
  address. The target is found by its note id, so a moved or renamed note keeps its
  links; the notes linking to a note are rewritten when it is exported again. Search
  `d:` also finds the pages changed that day.
- **Markdown for any reader (1.12.3).** By default the notes' .md use standard Markdown:
  `<img src="pages/…png" width="400">`, relative links `[Project_B, page 24](<…/Project_B_Mistral.md#p24>)`
  to `<a id="p24"></a>` marks. Read them in VS Code (Ctrl+Shift+V). Settings → Page layout
  (.md) → Markdown for: Obsidian brings back its own form (Rebuild converts).
- **Recordings on the tablet as .txt (1.12.3).** `Note/Audio/*_Voxtral.txt` is plain text the
  tablet opens; the export keeps the `.md`.
  Notes exported before 1.10 get this line without Mistral: Settings → Page layout (.md)
  → **Rebuild every .md of the notes** (it reads each `.note`; a note whose page count
  changed since its export is left for its next export).
- **The change package:** every export completes `EXPORT_CHANGES/`. On the PC, run
  `APPLY_CHANGES.bat` (`APPLY_CHANGES.bat test` first shows what it would do): it
  deletes and copies the changes into your PC copy of the folder you chose (e.g.
  `Notes/Pro`, Settings → PC Pro & Copilot), never anything outside it. Then delete or
  empty `EXPORT_CHANGES` on the tablet. It is never copied to the SD card or kDrive.
- **Checking the PC copy, now and then:** `EXPORT_FULL/CHECK_PC_COPY.bat` (with your
  PC settings in it). Copy it to a local folder on the PC with the folder it checks
  (e.g. `Notes\Pro`), run it: it compares every file (size, then SHA-256) with the PC
  copy, lists what is missing, different or only on the PC, and offers to copy and to
  delete, never outside the PC copy. It runs PowerShell (a batch file alone cannot
  compare contents).
- **A journal** (`SuperIndex-log.txt` in `MyStyle/Plugins/SuperIndex/`) records each
  step with its duration. Read it over USB when something is slow or fails.

## Settings

Six categories, in a rail on the left (as the tablet's own settings):

- **Notes:** which notes (unticked = private, never read), page images, the Mistral
  transcript (model, glossary, instructions).
- **Recordings:** where they are (the DJI Mic, folders), the .aac kept, Voxtral (model,
  language, speakers, glossary).
- **Page layout (.md):** header fields, line breaks, introduction, blank pages, image
  links, templates, the recordings' headings (time, speaker, topics); Show 1 example,
  Rebuild every .md.
- **Export & backups:** the export folder and its clean-up, the plugin cache, the SD
  card, kDrive, the folders backed up, Check and the bins.
- **PC Pro & Copilot:** the change package, the folder copied to the PC and its Windows
  path, the README for Copilot.
- **Accounts:** the Mistral keys, the kDrive account, the text size.

## Backup

Settings → **Export & backups**, in four parts: Plugin cache backup, SD card backup, kDrive
backup, Choose folders to backup. Each one runs after every export when it is ticked
(the plugin cache backup is ticked by default), in this order:

1. **Cache backup.** The plugin's memory goes to `MyStyle/Plugins/SuperIndex/backup/`:
   every page Mistral transcribed, the tablet's reading of every page, the list of
   exported files, the settings, and what the SD card and kDrive copies already hold.
   It also holds the recordings' text and the documents' text made up to 1.3.
   With **Import backup**, you can remove the plugin, install it again and get everything
   back. The Mistral keys and the kDrive password are never included.

   After a reinstall the plugin sees its backup: it restores your settings, asks you to
   check them (**They are right**, at the top of every Settings category) and to import the
   backup, and until then it exports and copies nothing. A backup belongs to the install
   that made it: a new install cannot overwrite it before importing it.
2. **SD card copy.** The folders you tick go to `<SD card>/<folder>/` (its name is set
   at the top of the SD card part), with the same tree. **Check the card** only counts
   what is missing, then **Copy the N** copies it; **Stop** stops.
3. **kDrive upload.** The same folders go to `<your kDrive>/<folder>/` (name set at the
   top of the kDrive part) over
   WebDAV, with an Infomaniak application password (Settings → Accounts). **Test** checks every operation and
   writes `MyStyle/Plugins/SuperIndex/kdrive-test.log` (never the password).

On the SD card and on kDrive, only new and modified files are copied and nothing is
deleted by a backup. The export always succeeds, even when a backup fails; the next run
catches up.

**Clean up** (SD card and kDrive): a file deleted, renamed or moved on the tablet, or in
a folder you left out of the backups, keeps its old copy in the backup. After each copy
(ticked by default) those copies go to a bin, `<backup>/_Deleted/<date>/`, same tree.
By hand, **Check** lists them (nothing moves) and **Move to the bin** moves them.
**Empty the bin** deletes them for good, by hand only. A clean-up that would touch more
than a fifth of the backup is never automatic, and asks twice by hand.

## Install

1. Build the `.snplg` (see below), and copy it to `MyStyle/` on the device.
2. On the device, go to **Settings → Apps → Plugins → Add Plugin** and pick the file.
3. Open a notebook. The **Export & Search** button is in the toolbar.

On first use, the plugin asks for file access. It asks for internet access the first
time Mistral or kDrive is used.

Built with `sn-plugin-lib` 0.1.65 and used on a Manta.

## Limits

- Mistral and kDrive need Wi-Fi. A hotel network with a login portal can cut long
  uploads.

## Build

```bash
npm install
npx tsc --noEmit && npx jest   # type check and tests
./buildPlugin.sh               # → build/outputs/SuperIndex.snplg (needs a JDK 17+)
```

`spec/` holds the specification (in French); `spec/superexport/` the specs of SuperExport.

## License

MIT, see [LICENSE](LICENSE).

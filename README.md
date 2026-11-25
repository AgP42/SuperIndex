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

The toolbar button **Export & Search** opens a floating window above the note. You can
move it, resize it from its bottom-right corner ◢, put it full screen with ⛶ (❐ to come
back), and keep turning pages underneath.

- **Export:** what changed since the last export, then **Do all**, with
  its progress and the backups that follow. One line per note, recording and backup;
  under them the time spent on the current step and, once its pace is known, the time
  left. **Stop** stops after the page, part or file in progress. At the end, one line
  per subject with OK or Warning.
- **Search:**
  - in the transcripts and in the tablet's reading of the pages, grouped by note;
  - in the names of every folder and file of Note and Document.

  Touching a text result opens the **reader**: the transcript at the page found, the
  words searched in bold. ▲ ▼ turn a screen; ☰ lists the headings to jump to;
  **Open p. N** opens the note itself. ⧉ copies the section at the top of the screen
  (a page, a chapter, a time) or the whole file (paste it with a long press). A `.md`
  or `.txt` file found by name opens in the reader too (the tablet cannot open them).

## What an export writes

One root folder, `EXPORT/SuperIndex/` by default (Settings → Export folder):

```
SuperIndex/
  EXPORT_INDEX.md                  index of every notebook, document and recording
  README_COPILOT.md                how the folder is organised, for an AI assistant
  EXPORT_FULL/
    Notes/                         mirrors Note/ on the tablet
      Pro/Réunion/
        Réunion_Mistral.md         transcript: front matter, then "## Page N" sections
        pages/Réunion_p001.png     one image per page
      Audio/
        2026-11-19_1427_Voxtral.md copy of a recording's transcript
    Documents/                     the PDF and EPUB texts made up to 1.3 (kept, no longer updated)
  EXPORT_CHANGES/
    2026-11-19_0915/               one change package per export
```

- **Recordings' transcripts are sources**, like notes: they are written to `Note/Audio/`
  on the tablet (flat, not a setting), and Search opens them there. The export keeps a
  copy in `EXPORT_FULL/Notes/Audio/`.
- **Documents** (PDF, EPUB) are no longer read since 1.4: the texts made by earlier
  versions stay in `EXPORT_FULL/Documents/` and in Search; the backups still copy the
  files themselves.
- **Build the .md**, the same for notes and recordings:
  - tick the header fields; keep or drop the introduction, the blank pages and the
    page-image links;
  - line breaks inside a paragraph (a handwritten line, a Voxtral segment): as written,
    kept, a paragraph each, or joined;
  - optionally a template (`template-notes.md`, `template-audio.md`, editable in the
    plugin);
  - recordings' headings: every N minutes, at each speaker, at the topics Mistral finds
    (with your own instructions in `audio-prompt.md`, e.g. an overview), or none;
  - **Show 1 example** shows the newest file as the rules would write it; **Rebuild
    every .md** applies them to the files already written, without Mistral (they go
    to a change package too).
- **File names never change.** Each export replaces the previous version.
- **The transcript's front matter** gives the note's path on the tablet, the date it last
  changed (`note_modified`) and the export date.
- **Mistral:**
  - Each page is sent once to the model you choose, with the tablet's own reading as a
    hint and your glossary. Unchanged pages are reused from the plugin's memory.
  - The glossaries are edited in the plugin (Transcript pages) and saved in
    `MyStyle/Plugins/SuperIndex/` (`glossary.txt`, `audio-glossary.txt`), where a PC
    can edit them too, like `prompt.md`.
  - Up to 3 Mistral API keys, each with your own name (an account, a budget…), are
    pasted in Settings → Account. The one ticked is used; switch with one tap there or
    at the top of the window's Export tab (the journal says which key each run used).
    They stay inside the plugin: not visible over USB, not synced, never in a backup.
- **The tablet's reading.** At each export the tablet reads every changed page of the
  notes exported (an excluded note is never read), and the plugin keeps the text. A note with real-time recognition
  already holds it. Other pages take about 15 s each, so each export gives this at most
  5 minutes; the next exports read the rest.
- **Change packages** (on by default): each export also writes a package with only what
  it changed, in `EXPORT_CHANGES/` of the root:

  ```
  EXPORT_CHANGES/
    2026-11-19_0915/
      CHANGES.md                 files added or updated, and files deleted
      EXPORT_INDEX.md            the full index, up to date
      <the root's tree, with only the files this export wrote>
  ```

  Copy a package over the PC's copy of the root (for example the OneDrive folder
  Copilot reads). Then delete there the files listed under "Deleted", and delete the
  package over USB. The plugin never deletes packages, and they are never copied to the
  SD card or kDrive.
- **A journal** (`SuperIndex-log.txt` in `MyStyle/Plugins/SuperIndex/`) records each
  step with its duration. Read it over USB when something is slow or fails.

## Settings

The settings screen is the flow itself: two branches, the notes and the recordings,
then the common output and what both share. A box with › opens its page; "automatic"
boxes have nothing to set.

```
          Which notes ›                      Which recordings ›
          .note                              Prepare ›
          Tablet reading
          Page images ›
          Transcript › (Mistral)             Transcript › (Voxtral)
          Build the .md ›                    Build the .md ›
                           Export folder ›
                 (index & README, change package)
                              Backups ›
          (plugin cache, SD card, kDrive, folders to back up)
                     Account, tools & display ›
```

## Backup

Settings → **Backups**, in four parts: Plugin cache backup, SD card backup, kDrive
backup, Choose folders to backup. Each copy can run by hand, or after every export when
it is ticked, in this order:

1. **Cache backup.** The plugin's memory goes to `MyStyle/Plugins/SuperIndex/backup/`:
   every page Mistral transcribed, the tablet's reading of every page, the list of
   exported files, the settings, and what the SD card and kDrive copies already hold.
   It also holds the recordings' text and the documents' text made up to 1.3.
   With **Import backup**, you can remove the plugin, install it again and get everything
   back. The Mistral keys and the kDrive password are never included.

   After a reinstall the plugin sees its backup: it restores your settings, asks you to
   check them (**They are right**, on the first page of Settings) and to import the
   backup, and until then it exports and copies nothing. A backup belongs to the install
   that made it: a new install cannot overwrite it before importing it.
2. **SD card copy.** The folders you tick go to `<SD card>/<folder>/` (its name is set
   at the top of the SD card part), with the same tree. **Check the card** only counts
   what is missing; **Copy** copies; **Stop** stops.
3. **kDrive upload.** The same folders go to `<your kDrive>/<folder>/` (name set at the
   top of the kDrive part) over
   WebDAV, with an Infomaniak application password. **Test** checks every operation and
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

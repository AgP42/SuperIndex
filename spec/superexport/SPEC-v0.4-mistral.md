# SuperExport v0.4 — Mistral transcript (.md)

Status: decisions taken 2026-11-14 (see the end). No code yet.

## Goal

Each exported note gets a clean Markdown transcript, made on the tablet by
Mistral, so that Copilot only has to READ text — never to transcribe. The page
images (PNG) stay available for the rare page Copilot must look at.

Pipeline per page (the winner of the 6 Sept. 2026 bench):

    page image (render ×1)
    + Supernote handwriting recognition of that page (free hint)
    + editable prompt + glossary
    → ministral-14b-2512 (vision)  →  Markdown of the page

Bench, 6 text pages, same day, same prompt: 83.3 average F1 against 81.5 for
SmartNoteAI's OCR 4 + Ministral flow; cost ≈ 0.3 € per 1000 pages (OCR 4 flow:
3.8 €). The hint matters most on messy handwriting (+5 points).

## What changes for the user

- Five formats, each one ticked on or off:

  | Format | File (whole-note export) |
  |---|---|
  | PDF | as today (template name, parts) — in the note folder |
  | PNG | `<Note>/<Note>_p012.png` |
  | Supernote OCR text | `<Note>/<Note>_SupernoteOCR.txt` (today's TXT) |
  | Mistral Markdown | `<Note>/<Note>_Mistral.md` |
  | Mistral plain text | `<Note>/<Note>_Mistral.txt` |

- ONE Mistral call per page, in Markdown. `_Mistral.txt` is made locally from
  the same answer (SmartNoteAI's `mdToPlain`): same content, no extra cost.
- One file per format for the whole note (no parts, except the PDF's).
- Settings → new section "Mistral transcript": API key, prompt, glossary,
  cost shown per export.
- Only new or edited pages are sent to Mistral. An unchanged note costs nothing
  and its `.md` file is not rewritten (same date), so "changed" stays reliable.
- `EXPORT_INDEX.md` lists the `.md` files (and pages) that changed.

## Transcript cache and incremental rules

- The plugin keeps, in its private folder, one entry per page:
  `PAGEID@rev → {markdown, model, at, hint used}`. This is the same page key
  as the incremental PDF/PNG exports.
- At export: for each page, key unchanged and cached → reuse; otherwise call
  Mistral. Blank page (no strokes, no typed text) → no call, "(blank page)".
- The `.md` is rebuilt from the cache; it is written only if its content
  differs from the file on disk.
- A page that fails (network, 429 after retries, timeout) gets the Supernote
  text with a marker `> ⚠ Mistral failed — Supernote recognition below`, is not
  cached, and is retried at the next export.
- No hint available (the tablet has not recognized the page): run the local
  recognition first (existing recognizePage, setting "Recognize"), else send
  the image alone.

## .md format (the .txt is the same, without Markdown)

```
# Project_5
Exported 2026-11-14 15:02 by SuperExport · 152 pages · Mistral ministral-14b-2512

## Page 1
…markdown of the page…

## Page 2
(blank page)
```

Page headings are fixed (`## Page N`), so Copilot and a human can cite pages.
The model's own headings inside a page are demoted one level (# → ###) to stay
under the page heading.

## Settings (new)

- Mistral API key: stored in the plugin's private storage. Taken from
  SmartNoteAI's key file when present (`MyStyle/Plugins/SmartNoteAI/`), else
  read once from `MyStyle/Plugins/SuperExport/mistral-key.txt`, else typed.
- Prompt: editable blocks taken from SmartNoteAI (role, fidelity, Markdown
  formatting, drawings, template, languages, money). Defaults = SmartNoteAI's.
- Glossary: free text (names, acronyms, jargon).
- Long texts are painful to type on e-ink: prompt and glossary can also be
  edited as files in `MyStyle/Plugins/SuperExport/` (`prompt.md`,
  `glossary.txt`), read at each export when present.
- Shown: estimated cost of the export before it runs (pages to send × price),
  and the running total.

## Taken from SmartNoteAI (≈ 1 000 lines, all pure or small)

| Piece | File(s) | Why |
|---|---|---|
| HTTP layer with retries, timeout watchdog, 429 handling | `core/model/http.ts`, `rateGovernor.ts` | Proven against Mistral's limits and frozen JS timers |
| Chat call + types | `core/model/mistral.ts`, `types.ts` | Vision request with an image |
| Native POST for big bodies | `native/nativePostFetch.ts`, Kotlin `postJsonWithFile` | A page image in base64 is ~1 MB; RN fetch struggled |
| Request builder "image + hint" | `buildImproveRequest` in `core/model/reader.ts` | The benched request |
| Prompt blocks | `core/model/visionPrompt.ts` | The benched prompt, editable |
| Output clean-up | `stripWrappingFence`, `reflowTranscript`, `blankAnswer.ts` | Mistral sometimes wraps the page in a code fence |
| Markdown → plain text | `core/text/markdown.ts` (`mdToPlain`) | `_Mistral.txt` from the same answer |
| Encrypted key storage | `native/secureKey.ts`, `core/config/keyFile.ts` | Key never in shared storage |

Not taken: OCR 4, the transcript store and its scheduler, background sync,
Library, chat, agents, PDF reading, locks, rename following.

## Privacy and permissions

- New permission: `INTERNET`. SuperExport is no longer "no network": the README
  and the plugin say so; with the Mistral format off, nothing is sent.
- What leaves the tablet: the page image and its Supernote text, to Mistral
  (EU, paid plan: not used for training). Nothing else.

## Speed and cost (estimates to measure on device)

- Render ≈ 0.8 s/page; Mistral ≈ 3–8 s/page, 4 pages in parallel.
- First run on the 929-page batch: ≈ 30–45 min, ≈ 0.30 €. Later runs: only
  edited pages.

## Decisions (2026-11-14)

1. Formats: Supernote OCR `.txt`, Mistral `.md`, Mistral `.txt`, PNG, PDF —
   each optional. All kept.
2. One `.md` / `.txt` per whole note.
3. Prompt and glossary editable in the UI AND as files in
   `MyStyle/Plugins/SuperExport/` (`prompt.md`, `glossary.txt`).
4. API key: reuse SmartNoteAI's key file.
5. PDF kept.

## Still to settle at build time

- The PDF moves into the note folder like the other formats (proposed), or
  stays where it is today.
- Where SmartNoteAI's key lives today: its old key file may already have been
  migrated into SmartNoteAI's private storage, which SuperExport cannot read.
  Fallback: the user drops the key in `mistral-key.txt` once.

## Built in 0.4.0 (2026-11-14)

- Model choice: Ministral 14B (`ministral-14b-2512`, default, ≈ 0.6 €/1000
  pages), Large (`mistral-large-latest` = Large 4, `reasoning_effort: low`,
  8000 tokens, ≈ 6.4 €), Medium (`mistral-medium-latest`, ≈ 6 €, not benched),
  or any model id typed by the user. Every model gets the same prompt, the
  glossary and the tablet's stored recognition as a hint (no recognition is
  run just for the hint).
- Cache key per page: `PAGEID@rev|model id`. Changing the model sends every
  page again; editing the prompt or the glossary does not.
- Whole-note exports go in `<folder>/<Note>/` — PDF included. The first export
  after the update writes the PDF again there; PDFs left at the folder root by
  0.3.x stay where they are.
- The Supernote text is now `<Note>_SupernoteOCR.txt`.
- Key (0.5.2): pasted in Settings only, kept in the plugin's private folder
  (not visible over USB, not synced). Until 0.5.1 it was imported from
  SmartNoteAI's `mistral.txt` / `mistral-key.txt`, then kept in the plugin's
  private folder; can be pasted in Settings.
- `prompt.md` / `glossary.txt` in `MyStyle/Plugins/SuperExport/` win over the
  settings; Settings has buttons to create them from the current values.

## Roadmap (decided 2026-11-15)

- **PDF and EPUB: later.** SuperExport exports `.note` files only. Ideas kept:
  a PDF sent whole to OCR 4 (one call, no render; the handwritten `.mark`
  annotations would be missed), an EPUB's text extracted on the tablet (free).
  A per-file-type model choice belongs with that work.
- 0.5.7: a page already transcribed keeps its text whatever model read it;
  the chosen model only reads new or changed pages. ↻ (Batch export) redoes a
  note with the current model. The transcript header lists the models of a
  mixed note ("Mistral Medium (12 pages), Ministral 14B (38 pages)").
- 0.5.9: a page Ministral cannot finish (cut at its token limit, or an error)
  is read once more by Medium. A page turned to landscape on the tablet
  (<ORIENTATION:1090>) is rotated 90° clockwise before it is sent, without
  the tablet's hint (read sideways, it is noise). Model prices updated to the
  Mistral EU invoice (Medium ≈ 4.7 €, Large ≈ 4.5 €, OCR 4 3.74 € / 1000 p).

// SuperIndex 1.3: "Rebuild every .md", the files already written, with the
// rules of now, from their full copy (mdRules.ts). Nothing goes to Mistral.
import {mdToTabletText, tabletTextPath} from '../core/export/tabletText';
import {overlayModule} from './overlayModule';
import {readTextFileUtf8, readTextFileUtf8Ex, writeTextAtomic} from './fs';
import type {Settings} from './settings';
import {readExportLog} from './exportLog';
import {exportedDocs} from './docs';
import {readAudioState} from './audioStore';
import {
  askTopics,
  audioExportCopy,
  audioMdText,
  readAudioData,
  readAudioMarkdown,
  saveAudioData,
  writeAudioMd,
  type AudioData,
} from './audioMd';
import {fullPath, keepFull, readTemplate} from './mdRules';
import {noteGone} from './goneNotes';
import {applyRules, type MdKind} from '../core/export/mdBuild';
import {upgradeData} from '../core/audio/audioData';
import {sameTranscript} from '../core/mistral/transcribe';
import {withPageInfo} from '../core/notefile/pageInfo';
import {pageInfoOf} from './noteDetails';
import {readNoteSnapshot} from './noteTranscripts';
import {isExcluded} from '../core/export/exclude';
import {journal} from './journal';
import {isRunning} from './exportJob';
import {beginOwnWork, endOwnWork} from './jobClock';
import {resetChanges, setPackageRun, writeChangePackage} from './changePackage';

type Target = {
  kind: MdKind;
  md: string;
  copies: string[];
  at: number;
  note?: string; // 1.11.1: a note's .md: its .note (the marks are read again)
};

// Every .md the plugin wrote that is still there to rebuild, newest first.
const targets = async (s: Settings, only?: MdKind): Promise<Target[]> => {
  const todo: Target[] = [];
  for (const [note, r] of only === undefined || only === 'notes'
    ? Object.entries(await readExportLog())
    : []) {
    // 1.11.2: a note no longer on the tablet: its old .md is not written again
    if ((await noteGone(note)) === true) {
      continue;
    }
    for (const t of r.texts ?? []) {
      // only the export folder of now (not an old root)
      if (t.endsWith('.md') && t.startsWith(`${s.folder}/`)) {
        todo.push({kind: 'notes', md: t, copies: [], at: r.at, note});
      }
    }
  }
  for (const d of only === undefined || only === 'docs'
    ? await exportedDocs(s.folder)
    : []) {
    todo.push({kind: 'docs', md: d.md, copies: [], at: d.at});
  }
  // read only when the recordings are rebuilt (audio.json unreadable must
  // not stop a rebuild of the notes)
  const st =
    only === undefined || only === 'audio'
      ? await readAudioState()
      : {recs: {}, copies: {} as Record<string, string>};
  for (const r of Object.values(st.recs)) {
    if (r.md !== undefined) {
      todo.push({
        kind: 'audio',
        md: r.md,
        // 1.7: the copy where it is now (next to its linked note)
        copies: [
          st.copies?.[r.stem] ?? audioExportCopy(s, r.md), // before 1.7
        ],
        at: r.start ?? 0,
      });
    }
  }
  return todo.sort((a, b) => b.at - a.at);
};

// The file as it is, and as the rules of now want it (null: gone).
const rebuilt = async (
  s: Settings,
  f: Target,
  templates: Record<MdKind, string | null>,
  keep = true, // false: an example, nothing written
): Promise<{cur: string; next: string} | null> => {
  // 1.12.3: a recording's .md is its copy in the export (a .txt on the tablet)
  const cur =
    f.kind === 'audio'
      ? await readAudioMarkdown(s, f.md)
      : await readTextFileUtf8(f.md).catch(() => null);
  if (cur === null) {
    return null; // deleted (by hand?): never written back
  }
  const fp = await fullPath(f.md);
  // 1.3.5: a full copy that exists but cannot be read now is never
  // replaced by the trimmed file (what the rules left out would be lost)
  const rd = fp !== null ? await readTextFileUtf8Ex(fp) : null;
  const unreadable = rd !== null && rd.data === null && !rd.notFound;
  let full = rd?.data ?? null;
  if (f.kind === 'audio') {
    // a recording is built again from its data (headings, line breaks)
    const stem = f.md
      .slice(f.md.lastIndexOf('/') + 1)
      .replace(/_Voxtral\.md$/, '');
    let data = await readAudioData(stem);
    if (data !== null) {
      if (data.doc === undefined) {
        data = upgradeData(data, full ?? cur); // transcribed before 1.3
        if (keep) {
          await saveAudioData(data);
        }
      }
      return {cur, next: await audioMdText(s, data, keep)};
    }
  }
  if (unreadable) {
    throw new Error('its full copy could not be read: try again');
  }
  if (full === null) {
    full = cur; // written before 1.3: complete
    if (keep) {
      await keepFull(f.md, full);
    }
  }
  // 1.11.1: a note's pages get their marks (creation date, star, keywords)
  // from the .note as it is now: the notes not exported since 1.11 too
  if (
    f.kind === 'notes' &&
    f.note !== undefined &&
    !isExcluded(f.note, s.excluded)
  ) {
    const snap = await readNoteSnapshot(f.note).catch(() => null);
    // pages added or deleted since the .md was written: the marks would go
    // to the wrong pages (the next export puts them right)
    const count = /^page_count: (\d+)$/m.exec(full);
    if (
      snap !== null &&
      snap.ids.size > 0 &&
      (count === null || Number(count[1]) === snap.ids.size)
    ) {
      // 1.12: titles, dates, links and block ids too
      const pi = await pageInfoOf(s, f.note, snap).catch(() => null);
      const marked =
        pi === null ? full : withPageInfo(full, p => pi.info(p), s.mdStyle);
      if (marked !== full) {
        full = marked;
        if (keep) {
          await keepFull(f.md, full);
        }
      }
    }
  }
  return {cur, next: applyRules(full, s.mdRules[f.kind], templates[f.kind])};
};

const allTemplates = async (): Promise<Record<MdKind, string | null>> => ({
  notes: await readTemplate('notes'),
  docs: await readTemplate('docs'),
  audio: await readTemplate('audio'),
});

// "Show 1 example": the newest file of a kind, as the rules of now would
// write it. Nothing is written.
export const exampleMd = async (
  s: Settings,
  kind: MdKind,
): Promise<{path: string; md: string} | null> => {
  const templates = await allTemplates();
  for (const f of await targets(s, kind)) {
    const r = await rebuilt(s, f, templates, false).catch(() => null);
    if (r !== null) {
      return {path: f.md, md: r.next};
    }
  }
  return null;
};

// Every .md already written, with the rules of now. Files written before
// 1.3 are full: they are their own full copy.
export const rebuildAll = async (
  s: Settings,
  say: (t: string) => void,
  stop: () => boolean,
  kind?: MdKind, // 1.3.2: only this kind (the page's)
): Promise<{done: number; same: number; failed: number; stopped: boolean}> => {
  // 1.3.19: never with an export (both write the same .md files)
  if (isRunning() || !beginOwnWork('Rebuild every .md')) {
    throw new Error(
      'an export or another rebuild is running: try again when it is done',
    );
  }
  try {
    return await rebuildAllNow(s, say, stop, kind);
  } finally {
    endOwnWork();
  }
};
const rebuildAllNow = async (
  s: Settings,
  say: (t: string) => void,
  stop: () => boolean,
  kind?: MdKind,
): Promise<{done: number; same: number; failed: number; stopped: boolean}> => {
  const t0 = Date.now();
  const out = {done: 0, same: 0, failed: 0, stopped: false};
  const todo = await targets(s, kind);
  const templates = await allTemplates();
  for (const [i, f] of todo.entries()) {
    if (stop()) {
      out.stopped = true;
      break;
    }
    say(
      `Rebuilding the .md files · ${i + 1}/${todo.length}${
        f.kind === 'notes' ? ' · reading the note (titles, dates, links)' : ''
      }`,
    );
    const r = await rebuilt(s, f, templates).catch(() => null); // unreadable: counted as failed
    if (r === null) {
      out.failed++;
      continue;
    }
    // the same but its export date (an export that kept the file as it was)
    if (sameTranscript(r.next, r.cur)) {
      out.same++;
      continue;
    }
    // 1.12.3: a recording: a .txt on the tablet (the .md of before goes)
    let ok =
      f.kind === 'audio'
        ? await writeTextAtomic(tabletTextPath(f.md), mdToTabletText(r.next))
        : await writeTextAtomic(f.md, r.next);
    if (ok && f.kind === 'audio') {
      await overlayModule()
        ?.deleteFile?.(f.md)
        .catch(() => null);
    }
    for (const c of f.copies) {
      ok = (await writeTextAtomic(c, r.next)) && ok;
    }
    if (ok) {
      out.done++;
    } else {
      out.failed++;
    }
  }
  const r = s.mdRules[kind ?? 'notes'];
  await journal(
    `=== Rebuild every .md${kind ? ` of the ${kind}` : ''} · rules: lines ${
      r.lines
    }, intro ${r.intro ? 'on' : 'off'}, blank pages ${
      r.blank ? 'kept' : 'dropped'
    }, images ${r.images ? 'on' : 'off'}${
      r.off.length > 0 ? `, fields off: ${r.off.join(' ')}` : ''
    }${kind === 'audio' ? ` · headings ${s.audioHeadings}` : ''} → ${
      out.done
    } rewritten, ${out.same} already right, ${
      out.failed
    } not found or unreadable${out.stopped ? ' (stopped)' : ''}`,
    true,
  ).catch(() => undefined);
  // 1.3.19: the files rewritten go to a change package, like an export's
  // (the PC's copy gets them)
  if (out.done > 0 && s.changes) {
    await writeChangePackage(s, t0, 'Rebuild every .md').catch(() => null);
  }
  return out;
};

// 1.12: these notes' .md written again (their links follow the notes they
// point to), without Mistral. The number rewritten.
export const refreshNotes = async (
  s: Settings,
  notes: readonly string[],
  stop: () => boolean = () => false,
): Promise<number> => {
  const log = await readExportLog();
  const templates = await allTemplates();
  let n = 0;
  for (const note of notes) {
    if (stop()) {
      break;
    }
    const r = log[note];
    if (r === undefined || isExcluded(note, s.excluded)) {
      continue;
    }
    for (const md of (r.texts ?? []).filter(
      t => t.endsWith('.md') && t.startsWith(`${s.folder}/`),
    )) {
      const x = await rebuilt(
        s,
        {kind: 'notes', md, copies: [], at: r.at, note},
        templates,
      ).catch(() => null);
      if (x !== null && !sameTranscript(x.next, x.cur)) {
        if (await writeTextAtomic(md, x.next)) {
          n++;
        }
      }
    }
  }
  return n;
};

// The recordings that have no topics yet (Settings → Page layout (.md)).
export const recordingsWithoutTopics = async (
  all = false, // every recording (to ask again with new instructions)
): Promise<AudioData[]> => {
  const out: AudioData[] = [];
  for (const r of Object.values((await readAudioState()).recs)) {
    if (r.md === undefined) {
      continue;
    }
    const d = await readAudioData(
      r.md.slice(r.md.lastIndexOf('/') + 1).replace(/_Voxtral\.md$/, ''),
    );
    // 1.7: a transcript corrected by hand is never rebuilt: no paid call
    if (
      d !== null &&
      d.edited === undefined &&
      (all || (d.topics ?? []).length === 0)
    ) {
      out.push(d);
    }
  }
  return out;
};

// Topics for those, then their .md written again.
export const topicsForAll = async (
  s: Settings,
  say: (t: string) => void,
  stop: () => boolean,
  all = false,
): Promise<{done: number; failed: number; eur: number}> => {
  if (isRunning() || !beginOwnWork('Finding the topics')) {
    throw new Error(
      'an export or a rebuild is running: try again when it is done',
    );
  }
  try {
    return await topicsForAllNow(s, say, stop, all);
  } finally {
    endOwnWork();
  }
};
const topicsForAllNow = async (
  s: Settings,
  say: (t: string) => void,
  stop: () => boolean,
  all: boolean,
): Promise<{done: number; failed: number; eur: number}> => {
  const out = {done: 0, failed: 0, eur: 0};
  const t0 = Date.now();
  const list = await recordingsWithoutTopics(all);
  // 1.7: one package for them all (not one section per recording)
  resetChanges();
  setPackageRun(true);
  try {
    for (const [i, d0] of list.entries()) {
      if (stop()) {
        break;
      }
      say(`Mistral is finding the topics · ${i + 1}/${list.length}`);
      try {
        let d = d0;
        if (d.doc === undefined) {
          const cur = (await readAudioMarkdown(s, d.md)) ?? '';
          const fp = await fullPath(d.md);
          d = upgradeData(
            d,
            (fp !== null
              ? await readTextFileUtf8(fp).catch(() => null)
              : null) ?? cur,
          );
        }
        const r = await askTopics(s, d);
        out.eur += r.eur;
        await writeAudioMd(s, r.data);
        out.done++;
      } catch (e) {
        out.failed++;
        const why = String((e as Error).message ?? e);
        await journal(`  ✗ topics of ${d0.title}: ${why}`).catch(
          () => undefined,
        );
        // nothing will work for the next ones either
        if (/no Mistral key|internet access refused/.test(why)) {
          break;
        }
      }
    }
  } finally {
    setPackageRun(false);
  }
  if (out.done > 0 && s.changes) {
    await writeChangePackage(s, t0, 'Topics asked again').catch(() => null);
  }
  return out;
};

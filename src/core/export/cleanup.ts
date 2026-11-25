// Pure: which old exports "Clean-up export folder" may delete.
//
// Rules (user feedback 2026-11-10):
//  - Same note, same format, same folder, same page range = the same file
//    over time: only the newest is kept (by the date and time in its name,
//    then its " (2)" suffix). Page counts do not matter — pages may have been
//    deleted from the note since.
//  - A partial export carries its range in its name ("_p3-7"), so it never
//    replaces a full export, nor the reverse.
//  - Only names that follow the file-name template are considered: a custom
//    name typed in the panel, README_COPILOT.md, anything else is never touched.
import {allPagesTemplate, effectiveTemplate} from './naming';

export type ExportExt = 'pdf' | 'txt' | 'png';

export type ParsedName = {
  identity: string; // note / folder / pages parts: the same note when equal
  when: string; // date + time from the name, sortable ('' if the template has none)
  n: number; // " (2)" suffix, 1 without
  ext: ExportExt;
  stem: string; // the export's name without extension (shared by its formats)
  page0?: number; // PNG only
};

const escapeRe = (s: string): string =>
  s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

type Part = {re: string; role: 'id' | 'date' | 'time'};
const TOKEN_RE: Record<string, Part[]> = {
  '{note}': [{re: '(.+?)', role: 'id'}],
  '{folder}': [{re: '(.+?)', role: 'id'}],
  '{pages}': [{re: '(p[\\d,\\-]+)', role: 'id'}],
  '{date}': [{re: '(\\d{4}-\\d{2}-\\d{2})', role: 'date'}],
  '{time}': [{re: '(\\d{4})', role: 'time'}],
  '{datetime}': [
    {re: '(\\d{4}-\\d{2}-\\d{2})', role: 'date'},
    {re: '(\\d{4})', role: 'time'},
  ],
};

type Matcher = {re: RegExp; roles: Array<Part['role']>};

const compile = (template: string): Matcher => {
  const roles: Array<Part['role']> = [];
  let src = '';
  for (const piece of template.split(/(\{[a-z]+\})/)) {
    const parts = TOKEN_RE[piece];
    if (parts === undefined) {
      src += escapeRe(piece);
    } else {
      src += parts.map(p => p.re).join('_');
      roles.push(...parts.map(p => p.role));
    }
  }
  // A PDF split by size: "<stem>_part2_p38-90.pdf" — every part belongs to the same export.
  return {
    re: new RegExp(
      `^${src}(?: \\((\\d+)\\))?(?:(?:_part\\d+_p\\d+(?:-\\d+)?)?\\.(pdf|txt)|_p(\\d+)\\.png)$`,
      'i',
    ),
    roles,
  };
};

// The names the namer makes: with the pages (partial export) and without
// (all pages).
export const makeNameParser = (
  template: string,
): ((name: string) => ParsedName | null) => {
  const full = effectiveTemplate(template);
  const variants = [full, allPagesTemplate(full)];
  const matchers = variants.map(compile);
  return (name: string): ParsedName | null => {
    for (const m of matchers) {
      const r = m.re.exec(name);
      if (r === null) {
        continue;
      }
      const ids: string[] = [];
      let date = '';
      let time = '';
      m.roles.forEach((role, i) => {
        const v = r[i + 1] ?? '';
        if (role === 'id') {
          ids.push(v);
        } else if (role === 'date') {
          date = v;
        } else {
          time = v;
        }
      });
      const k = m.roles.length;
      const n = r[k + 1] !== undefined ? Number(r[k + 1]) : 1;
      const ext = (r[k + 2] ?? 'png').toLowerCase() as ExportExt;
      const pngPage = r[k + 3];
      const stem =
        pngPage !== undefined
          ? name.replace(/_p\d+\.png$/i, '')
          : name.replace(/(?:_part\d+_p\d+(?:-\d+)?)?\.(pdf|txt)$/i, '');
      return {
        identity: ids.join('\u0000'),
        when: `${date}_${time}`,
        n,
        ext,
        stem,
        page0: pngPage !== undefined ? Number(pngPage) - 1 : undefined,
      };
    }
    return null;
  };
};

export type FoundFile = {dir: string; name: string; parsed: ParsedName};

type Unit = {key: string; when: string; n: number; files: FoundFile[]};

const newerFirst = (a: Unit, b: Unit): number =>
  a.when === b.when ? b.n - a.n : a.when < b.when ? 1 : -1;

// The files to delete: every export but the newest of each group. A PNG
// export is its set of page images.
export const planCleanup = (files: readonly FoundFile[]): FoundFile[] => {
  const groups = new Map<string, Map<string, Unit>>();
  for (const f of files) {
    const g = `${f.dir}\u0001${f.parsed.identity}\u0001${f.parsed.ext}`;
    const units = groups.get(g) ?? new Map<string, Unit>();
    groups.set(g, units);
    const key = `${f.dir}/${f.parsed.stem}`;
    const u = units.get(key) ?? {
      key,
      when: f.parsed.when,
      n: f.parsed.n,
      files: [],
    };
    u.files.push(f);
    units.set(key, u);
  }
  const remove: FoundFile[] = [];
  for (const units of groups.values()) {
    const sorted = [...units.values()].sort(newerFirst);
    for (const u of sorted.slice(1)) {
      remove.push(...u.files);
    }
  }
  return remove;
};

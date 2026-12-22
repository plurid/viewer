import { tr } from '@/domain/language/text';
import type { FileEntry } from '@/domain/contracts';
import { sourceVersion, type EvidenceNavigation } from '@/domain/files/inspection';
import { isBibTeXKey } from './keys';
import type { Citation, Manuscript } from './manuscript';
import type { Reference } from './reference';
import { searchText } from './tex';

export interface Library {
  file: FileEntry;
  entries: Reference[];
}
export interface RecordLocation {
  file: FileEntry;
  entry: Reference;
  index: number;
}

export function referenceTarget({ file, entry, index }: RecordLocation): EvidenceNavigation {
  return {
    path: file.path,
    version: sourceVersion(file),
    anchor: { kind: 'reference', index, key: entry.citationKey! },
    quote: entry.title.slice(0, 512),
  };
}
export function citationTarget(file: FileEntry, citation: Citation): EvidenceNavigation {
  return {
    path: file.path,
    version: sourceVersion(file),
    anchor: {
      kind: 'text',
      line: citation.line,
      start: citation.offset,
      end: citation.offset + citation.key.length,
    },
    quote: citation.key,
  };
}

export function records(libraries: Library[]) {
  return libraries.flatMap(({ file, entries }) =>
    entries.map((entry, index) => ({ file, entry, index })),
  );
}

function keyIndex<T extends { entry: Reference }>(rows: T[]) {
  const keys = new Map<string, T[]>();
  for (const row of rows) {
    const key = row.entry.key;
    if (!key) continue;
    const matches = keys.get(key);
    if (matches) matches.push(row);
    else keys.set(key, [row]);
  }
  return keys;
}

export function checkCitations(manuscript: Manuscript, libraries: Library[]) {
  return matchCitations(manuscript, records(libraries));
}

interface CitationMatch<T> {
  key: string;
  hits: Citation[];
  candidates: T[];
  status: 'Matched' | 'Missing' | 'Ambiguous' | 'Resolved';
  choice?: T;
}

export function matchCitations<T extends { entry: Reference }>(manuscript: Manuscript, rows: T[]) {
  const keys = keyIndex(rows);
  const grouped = new Map<string, Citation[]>();
  for (const citation of manuscript.citations) {
    const group = grouped.get(citation.key);
    if (group) group.push(citation);
    else grouped.set(citation.key, [citation]);
  }
  if (manuscript.includeAll) {
    for (const key of keys.keys()) {
      if (!grouped.has(key)) grouped.set(key, []);
    }
  }
  const cited = Array.from(grouped, ([key, hits]): CitationMatch<T> => {
    const candidates = keys.get(key) ?? [];
    return {
      key,
      hits,
      candidates,
      status: candidates.length === 1 ? 'Matched' : candidates.length ? 'Ambiguous' : 'Missing',
    };
  });
  const unused =
    manuscript.includeAll || manuscript.notice
      ? []
      : rows.filter(({ entry }) => entry.key && !grouped.has(entry.key));
  return {
    cited,
    includeAll: manuscript.includeAll,
    unused,
    unkeyed: rows.filter(({ entry }) => !entry.key).length,
  };
}

/** A manuscript must keep its original keys after export. Substituting a suggested
 * key would leave the corresponding citation unresolved. */
export function citedReferences(
  review: ReturnType<typeof matchCitations>,
  format: 'BibTeX' | 'CSL JSON' | 'RIS',
) {
  const entries: Reference[] = [];
  let missing = 0,
    ambiguous = 0,
    unsupported = 0,
    resolved = 0;
  for (const { candidates, choice } of review.cited) {
    const entry = (choice ?? candidates[0])?.entry;
    if (!entry?.key) missing++;
    else if (candidates.length > 1 && !choice) ambiguous++;
    else if (
      (format === 'BibTeX' && !isBibTeXKey(entry.key)) ||
      (format === 'RIS' && /[\r\n\u2028\u2029]/.test(entry.key))
    )
      unsupported++;
    else {
      if (choice) resolved++;
      entries.push(entry.key === entry.citationKey ? entry : { ...entry, citationKey: entry.key });
    }
  }
  return { entries, missing, ambiguous, unsupported, resolved };
}

export interface SearchRow {
  entry: Reference;
  i: number;
  terms: string;
  issues: string[];
}

export type ReferenceRow = RecordLocation & SearchRow;

export function searchRow(entry: Reference, i: number, file?: FileEntry): SearchRow {
  const values = Object.values(entry).filter((value) => typeof value === 'string');
  if (file) values.push(file.name);
  return { entry, i, issues: [...entry.issues], terms: searchText(values.join(' ')) };
}

/** Keep separately allocated keys local to their original file. */
export function libraryIndex(libraries: Library[]): ReferenceRow[] {
  const seen = new Map<string, ReferenceRow>();
  const rows = records(libraries).map((location, i) => ({
    ...location,
    ...searchRow(location.entry, i, location.file),
  }));
  if (libraries.length > 1)
    for (const row of rows) {
      for (const [field, value] of [
        ['key', row.entry.key],
        ['DOI', row.entry.doi?.toLowerCase()],
        ['PMID', row.entry.pmid],
      ]) {
        if (!value) continue;
        const id = field + ' ' + value;
        const first = seen.get(id);
        if (!first) {
          seen.set(id, row);
          continue;
        }
        if (first.file.path === row.file.path) continue;
        const issue = 'Duplicate ' + field + ' across libraries';
        if (!first.issues.includes(issue)) first.issues.push(issue);
        row.issues.push(issue);
      }
    }
  return rows;
}

export function connections(index: ReferenceRow[], current: ReferenceRow) {
  const key = current.entry.key;
  const targets = (entry: Reference) =>
    [entry.crossref, ...(entry.related ?? '').split(',', 64).map((value) => value.trim())].filter(
      Boolean,
    );
  const related = new Set(targets(current.entry));
  // A second library must not redirect a link that resolves inside the first one.
  const localTargets = new Set<string>();
  const definingFiles = new Set<string>();
  for (const row of index) {
    if (row.entry.key && row.file === current.file && related.has(row.entry.key))
      localTargets.add(row.entry.key);
    if (key && row.entry.key === key) definingFiles.add(row.file.path);
  }
  return index.flatMap((row) => {
    if (row === current) return [];
    const local = row.file === current.file;
    if (row.entry.key && related.has(row.entry.key) && (local || !localTargets.has(row.entry.key)))
      return [
        { row, reason: row.entry.key === current.entry.crossref ? tr('Parent') : tr('Related') },
      ];
    if (
      key &&
      (local || !definingFiles.has(row.file.path)) &&
      (row.entry.crossref === key || (row.entry.related && targets(row.entry).includes(key)))
    )
      return [{ row, reason: tr('Referenced by') }];
    return [];
  });
}

type QueryRow = SearchRow & { file?: FileEntry };
function condition(name: string, value: string): (row: QueryRow) => boolean {
  if (name === 'year') {
    const range = /^(\d{4})\.\.(\d{4})$/.exec(value);
    return ({ entry }) => {
      const year = entry.date.match(/\d{4}/)?.[0];
      return !!year && (range ? year >= range[1]! && year <= range[2]! : year === value);
    };
  }
  if (name === 'has')
    return ({ entry, issues }) => {
      switch (value) {
        case 'issues':
          return !!issues.length;
        case 'doi':
        case 'pmid':
        case 'arxiv':
        case 'isbn':
        case 'abstract':
        case 'key':
        case 'url':
          return !!entry[value];
        default:
          return false;
      }
    };
  if (name === 'file')
    return (row) =>
      !!row.file && searchText(value.includes('/') ? row.file.path : row.file.name).includes(value);
  switch (name) {
    case 'author':
      return (row) => searchText(row.entry.authors).includes(value);
    case 'journal':
    case 'publication':
      return (row) => searchText(row.entry.publication ?? '').includes(value);
    case 'keyword':
      return (row) => searchText(row.entry.keywords ?? '').includes(value);
    case 'type':
    case 'title':
    case 'key':
    case 'doi':
    case 'pmid':
    case 'arxiv':
    case 'isbn':
    case 'abstract':
      return (row) => searchText(row.entry[name] ?? '').includes(value);
    default:
      return (row) => row.terms.includes(value);
  }
}

export function referenceQuery(input: string) {
  const conditions = Array.from(
    searchText(input.trim().slice(0, 1024)).matchAll(
      /(-?)(?:(author|title|type|year|key|doi|pmid|arxiv|isbn|journal|publication|file|keyword|abstract|has):)?(?:"([^"]+)"|(\S+))/g,
    ),
    (match) => {
      const test = condition(match[2] ?? '', match[3] ?? match[4]!);
      return match[1] ? (row: QueryRow) => !test(row) : test;
    },
  );
  return (row: QueryRow) => conditions.every((test) => test(row));
}

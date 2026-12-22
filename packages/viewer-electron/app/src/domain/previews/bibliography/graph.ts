import { tr } from '@/domain/language/text';
import type { FileEntry } from '@/domain/contracts';
import { connections, type ReferenceRow } from './catalog';
import type { Citation, Manuscript } from './manuscript';
import { paperMatcher } from './papers';
import type { Reference } from './reference';
import { searchText } from './tex';

export type Neighbor =
  | { kind: 'work'; relation: string; row: ReferenceRow }
  | { kind: 'person'; relation: string; name: string }
  | { kind: 'paper'; relation: string; file: FileEntry }
  | { kind: 'citation'; relation: string; file: FileEntry; hit: Citation };

function names(entry: Reference) {
  return entry.authors
    .split(/;|\s+and\s+/i, 128)
    .map((name) => name.trim())
    .filter(Boolean);
}
function nameKey(name: string) {
  const parts = name.split(',').map((part) => part.trim());
  return searchText(parts.length === 2 ? parts[1] + ' ' + parts[0] : name).replace(/\s+/g, ' ');
}

/** Contributor names are a navigation aid. A name match does not establish identity. */
export function worksByName(index: ReferenceRow[], name: string): Neighbor[] {
  const key = nameKey(name);
  return index
    .filter((row) => names(row.entry).some((person) => nameKey(person) === key))
    .map((row) => ({ kind: 'work', row, relation: row.entry.editorOnly ? 'Edited' : 'Authored' }));
}

export function neighbors(
  index: ReferenceRow[],
  current: ReferenceRow,
  manuscripts: { file: FileEntry; result: Manuscript }[],
  pdfs: FileEntry[],
): Neighbor[] {
  const { entry } = current;
  const ambiguous =
    !!entry.key && index.some((row) => row !== current && row.entry.key === entry.key);
  const links: Neighbor[] = [];
  for (const name of new Set(names(entry)))
    links.push({ kind: 'person', name, relation: tr(entry.editorOnly ? 'Editor' : 'Author') });
  for (const { row, reason } of connections(index, current))
    links.push({ kind: 'work', row, relation: reason });
  const match = paperMatcher(entry);
  for (const file of pdfs) {
    const reason = match(file.name);
    if (reason) links.push({ kind: 'paper', file, relation: 'PDF · ' + tr(reason) });
  }
  if (entry.key)
    for (const { file, result } of manuscripts) {
      for (const hit of result.citations)
        if (hit.key === entry.key)
          links.push({
            kind: 'citation',
            file,
            hit,
            relation: tr(ambiguous ? 'Ambiguous citation' : 'Cited by'),
          });
    }
  return links;
}

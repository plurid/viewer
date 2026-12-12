import type { Reference } from './reference';
import { bibliographyBytes } from './formats';

/** Resolve forward references once. Shared data never supplies a child's own identifiers. */
export function inherit(entries: Reference[]) {
  const keys = new Map<string, Reference | null>();
  for (const entry of entries)
    if (entry.key) keys.set(entry.key, keys.has(entry.key) ? null : entry);
  const resolved = new Set<Reference>();
  const visiting = new Set<Reference>();
  let budget = bibliographyBytes;
  function visit(entry: Reference): boolean {
    if (resolved.has(entry))
      return !entry.issues.some((issue) => issue.startsWith('Unresolved reference '));
    if (visiting.has(entry) || visiting.size >= 16) return false;
    visiting.add(entry);
    const parents = (entry.xdata ?? '')
      .split(',', 16)
      .map((key) => key.trim())
      .filter(Boolean);
    if (entry.crossref) parents.push(entry.crossref);
    for (const key of parents) {
      const parent = keys.get(key);
      if (!parent || !visit(parent)) {
        entry.issues.push('Unresolved reference ' + key);
        continue;
      }
      for (const field of [
        'date',
        'publication',
        'publisher',
        'volume',
        'issue',
        'isbn',
      ] as const) {
        if (entry[field]) continue;
        const value =
          field === 'publication' &&
          key === entry.crossref &&
          ['inbook', 'incollection', 'inproceedings', 'conference'].includes(entry.type)
            ? parent.title || parent.publication
            : parent[field];
        if (!value) continue;
        budget -= value.length;
        if (budget < 0) throw new RangeError('Inheritance limit');
        entry[field] = value;
      }
    }
    visiting.delete(entry);
    resolved.add(entry);
    return !entry.issues.some((issue) => issue.startsWith('Unresolved reference '));
  }
  for (const entry of entries) visit(entry);
}

import type { Reference } from './reference';
import { searchText } from './tex';

function stem(entry: Reference) {
  const first = entry.authors.slice(0, 256).split(/;| and /i, 1)[0]!;
  const surname = first.includes(',') ? first.split(',')[0]! : first.trim().split(/\s+/).at(-1)!;
  const author = searchText(surname)
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .slice(0, 32);
  const title = searchText(entry.title.slice(0, 120)).match(/[\p{L}\p{N}]+/u)?.[0];
  return (author || title || 'ref') + (entry.date.match(/\d{4}/)?.[0] ?? '');
}

/** Reserve keys from all the libraries before naming collisions in the combined output. */
export function exportRecords(entries: Reference[]) {
  const reserved = new Set(entries.map((entry) => entry.citationKey));
  if (reserved.size === entries.length) return entries;
  const counts = new Map<string, number>();
  return entries.map((entry) => {
    const key = entry.citationKey!;
    let count = counts.get(key) ?? 0;
    let citationKey = key;
    if (count) {
      do citationKey = key.slice(0, 248) + '-' + ++count;
      while (reserved.has(citationKey));
      reserved.add(citationKey);
    }
    counts.set(key, count || 1);
    return citationKey === key ? entry : { ...entry, citationKey };
  });
}

export function isBibTeXKey(key: string) {
  return key.length <= 256 && /^[\p{L}\p{N}._:+/-]{1,256}$/u.test(key);
}

/** Allocate once in file order. Filtering and sorting must never change generated keys. */
export function assignKeys(entries: Reference[]) {
  const used = new Set(entries.map((entry) => entry.key));
  const counts = new Map<string, number>();
  for (const entry of entries) {
    if (entry.key && isBibTeXKey(entry.key) && !entry.issues.includes('Duplicate key')) {
      entry.citationKey = entry.key;
      continue;
    }
    const base = stem(entry);
    let next = counts.get(base) ?? 0;
    let key = base;
    while (used.has(key)) key = base + '-' + ++next;
    counts.set(base, next);
    used.add(key);
    entry.citationKey = key;
  }
}

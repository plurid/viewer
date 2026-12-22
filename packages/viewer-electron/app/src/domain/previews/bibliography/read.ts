import { arxivID } from './identifiers';
import { plural } from '@/domain/plural';
import { assignKeys } from './keys';
import { inherit } from './inherit';
import { searchText } from './tex';
import { bibtex } from './bibtex';
import { tagged } from './tagged';
import { csl } from './csl';
import type { Reference } from './reference';
import { referenceLimit } from './reference';

export interface Bibliography {
  entries: Reference[];
  notice?: string;
}

export function prepareReferences(entries: Reference[]) {
  const seen = new Map<string, Reference>();
  for (const entry of entries) {
    if (!entry.title) entry.issues.push('Missing title');
    if (!entry.authors) entry.issues.push('Missing author or editor');
    if (!entry.date) entry.issues.push('Missing date');
    entry.doi = entry.doi?.replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '').trim();
    if (!entry.arxiv && entry.url) entry.arxiv = arxivID(entry.url);
    const year = entry.date.match(/\d{4}/)?.[0];
    if (year && entry.title && entry.authors) {
      const match =
        'work ' +
        searchText(entry.title + ' ' + entry.authors).replace(/[^\p{L}\p{N}]+/gu, ' ') +
        year;
      const previous = seen.get(match);
      if (!previous) seen.set(match, entry);
      else if (
        !(entry.doi && previous.doi) &&
        !(entry.pmid && previous.pmid) &&
        (!entry.key || entry.key !== previous.key)
      ) {
        const warning = 'Possible duplicate';
        if (!previous.issues.includes(warning)) previous.issues.push(warning);
        entry.issues.push(warning);
      }
    }
    for (const [field, value] of [
      ['key', entry.key],
      ['DOI', entry.doi],
      ['PMID', entry.pmid],
    ]) {
      if (!value) continue;
      const key = field + ' ' + (field === 'DOI' ? value.toLowerCase() : value);
      const earlier = seen.get(key);
      if (!earlier) {
        seen.set(key, entry);
        continue;
      }
      const message = 'Duplicate ' + field;
      if (!earlier.issues.includes(message)) earlier.issues.push(message);
      entry.issues.push(message);
    }
  }
  assignKeys(entries);
}

export function readBibliography(text: string, extension: string): Bibliography {
  const entries: Reference[] = [];
  const notices: string[] = [];
  const shared: Reference[] = [];
  let skipped = 0;
  const source = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  try {
    const records =
      extension === 'json'
        ? csl(JSON.parse(source) as unknown)
        : ['ris', 'enw', 'nbib'].includes(extension)
          ? tagged(source, extension)
          : bibtex(source);
    for (const record of records) {
      if (!record) {
        skipped++;
        continue;
      }
      if (entries.length >= referenceLimit) {
        notices.push('Showing the first ' + plural(referenceLimit, 'reference') + '.');
        break;
      }
      if (record.type === 'xdata' && extension.startsWith('bib')) {
        if (shared.length >= referenceLimit) throw new RangeError('Shared record limit');
        shared.push(record);
      } else entries.push(record);
    }
    if (extension.startsWith('bib')) inherit([...entries, ...shared]);
  } catch {
    notices.push(
      extension === 'json'
        ? 'The citation data is not valid JSON.'
        : 'The bibliography exceeds the string expansion limit.',
    );
  }
  if (skipped) notices.push('Skipped ' + plural(skipped, 'unreadable record') + '.');
  if (!entries.length && !notices.length)
    notices.push('No references found. Showing the file as text.');
  prepareReferences(entries);
  return { entries, notice: notices.join(' ') || undefined };
}

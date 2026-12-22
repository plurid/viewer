import { tr } from '@/domain/language/text';
import { arxivID, identifier } from './identifiers';
import type { Reference } from './reference';
import { searchText } from './tex';

export interface Paper {
  title?: string;
  authors?: string;
  doi?: string;
  pmid?: string;
  arxiv?: string;
  isbn?: string;
  abstract?: string;
}

export function paperInfo(info: Record<string, unknown>, text: string): Paper {
  function field(key: string) {
    const value = info[key];
    return typeof value === 'string' ? value.trim().slice(0, 2000) : '';
  }
  const first = text.slice(0, 16000);
  const identifiers = [
    field('DOI'),
    field('arXiv') && 'arXiv:' + field('arXiv'),
    field('ISBN') && 'ISBN ' + field('ISBN'),
    field('PMID') && 'PMID ' + field('PMID'),
    field('Subject'),
    field('Keywords'),
    first,
  ].join('\n');
  const abstract = first
    .split(/\babstract\b\s*[:.\u2014-]?\s*/i, 2)[1]
    ?.split(/\b(?:keywords|introduction|index terms)\b/i, 1)[0]
    ?.trim();
  const book = identifiers.match(
    /\bISBN(?:-1[03])?\s*:?\s*((?:97[89][ -]?)?(?:\d[ -]?){9}[\dX])\b/i,
  )?.[1];
  const isbn = book && identifier(book);
  return {
    isbn: isbn && isbn.kind === 'isbn' ? isbn.value : undefined,
    arxiv: arxivID(
      identifiers
        .match(/\barxiv(?:\s*:\s*|\.org\/(?:abs|pdf)\/)([\w./-]+)/i)?.[1]
        ?.replace(/\.$/, '') ?? '',
    ),
    title: field('Title') || undefined,
    authors: field('Author') || undefined,
    doi: identifiers.match(/\b10\.\d{4,9}\/[^\s<>"']+/i)?.[0].replace(/[.,;:]+$/, ''),
    pmid: identifiers.match(/\bPMID\s*:?\s*(\d{1,12})\b/i)?.[1],
    abstract: (abstract || field('Abstract')).slice(0, 2500) || undefined,
  };
}

function normal(value: string) {
  return searchText(value)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function paperMatcher(entry: Reference) {
  const doi = entry.doi?.toLowerCase();
  const key = entry.key?.toLowerCase();
  const title = normal(entry.title);
  const attachments = new Set(
    entry.file?.split(';', 100).map((value) =>
      value
        .trim()
        .replace(/:application\/pdf$|:pdf$/i, '')
        .split(/[\\/:]/)
        .at(-1)
        ?.toLowerCase(),
    ),
  );
  return (name: string, info?: Paper) => {
    if (doi && info?.doi) return doi === info.doi.toLowerCase() ? 'DOI' : undefined;
    if (entry.pmid && info?.pmid) return entry.pmid === info.pmid ? 'PMID' : undefined;
    if (attachments.has(name.toLowerCase())) return 'File name';
    const stem = name.replace(/\.pdf$/i, '');
    if (key && key === stem.toLowerCase()) return 'Citation key';
    if (title && normal(stem) === title) return 'Title';
    if (title && info?.title && normal(info.title) === title) return tr('PDF title');
  };
}

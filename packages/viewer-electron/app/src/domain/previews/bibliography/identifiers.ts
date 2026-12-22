import { tr } from '@/domain/language/text';
export const providers = {
  doi: { label: tr('DOI'), name: 'Crossref', host: 'api.crossref.org' },
  pmid: { label: tr('PMID'), name: 'PubMed', host: 'eutils.ncbi.nlm.nih.gov' },
  arxiv: { label: 'arXiv ID', name: 'arXiv', host: 'export.arxiv.org' },
  isbn: { label: tr('ISBN'), name: 'Open Library', host: 'openlibrary.org' },
};
export type IdentifierKind = keyof typeof providers;
export interface Identifier {
  kind: IdentifierKind;
  value: string;
}

function validISBN(value: string) {
  if (/^\d{9}[\dX]$/.test(value))
    return (
      [...value].reduce((sum, c, i) => sum + (c === 'X' ? 10 : Number(c)) * (10 - i), 0) % 11 === 0
    );
  return (
    /^97[89]\d{10}$/.test(value) &&
    [...value].reduce((sum, c, i) => sum + Number(c) * (i % 2 ? 3 : 1), 0) % 10 === 0
  );
}

export function arxivID(input: string) {
  return /^(?:arxiv:\s*|https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/)?((?:\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}|[a-z][a-z.-]{0,30}\/\d{2}(?:0[1-9]|1[0-2])\d{3})(?:v[1-9]\d*)?)(?:\.pdf)?$/i.exec(
    input.trim(),
  )?.[1];
}

export function identifier(input: string): Identifier | undefined {
  if (input.length > 512) return;
  const text = input.trim();
  const doi = text.replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '');
  if (/^10\.\d{4,9}\/[-._;()/:a-z0-9+]+$/i.test(doi) && !/(?:^|\/)\.{1,2}(?:\/|$)/.test(doi))
    return { kind: 'doi', value: doi };
  const pmid = /^(?:pmid:?\s*|https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/)?([1-9]\d{0,8})\/?$/i.exec(
    text,
  );
  if (pmid) return { kind: 'pmid', value: pmid[1]! };
  const arxiv = arxivID(text);
  if (arxiv) return { kind: 'arxiv', value: arxiv };
  const isbn = text
    .replace(/^isbn(?:-1[03])?:?\s*/i, '')
    .replace(/[ -]/g, '')
    .toUpperCase();
  if (validISBN(isbn)) return { kind: 'isbn', value: isbn };
}

export function recordIdentifiers(record: Partial<Record<IdentifierKind | 'url', string>>) {
  const found: Identifier[] = [];
  for (const field of ['doi', 'pmid', 'arxiv', 'isbn', 'url'] as const) {
    const value = record[field];
    if (!value) continue;
    const id = identifier(value);
    if (
      id &&
      (id.kind === field || field === 'url') &&
      !found.some((item) => item.value === id.value)
    )
      found.push(id);
  }
  return found;
}

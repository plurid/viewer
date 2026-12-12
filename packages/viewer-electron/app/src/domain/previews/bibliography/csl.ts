import type { CslName } from '@citestyle/types';
import type { Records } from './reference';

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function scalar(value: unknown) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}
function contributors(value: unknown): CslName[] {
  if (!Array.isArray(value)) return [];
  return value.filter(object).flatMap((name) => {
    if (scalar(name.literal)) return [{ literal: scalar(name.literal) }] as CslName[];
    if (!scalar(name.family) && !scalar(name.given)) return [];
    return [
      {
        family: scalar(name.family) || undefined,
        given: scalar(name.given) || undefined,
        suffix: scalar(name.suffix) || undefined,
        'non-dropping-particle': scalar(name['non-dropping-particle']) || undefined,
        'dropping-particle': scalar(name['dropping-particle']) || undefined,
      },
    ];
  });
}
function dateParts(value: unknown) {
  if (!object(value)) return;
  const dates = value['date-parts'];
  if (!Array.isArray(dates) || !Array.isArray(dates[0])) return;
  const parts = dates[0].slice(0, 3).map((part) => Number(scalar(part)));
  return parts.length && parts.every(Number.isSafeInteger) ? parts : undefined;
}
function names(value: unknown) {
  if (!Array.isArray(value)) return '';
  return value
    .flatMap((person) =>
      object(person)
        ? [
            scalar(person.literal) ||
              [
                scalar(person.given),
                scalar(person['non-dropping-particle']),
                scalar(person.family),
                scalar(person.suffix),
              ]
                .filter(Boolean)
                .join(' '),
          ]
        : [],
    )
    .filter(Boolean)
    .join('; ');
}
function issued(value: unknown) {
  if (!object(value)) return scalar(value);
  const parts = value['date-parts'];
  return Array.isArray(parts) && Array.isArray(parts[0])
    ? scalar(parts[0][0])
    : scalar(value.literal) || scalar(value.raw);
}

/** Require citation-specific structure before offering References on an ordinary JSON file. */
export function looksLikeCSL(root: unknown) {
  const first = Array.isArray(root) ? root[0] : root;
  return (
    object(first) &&
    !!scalar(first.id) &&
    !!scalar(first.type) &&
    (!!names(first.author) ||
      !!names(first.editor) ||
      !!scalar(first.DOI) ||
      !!scalar(first['container-title'])) &&
    (!!scalar(first.title) || !!issued(first.issued))
  );
}

export function* csl(root: unknown): Records {
  for (const item of Array.isArray(root) ? root : [root]) {
    if (!object(item) || !scalar(item.type)) {
      yield undefined;
      continue;
    }
    const authors = names(item.author);
    yield {
      type: scalar(item.type),
      key: scalar(item.id),
      title: scalar(item.title),
      authors: authors || names(item.editor),
      editorOnly: !authors && !!names(item.editor),
      contributors: contributors(authors ? item.author : item.editor),
      dateParts: dateParts(item.issued),
      date: issued(item.issued),
      publication: scalar(item['container-title']) || scalar(item['collection-title']),
      publisher: scalar(item.publisher),
      volume: scalar(item.volume),
      issue: scalar(item.issue),
      pages: scalar(item.page),
      doi: scalar(item.DOI),
      url: scalar(item.URL),
      isbn: scalar(item.ISBN),
      keywords: Array.isArray(item.keyword)
        ? item.keyword.map(scalar).join('; ')
        : scalar(item.keyword),
      abstract: scalar(item.abstract),
      pmid: scalar(item.PMID),
      issues: [],
    };
  }
}

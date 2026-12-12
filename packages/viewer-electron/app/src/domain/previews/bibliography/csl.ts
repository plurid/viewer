import type { Records } from './reference';

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function scalar(value: unknown) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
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
    yield {
      type: scalar(item.type),
      key: scalar(item.id),
      title: scalar(item.title),
      authors: names(item.author) || names(item.editor),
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

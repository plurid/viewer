import type { CslItem, CslName, CslItemType } from '@citestyle/types';
import type { Reference } from './reference';

export const conversions = ['BibTeX', 'RIS', 'CSL JSON', 'EndNote', 'PubMed'];
export const styles = ['APA', 'MLA', 'Chicago', 'IEEE', 'Vancouver'];

function names(entry: Reference) {
  return entry.authors
    .split(/;|\band\b/i)
    .map((name) => name.trim())
    .filter(Boolean);
}
function person(name: string): CslName {
  if (name.includes(',')) {
    const parts = name.split(',').map((part) => part.trim());
    return {
      family: parts[0],
      given: parts.at(-1),
      suffix: parts.length > 2 ? parts[1] : undefined,
    };
  }
  const parts = name.split(/\s+/);
  if (parts.length === 1) return { literal: name };
  const family = parts.pop();
  return { family, given: parts.join(' ') };
}

const kinds: [RegExp, CslItemType, string, string, string][] = [
  [/^(book|monograph|proceedings)$/, 'book', 'book', 'BOOK', 'Book'],
  [
    /^(chap|incollection|inbook|chapter|book section)$/,
    'chapter',
    'incollection',
    'CHAP',
    'Book Section',
  ],
  [
    /^(conf|cpaper|conference|inproceedings|paper-conference|conference paper)$/,
    'paper-conference',
    'inproceedings',
    'CPAPER',
    'Conference Paper',
  ],
  [/thes/, 'thesis', 'phdthesis', 'THES', 'Thesis'],
  [/report|^rprt$/, 'report', 'techreport', 'RPRT', 'Report'],
  [/web|^elec$|online/, 'webpage', 'misc', 'ELEC', 'Web Page'],
  [/^data/, 'dataset', 'misc', 'DATA', 'Dataset'],
  [/article|journal|^jour$/, 'article-journal', 'article', 'JOUR', 'Journal Article'],
];
function kind(entry: Reference): [RegExp, CslItemType, string, string, string] {
  return (
    kinds.find(([pattern]) => pattern.test(entry.type.toLowerCase())) ?? [
      /./,
      'article',
      'misc',
      'GEN',
      'Generic',
    ]
  );
}
export function toCSL(entry: Reference): CslItem {
  const people = entry.contributors?.length ? entry.contributors : names(entry).map(person);
  const year = entry.date.match(/\d{4}/)?.[0];
  return {
    id: entry.citationKey || entry.key || 'ref',
    type: kind(entry)[1],
    title: entry.title,
    [entry.editorOnly ? 'editor' : 'author']: people.length ? people : undefined,
    issued: year
      ? { 'date-parts': [entry.dateParts ?? [Number(year)]] }
      : entry.date
        ? { literal: entry.date }
        : undefined,
    'container-title': entry.publication || undefined,
    publisher: entry.publisher || undefined,
    volume: entry.volume || undefined,
    issue: entry.issue || undefined,
    page: entry.pages || undefined,
    DOI: entry.doi || undefined,
    URL: entry.url || undefined,
    ISBN: entry.isbn || undefined,
    PMID: entry.pmid || undefined,
    abstract: entry.abstract || undefined,
    keyword: entry.keywords || undefined,
  };
}

function oneLine(value: string) {
  return value.replace(/[\r\n\u2028\u2029]+/g, ' ').trim();
}
function bib(entry: Reference) {
  const type = kind(entry)[2];
  const fields: Record<string, string | undefined> = {
    title: entry.title,
    [entry.editorOnly ? 'editor' : 'author']: names(entry).join(' and '),
    year: entry.date.match(/\d{4}/)?.[0] ?? entry.date,
    [type === 'article' ? 'journal' : 'booktitle']: entry.publication,
    publisher: entry.publisher,
    volume: entry.volume,
    number: entry.issue,
    pages: entry.pages?.replace(/–/g, '--'),
    doi: entry.doi,
    url: entry.url,
    isbn: entry.isbn,
    pmid: entry.pmid,
    archivePrefix: entry.arxiv ? 'arXiv' : undefined,
    eprint: entry.arxiv,
    keywords: entry.keywords,
    abstract: entry.abstract,
  };
  return (
    '@' +
    type +
    '{' +
    entry.citationKey +
    ',\n' +
    Object.entries(fields)
      .flatMap(([key, value]) =>
        value
          ? [
              '  ' +
                key +
                ' = {' +
                oneLine(value).replace(/[\\{}&%_$#]/g, (c) =>
                  c === '\\' ? '\\textbackslash{}' : '\\' + c,
                ) +
                '}',
            ]
          : [],
      )
      .join(',\n') +
    '\n}'
  );
}

function tagged(entry: Reference, format: string) {
  const ris = format === 'RIS',
    end = format === 'EndNote';
  const lines: string[] = [];
  function add(tag: string, value?: string) {
    if (!value) return;
    lines.push((end ? '%' + tag + ' ' : tag.padEnd(4) + '- ') + oneLine(value));
  }
  if (ris) {
    add('TY', kind(entry)[3]);
    add('ID', entry.citationKey);
  } else if (end) {
    add('0', kind(entry)[4]);
    add('F', entry.citationKey);
  } else {
    if (!entry.pmid) throw new Error('PubMed export needs a PMID for every reference.');
    add('PMID', entry.pmid);
    add('PT', kind(entry)[4]);
  }
  add(end ? 'T' : 'TI', entry.title);
  for (const name of names(entry))
    add(
      ris ? (entry.editorOnly ? 'ED' : 'AU') : end ? (entry.editorOnly ? 'E' : 'A') : 'FAU',
      name,
    );
  add(ris ? 'PY' : end ? 'D' : 'DP', entry.date);
  add(ris ? 'JF' : end ? 'J' : 'JT', entry.publication);
  add(ris ? 'VL' : end ? 'V' : 'VI', entry.volume);
  add(ris ? 'IS' : end ? 'N' : 'IP', entry.issue);
  add(ris ? 'SP' : end ? 'P' : 'PG', entry.pages);
  add(end ? 'X' : 'AB', entry.abstract);
  add(ris ? 'KW' : end ? 'K' : 'OT', entry.keywords);
  if (ris || end) {
    add(ris ? 'PB' : 'I', entry.publisher);
    add(ris ? 'DO' : 'R', entry.doi);
    add(ris ? 'UR' : 'U', entry.url);
    add(ris ? 'SN' : '@', entry.isbn);
  } else if (entry.doi) add('LID', entry.doi + ' [doi]');
  if (ris) lines.push('ER  -');
  return lines.join('\n');
}

export function checkedCitationText(value: string) {
  if (!value.trim()) throw new Error('There is too little information to format this reference.');
  if (value.length > 16 * 1024 * 1024)
    throw new Error(
      'The bibliography exceeds the clipboard limit. Choose a smaller library or a shorter format.',
    );
  return value;
}

export function convert(entries: Reference[], format: string) {
  if (!conversions.includes(format)) throw new Error('Choose a bibliography format.');
  return format === 'CSL JSON'
    ? JSON.stringify(entries.map(toCSL), null, 2)
    : entries
        .map((entry) => (format === 'BibTeX' ? bib(entry) : tagged(entry, format)))
        .join('\n\n');
}

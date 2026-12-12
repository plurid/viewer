import { describe, expect, it, vi } from 'vitest';
import { createResourceHandlers } from '../src/desktop/ipc/resource-handlers';
import { methodWindows, schemas } from '../src/desktop/ipc/schemas';
import { MetadataLookups } from '../src/desktop/previews/metadata';
import { identifier, recordIdentifiers } from '../src/domain/previews/bibliography/identifiers';
import { paperInfo } from '../src/domain/previews/bibliography/papers';
import { readBibliography } from '../src/domain/previews/bibliography/read';
import { convert } from '../src/domain/previews/bibliography/convert';
import { referenceQuery, libraryIndex } from '../src/domain/previews/bibliography/catalog';
import type { FileEntry } from '../src/domain/contracts';

const token = crypto.randomUUID();
const atom =
  '<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>http://arxiv.org/abs/hep-th/9901001v2</id><title>Field &amp;   wave</title><published>1999-01-03T00:00:00Z</published><author><name>Mar Li</name></author><arxiv:doi>10.1234/fields</arxiv:doi></entry></feed>';

describe('publication identifiers', () => {
  it.each([
    ['https://dx.doi.org/10.1234/a.b(5)', 'doi', '10.1234/a.b(5)'],
    ['PMID: 10009', 'pmid', '10009'],
    ['https://pubmed.ncbi.nlm.nih.gov/10009/', 'pmid', '10009'],
    ['arXiv:hep-th/9901001v2', 'arxiv', 'hep-th/9901001v2'],
    ['https://arxiv.org/pdf/2412.01234v3.pdf', 'arxiv', '2412.01234v3'],
    ['ISBN-10: 0-8044-2957-X', 'isbn', '080442957X'],
    ['ISBN 978-0-14-032872-1', 'isbn', '9780140328721'],
  ])('recognizes %s locally', (input, kind, value) => {
    expect(identifier(input)).toEqual({ kind, value });
    expect(schemas.lookupMetadata.safeParse([value, token]).success).toBe(true);
  });

  it.each([
    'https://host.invalid/10.1234/x',
    '10.1234/../secret',
    '10.1234/a?detail=notes',
    '10.1234/a\nb',
    '10.1234/' + 'x'.repeat(510),
    '9780140328720',
    '0804429571',
    '000',
    '9913.0001',
    '2412.12345,2412.54321',
    'PMID: 91,92',
  ])('rejects invalid input %s', async (input) => {
    expect(schemas.lookupMetadata.safeParse([input, token]).success).toBe(false);
    const request = vi.fn();
    await expect(new MetadataLookups(request).lookup(1, token, input)).rejects.toThrow(
      'identifier',
    );
    expect(request).not.toHaveBeenCalled();
  });

  it('finds arXiv and ISBN in PDF text, records, search and exported citations', () => {
    const arxiv = '2412.01234v2';
    const isbn = '9780140328721';
    const paper = paperInfo({}, 'arXiv:2412.01234v2 [cs.AI] ISBN 978-0-14-032872-1');
    expect(recordIdentifiers(paper)).toEqual([
      { kind: 'arxiv', value: arxiv },
      { kind: 'isbn', value: isbn },
    ]);
    const entries = readBibliography(
      '@misc{first,eprint={2412.01234v2},archivePrefix={arXiv},isbn={9780140328721}}\n@misc{second,url={https://arxiv.org/abs/2412.01234v2}}\n@misc{third,eprint={2412.01234v2},eprinttype={other}}',
      'bib',
    ).entries;
    expect(entries.map((item) => item.arxiv)).toEqual([arxiv, arxiv, undefined]);
    const rows = libraryIndex([{ file: { name: 'papers.bib' } as FileEntry, entries }]);
    expect(rows.filter(referenceQuery('has:arxiv isbn:9780140328721'))).toHaveLength(1);
    expect(rows.filter(referenceQuery('arxiv:2412 -has:isbn'))).toHaveLength(1);
    expect(readBibliography(convert(entries, 'BibTeX'), 'bib').entries[0]?.arxiv).toBe(arxiv);
  });
});

describe('publication metadata service', () => {
  it('only accepts a single identifier and request ID from a person in Viewer', () => {
    expect(methodWindows.lookupMetadata).toBe('viewer');
    expect(schemas.lookupMetadata.safeParse(['42', token, { path: '/paper.pdf' }]).success).toBe(
      false,
    );
    for (const isAgent of [undefined, () => true]) {
      const handlers = createResourceHandlers({ isAgent } as Parameters<
        typeof createResourceHandlers
      >[0]);
      expect(() => handlers.lookupMetadata(['42', token], 2)).toThrow('person');
    }
  });

  it.each([
    [
      '10.1234/river',
      'https://api.crossref.org/works/10.1234/river',
      JSON.stringify({
        message: {
          DOI: '10.1234/River',
          type: 'journal-article',
          title: ['Rivers'],
          author: [{ given: 'May', family: 'Li' }],
          issued: { 'date-parts': [[2020, 3]] },
          'container-title': ['Field Reports'],
          private: 'unrelated',
        },
      }),
      {
        title: 'Rivers',
        publication: 'Field Reports',
        authors: 'May Li',
        dateParts: [2020, 3],
        citationKey: 'li2020',
      },
    ],
    [
      '12345',
      'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=12345&retmode=json',
      JSON.stringify({
        result: {
          12345: {
            uid: '12345',
            title: 'Spring',
            authors: [{ name: 'Li M' }],
            articleids: [{ idtype: 'doi', value: '10.1234/spring' }],
          },
        },
      }),
      {
        title: 'Spring',
        pmid: '12345',
        doi: '10.1234/spring',
        authors: 'Li, M',
        citationKey: 'li',
      },
    ],
    [
      'hep-th/9901001',
      'https://export.arxiv.org/api/query?id_list=hep-th%2F9901001',
      atom,
      {
        title: 'Field & wave',
        arxiv: 'hep-th/9901001v2',
        authors: 'Mar Li',
        date: '1999-01-03',
        doi: '10.1234/fields',
      },
    ],
    [
      '9780140328721',
      'https://openlibrary.org/api/books?bibkeys=ISBN:9780140328721&jscmd=data&format=json',
      JSON.stringify({
        'ISBN:9780140328721': {
          title: 'Waves',
          publish_date: '1997',
          authors: [{ name: 'May Li' }],
          publishers: [{ name: 'Ocean Press' }],
        },
      }),
      {
        title: 'Waves',
        type: 'book',
        isbn: '9780140328721',
        publisher: 'Ocean Press',
        citationKey: 'li1997',
      },
    ],
  ] as const)(
    'sends %s only to the intended service and reads the matching record',
    async (value, url, body, expected) => {
      const request = vi.fn<typeof fetch>(async () => new Response(body));
      const service = new MetadataLookups(request);
      const record = await service.lookup(1, token, value);
      expect(request).toHaveBeenCalledWith(
        url,
        expect.objectContaining({
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
        }),
      );
      expect(request.mock.calls[0]?.[1]?.body).toBeUndefined();
      expect(record).toMatchObject(expected);
      expect(JSON.stringify(record)).not.toContain('unrelated');
      await expect(service.lookup(2, token, value)).rejects.toThrow('Wait');
      expect(request).toHaveBeenCalledOnce();
    },
  );

  it.each([
    [
      '10.1234/a',
      JSON.stringify({ message: { DOI: '10.1234/b', type: 'article', title: ['Other'] } }),
    ],
    ['1234', JSON.stringify({ result: { 1234: { uid: '4567', title: 'Other' } } })],
    ['9780140328721', '{}'],
    ['hep-th/9901001v1', atom],
    ['hep-th/9901001', '<!DOCTYPE feed>' + atom],
  ])('refuses unmatched or malformed records for %s', async (value, body) => {
    const service = new MetadataLookups(async () => new Response(body));
    await expect(service.lookup(1, token, value)).rejects.toThrow('No matching');
  });

  it.each([
    [
      new Response('', { status: 302, headers: { location: 'https://example.invalid' } }),
      'unavailable',
    ],
    [new Response('', { status: 429 }), 'limiting'],
    [new Response('', { status: 404 }), 'No matching'],
    [new Response('private response body'), 'Could not read'],
    [new Response('a'.repeat(2_000_001)), 'size limit'],
  ] as const)('does not retry or disclose unsuccessful replies', async (response, problem) => {
    const request = vi.fn(async () => response);
    await expect(new MetadataLookups(request).lookup(1, token, '42')).rejects.toThrow(problem);
    expect(request).toHaveBeenCalledOnce();
  });

  it('cancels a pending lookup only for the originating window and request', async () => {
    const request = vi.fn<typeof fetch>(async () => new Response(new ReadableStream()));
    const service = new MetadataLookups(request);
    const pending = service.lookup(1, token, '1234');
    service.cancel(2, token);
    service.cancel(1, crypto.randomUUID());
    const signal = request.mock.calls[0]?.[1]?.signal;
    expect(signal?.aborted).toBe(false);
    service.cancel(1, token);
    expect(signal?.aborted).toBe(true);
    await expect(pending).rejects.toThrow('canceled');
  });
});

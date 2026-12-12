import { describe, it, expect, vi } from 'vitest';
import { createResourceHandlers } from '../src/desktop/ipc/resource-handlers';
import { methodWindows, schemas } from '../src/desktop/ipc/schemas';
import { ZoteroLibrary } from '../src/desktop/previews/zotero';
import { convert } from '../src/domain/previews/bibliography/convert';

const requestID = crypto.randomUUID();
const items = { kind: 'references', requestID } as const;
const catalog = { kind: 'collections', requestID } as const;
const cancel = { kind: 'cancel', requestID } as const;
const headers = {
  'Zotero-API-Version': '3',
  'Last-Modified-Version': '23',
  'Zotero-Server-ID': 'example',
};
function page(rows: unknown[], total = rows.length, version = '23') {
  return Response.json(rows, {
    headers: { ...headers, 'Total-Results': String(total), 'Last-Modified-Version': version },
  });
}

describe('local Zotero library', () => {
  it('only accepts read and cancel requests scoped to a person in Viewer', () => {
    expect(methodWindows.zotero).toBe('viewer');
    for (const input of [
      { ...items, collection: '../../all' },
      { ...catalog, url: 'https://example.org' },
      { ...items, path: '/tmp/private' },
      { ...items, method: 'POST' },
      { ...items, kind: 'write' },
      { ...items, group: 123 },
      { ...items, requestID: 'wrong' },
    ])
      expect(schemas.zotero.safeParse([input]).success).toBe(false);
    for (const isAgent of [undefined, () => true]) {
      const handlers = createResourceHandlers({ isAgent } as Parameters<
        typeof createResourceHandlers
      >[0]);
      expect(() => handlers.zotero([catalog], 1)).toThrow('person');
    }
  });

  it('lists only collection names, keys and parents on the loopback API', async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      page([
        { key: 'ABCD1234', data: { name: 'Library', parentCollection: false } },
        {
          key: 'ABCD1235',
          data: { name: 'Rivers', parentCollection: 'ABCD1234', relations: 'private' },
          links: { self: { href: 'https://example.invalid' } },
        },
      ]),
    );
    expect(await new ZoteroLibrary(fetcher).run(1, catalog)).toEqual({
      kind: 'collections',
      limited: false,
      collections: [
        { key: 'ABCD1234', name: 'Library' },
        { key: 'ABCD1235', name: 'Rivers', parent: 'ABCD1234' },
      ],
    });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledWith(
      'http://127.0.0.1:23119/api/users/0/collections?format=json&limit=100&start=0',
      expect.objectContaining({
        method: 'GET',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      }),
    );
    expect(fetcher.mock.calls[0]?.[1]?.headers).toEqual({
      Accept: 'application/json',
      'Zotero-API-Version': '3',
    });
  });

  it('reads just a selected collection and keeps publication details separate from Zotero item IDs and notes', async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      page([
        {
          key: 'ABCD1234',
          data: {
            itemType: 'journalArticle',
            title: 'Spring',
            date: '2025',
            creators: [
              { creatorType: 'author', firstName: 'Mei', lastName: 'Li' },
              { creatorType: 'author', name: 'River Lab' },
              { creatorType: 'editor', name: 'Other' },
            ],
            publicationTitle: 'Hydrology',
            DOI: 'https://doi.org/10.1234/river',
            tags: [{ tag: 'Seasonal' }],
            abstractNote: 'Info',
            extra: 'Citation Key: li25\nprivate\nPMID: 12345\narXiv: 2412.01234',
            path: '/private/file.pdf',
          },
        },
        {
          key: 'EFGH3456',
          data: {
            itemType: 'bookSection',
            title: 'Ice',
            date: '2020',
            bookTitle: 'A river',
            creators: [{ creatorType: 'editor', name: 'Mer' }],
            ISBN: '9780140328721',
            citationKey: 'ice2020',
            extra: 'Citation Key: other',
          },
        },
        ...['note', 'attachment', 'annotation', 'book', 'journalArticle'].map((itemType, i) => ({
          key: 'ABCU000' + i,
          data: {
            itemType,
            title: 'private',
            parentItem: i === 3 ? 'ABCD1234' : false,
            deleted: i === 4,
          },
        })),
      ]),
    );
    const reply = await new ZoteroLibrary(fetcher).run(1, { ...items, collection: 'BOOK2345' });
    if (reply.kind !== 'references') throw Error('Missing references');
    const url = new URL(String(fetcher.mock.calls[0]?.[0]));
    expect(url.pathname).toBe('/api/users/0/collections/BOOK2345/items/top');
    expect(url.searchParams.getAll('itemType')).toEqual(['-attachment', '-note', '-annotation']);
    expect(reply.entries).toHaveLength(2);
    expect(reply.entries[0]).toMatchObject({
      type: 'journal article',
      key: 'li25',
      citationKey: 'li25',
      doi: '10.1234/river',
      pmid: '12345',
      arxiv: '2412.01234',
      abstract: 'Info',
      authors: 'Mei Li; River Lab',
      publication: 'Hydrology',
      keywords: 'Seasonal',
    });
    expect(reply.entries[1]).toMatchObject({
      key: 'ice2020',
      type: 'chapter',
      isbn: '9780140328721',
      editorOnly: true,
    });
    expect(JSON.stringify(reply)).not.toMatch(/private|ABCD1234|EFGH3456/);
    expect(convert(reply.entries, 'BibTeX')).toContain('@incollection{ice2020,');
    expect(JSON.parse(convert(reply.entries, 'CSL JSON'))[0].author).toEqual([
      { given: 'Mei', family: 'Li' },
      { literal: 'River Lab' },
    ]);
  });

  const hundred = Array.from({ length: 100 }, (_, i) => ({
    key: String(i).padStart(8, 'A'),
    data: { itemType: 'book', title: 'Study', date: '2025' },
  }));
  it('pages locally, checks duplicates across pages and generates stable keys', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(page(hundred, 101))
      .mockResolvedValueOnce(page([{ key: 'ZZZZZZZZ', data: hundred[0]!.data }], 101));
    const result = await new ZoteroLibrary(fetcher).run(1, items);
    if (result.kind !== 'references') throw Error('Missing references');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1]?.[0]).toContain(
      '/users/0/items/top?format=json&limit=100&start=100',
    );
    expect(result.entries).toHaveLength(101);
    expect(result.entries[100]?.citationKey).toBe('study2025-100');
    expect(result.entries[100]?.issues).toContain('Missing author or editor');
  });

  it('stops after the collection limit and marks incomplete coverage', async () => {
    let n = 0;
    const fetcher = vi.fn<typeof fetch>(async () =>
      page(
        hundred.map(() => ({ key: String(++n).padStart(8, 'A'), data: { name: 'Set ' + n } })),
        2000,
      ),
    );
    const reply = await new ZoteroLibrary(fetcher).run(1, catalog);
    expect(reply).toMatchObject({ kind: 'collections', limited: true });
    expect(fetcher).toHaveBeenCalledTimes(10);
  });

  it.each(['changed', 'repeated'])(
    'rejects a %s page instead of mixing snapshots',
    async (reason) => {
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(page(hundred, 200))
        .mockResolvedValueOnce(page(hundred, 200, reason === 'changed' ? '24' : '23'));
      await expect(new ZoteroLibrary(fetcher).run(1, items)).rejects.toThrow('changed');
    },
  );

  it.each([
    [new Response('', { status: 403 }), 'Settings'],
    [
      new Response('', { status: 302, headers: { Location: 'https://example.org' } }),
      'could not read',
    ],
    [new Response('[]'), 'could not read'],
    [new Response('private response body', { headers }), 'could not read'],
    [new Response('[]', { headers: { ...headers, 'Content-Length': '4000001' } }), 'too large'],
    [page([{ key: 'private data' }]), 'could not read'],
  ] as const)(
    'refuses unavailable or unsafe responses without a fallback request',
    async (response, message) => {
      const fetcher = vi.fn(async () => response);
      await expect(new ZoteroLibrary(fetcher).run(1, items)).rejects.toThrow(message);
      expect(fetcher).toHaveBeenCalledOnce();
    },
  );

  it('cancels only the requesting window and allows a fresh read', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(new ReadableStream(), { headers }))
      .mockResolvedValueOnce(page([]));
    const reader = new ZoteroLibrary(fetcher);
    const read = reader.run(1, items);
    await reader.run(2, cancel);
    await reader.run(1, { ...cancel, requestID: crypto.randomUUID() });
    const signal = fetcher.mock.calls[0]?.[1]?.signal;
    expect(signal?.aborted).toBe(false);
    await expect(reader.run(1, catalog)).rejects.toThrow('Wait');
    await reader.run(1, cancel);
    expect(signal?.aborted).toBe(true);
    const retry = reader.run(1, items);
    await expect(read).resolves.toEqual({ kind: 'canceled' });
    await expect(retry).resolves.toMatchObject({ kind: 'references', entries: [] });
  });
});

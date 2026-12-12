import { z } from 'zod';
import type { Reference } from '../../domain/previews/bibliography/reference';
import { arxivID } from '../../domain/previews/bibliography/identifiers';
import { prepareReferences } from '../../domain/previews/bibliography/read';
import {
  zoteroKey,
  zoteroRequestSchema,
  type ZoteroRequest,
  type ZoteroReply,
  type ZoteroCollection,
} from '../../domain/previews/bibliography/zotero';
import { providerResponseBytes, ProviderResponseError } from '../models/provider-response';

const collection = z.object({
  name: z.string().trim().min(1).max(1024),
  parentCollection: z.union([zoteroKey, z.literal(false)]).optional(),
});
const creator = z.object({
  creatorType: z.string(),
  name: z.string().optional(),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
});
const item = z.object({
  itemType: z.string(),
  title: z.string().optional(),
  creators: z.array(creator).optional(),
  date: z.string().optional(),
  publicationTitle: z.string().optional(),
  bookTitle: z.string().optional(),
  proceedingsTitle: z.string().optional(),
  publisher: z.string().optional(),
  volume: z.string().optional(),
  issue: z.string().optional(),
  pages: z.string().optional(),
  DOI: z.string().optional(),
  ISBN: z.string().optional(),
  PMID: z.string().optional(),
  url: z.string().optional(),
  abstractNote: z.string().optional(),
  tags: z.array(z.object({ tag: z.string() })).optional(),
  citationKey: z.string().optional(),
  extra: z.string().optional(),
  repository: z.string().optional(),
  archiveID: z.string().optional(),
});
const object = z.object({
  key: zoteroKey,
  data: z
    .object({
      itemType: z.string().optional(),
      deleted: z.unknown().optional(),
      parentItem: z.unknown().optional(),
    })
    .passthrough(),
});

function reference(data: z.infer<typeof object>['data']): Reference | undefined {
  if (
    data.deleted ||
    data.parentItem ||
    ['attachment', 'annotation', 'note'].includes(data.itemType ?? '')
  )
    return;
  const record = item.parse(data);
  const creators = record.creators ?? [];
  const authors = creators.filter((c) =>
    ['author', 'inventor', 'director', 'artist', 'programmer', 'presenter', 'interviewee'].includes(
      c.creatorType,
    ),
  );
  const editors = creators.filter((c) => c.creatorType === 'editor');
  const people = authors.length ? authors : editors;
  const extra = new Map<string, string>();
  for (const line of record.extra?.split(/\r?\n/) ?? []) {
    const field = /^(Citation Key|PMID|arXiv|DOI|ISBN):\s*(.+)$/i.exec(line.trim());
    if (field) extra.set(field[1]!.toLowerCase(), field[2]!.trim());
  }
  return {
    key: record.citationKey || extra.get('citation key'),
    type:
      record.itemType === 'bookSection'
        ? 'chapter'
        : record.itemType === 'conferencePaper'
          ? 'conference paper'
          : record.itemType.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(),
    authors: people
      .map((c) => c.name || [c.firstName, c.lastName].filter(Boolean).join(' '))
      .join('; '),
    contributors: people.map((c) =>
      c.name ? { literal: c.name } : { given: c.firstName, family: c.lastName },
    ),
    editorOnly: !authors.length && !!editors.length,
    title: record.title ?? '',
    date: record.date ?? '',
    publication: record.publicationTitle || record.bookTitle || record.proceedingsTitle,
    publisher: record.publisher,
    volume: record.volume,
    issue: record.issue,
    pages: record.pages,
    doi: record.DOI || extra.get('doi'),
    isbn: record.ISBN || extra.get('isbn'),
    pmid: record.PMID || extra.get('pmid'),
    arxiv: arxivID(
      extra.get('arxiv') ||
        (record.repository?.toLowerCase() === 'arxiv' && record.archiveID) ||
        '',
    ),
    url: record.url,
    abstract: record.abstractNote,
    keywords: record.tags?.map((t) => t.tag).join('; '),
    issues: [],
  };
}

type ReadRequest = Exclude<ZoteroRequest, { kind: 'cancel' }>;
const pageSize = 100;
function pageURL(input: ReadRequest, start: number) {
  const path =
    input.kind === 'collections'
      ? 'collections'
      : (input.collection ? 'collections/' + input.collection + '/' : '') + 'items/top';
  const url = new URL('http://127.0.0.1:23119/api/users/0/' + path);
  url.searchParams.set('format', 'json');
  url.searchParams.set('limit', String(pageSize));
  url.searchParams.set('start', String(start));
  if (input.kind === 'references')
    for (const skip of ['attachment', 'note', 'annotation'])
      url.searchParams.append('itemType', '-' + skip);
  return url.href;
}

const changed = 'The Zotero library changed while Viewer was reading it. Reconnect and try again.';
const unreadable =
  'Viewer could not read this response from Zotero. Check the local API and try again.';
const large = 'This Zotero selection is too large. Choose a smaller collection.';
export class ZoteroLibrary {
  private pending = new Map<number, { id: string; controller: AbortController }>();
  constructor(private request: typeof fetch = fetch) {}

  async run(owner: number, request: ZoteroRequest): Promise<ZoteroReply> {
    const input = zoteroRequestSchema.parse(request);
    const previous = this.pending.get(owner);
    if (input.kind === 'cancel') {
      if (previous?.id === input.requestID) {
        this.pending.delete(owner);
        previous.controller.abort();
      }
      return { kind: 'canceled' };
    }
    if (previous) throw new Error('Wait for the current Zotero request to finish.');
    const controller = new AbortController();
    this.pending.set(owner, { id: input.requestID, controller });
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);
    try {
      return await this.read(input, signal);
    } catch (error) {
      if (controller.signal.aborted) return { kind: 'canceled' };
      if (signal.aborted)
        throw new Error(
          'Zotero took too long to respond. Choose a smaller collection or try again.',
        );
      if (error instanceof ProviderResponseError)
        throw new Error(error.problem === 'size' ? large : unreadable);
      if (error instanceof z.ZodError || error instanceof SyntaxError) throw new Error(unreadable);
      throw error;
    } finally {
      if (this.pending.get(owner)?.controller === controller) this.pending.delete(owner);
    }
  }

  private async read(input: ReadRequest, signal: AbortSignal): Promise<ZoteroReply> {
    const collections: ZoteroCollection[] = [];
    const entries: Reference[] = [];
    const seen = new Set<string>();
    const limit = input.kind === 'collections' ? 1000 : 5000;
    let remaining = 32_000_000;
    let version: string | undefined;
    let limited = false;
    for (let start = 0; start < limit; start += pageSize) {
      signal.throwIfAborted();
      const response = await this.request(pageURL(input, start), {
        method: 'GET',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal,
        headers: { Accept: 'application/json', 'Zotero-API-Version': '3' },
      }).catch(() => {
        throw new Error(
          'Could not reach Zotero. Open the Zotero desktop app on this computer and try again.',
        );
      });
      if (
        !response.ok ||
        response.redirected ||
        response.headers.get('Zotero-API-Version') !== '3'
      ) {
        void response.body?.cancel().catch(() => {});
        if (response.status === 403)
          throw new Error('Enable local access in Zotero Settings → Advanced, then try again.');
        if (response.status === 404 && input.kind === 'references' && input.collection)
          throw new Error('This Zotero collection is unavailable. Reconnect to update the list.');
        throw new Error(unreadable);
      }
      const signature = ['Zotero-Server-ID', 'Last-Modified-Version', 'Total-Results']
        .map((h) => response.headers.get(h))
        .join(':');
      if (version !== undefined && signature !== version) {
        void response.body?.cancel().catch(() => {});
        throw new Error(changed);
      }
      version = signature;
      const bytes = await providerResponseBytes(response, signal, Math.min(4_000_000, remaining));
      remaining -= bytes.length;
      const records: unknown = JSON.parse(bytes.toString('utf8'));
      if (!Array.isArray(records) || records.length > pageSize) throw new Error(unreadable);
      for (const row of records) {
        const { key, data } = object.parse(row);
        if (seen.has(key)) throw new Error(changed);
        seen.add(key);
        if (data.deleted) continue;
        if (input.kind === 'collections') {
          const { name, parentCollection } = collection.parse(data);
          collections.push({ key, name, parent: parentCollection || undefined });
        } else {
          const entry = reference(data);
          if (entry) entries.push(entry);
        }
      }
      const total = response.headers.get('Total-Results');
      if (total !== null && (!/^\d+$/.test(total) || Number(total) < seen.size))
        throw new Error(unreadable);
      if (total !== null && Number(total) === seen.size) break;
      if (records.length < pageSize) {
        if (total !== null && Number(total) > seen.size) throw new Error(changed);
        break;
      }
      if (seen.size === limit) limited = true;
    }
    if (input.kind === 'collections') return { kind: 'collections', collections, limited };
    prepareReferences(entries);
    return { kind: 'references', entries, limited };
  }
}

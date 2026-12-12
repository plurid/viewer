import { z } from 'zod';
import {
  identifier,
  providers,
  arxivID,
  type Identifier,
  type IdentifierKind,
} from '../../domain/previews/bibliography/identifiers';
import { assignKeys } from '../../domain/previews/bibliography/keys';
import type { Reference } from '../../domain/previews/bibliography/reference';
import { parseXML } from '../../domain/previews/data/xml';
import { child, children, localName, xmlText } from './office-xml';
import {
  providerResponseBytes,
  providerResponseJSON,
  ProviderResponseError,
} from '../models/provider-response';

const text = z.string().transform((value) => value.replace(/\s+/g, ' ').trim());
const names = z.array(z.object({ name: text })).optional();
const person = z.object({ given: text.optional(), family: text.optional(), name: text.optional() });
const date = z.object({ 'date-parts': z.array(z.array(z.number().int().nullable())) });
const work = z.object({
  DOI: text,
  title: z.array(text),
  type: text,
  author: z.array(person).optional(),
  editor: z.array(person).optional(),
  issued: date.optional(),
  'container-title': z.array(text).optional(),
  publisher: text.optional(),
  volume: text.optional(),
  issue: text.optional(),
  page: text.optional(),
  ISBN: z.array(text).optional(),
});
const article = z.object({
  uid: text,
  title: text,
  authors: names,
  pubdate: text.optional(),
  fulljournalname: text.optional(),
  source: text.optional(),
  volume: text.optional(),
  issue: text.optional(),
  pages: text.optional(),
  articleids: z.array(z.object({ idtype: text, value: text })).optional(),
});
const book = z.object({
  title: text,
  subtitle: text.optional(),
  authors: names,
  publishers: names,
  publish_date: text.optional(),
});

type Details = Omit<Reference, 'issues'>;

function parseRecord({ kind, value }: Identifier, data: unknown): Details | undefined {
  switch (kind) {
    case 'doi': {
      const item = z.object({ message: work }).parse(data).message;
      if (item.DOI.toLowerCase() !== value.toLowerCase()) return;
      const people = item.author?.length ? item.author : item.editor;
      const parts = item.issued?.['date-parts'][0]?.slice(0, 3);
      const dateParts = parts?.length && parts.every((part) => part !== null) ? parts : undefined;
      return {
        doi: item.DOI,
        title: item.title[0] ?? '',
        type: item.type === 'book-chapter' ? 'chapter' : item.type,
        authors:
          people?.map((p) => p.name || [p.given, p.family].filter(Boolean).join(' ')).join('; ') ??
          '',
        contributors: people?.map((p) =>
          p.name ? { literal: p.name } : { given: p.given, family: p.family },
        ),
        editorOnly: !item.author?.length && !!item.editor?.length,
        date: dateParts?.map((part) => String(part).padStart(2, '0')).join('-') ?? '',
        dateParts,
        publication: item['container-title']?.[0],
        publisher: item.publisher,
        volume: item.volume,
        issue: item.issue,
        pages: item.page,
        isbn: item.ISBN?.[0],
      };
    }
    case 'pmid': {
      const item = z.object({ result: z.object({ [value]: article }) }).parse(data).result[value];
      if (!item || item.uid !== value) return;
      return {
        pmid: value,
        title: item.title,
        type: 'article',
        date: item.pubdate ?? '',
        authors:
          item.authors?.map((a) => a.name.replace(/^(.+) ([A-Z]{1,6})$/, '$1, $2')).join('; ') ??
          '',
        publication: item.fulljournalname || item.source,
        volume: item.volume,
        issue: item.issue,
        pages: item.pages,
        doi: item.articleids?.find((i) => i.idtype === 'doi')?.value,
      };
    }
    case 'isbn': {
      const key = 'ISBN:' + value;
      const item = z.object({ [key]: book }).parse(data)[key];
      if (!item) return;
      return {
        isbn: value,
        title: [item.title, item.subtitle].filter(Boolean).join(': '),
        type: 'book',
        authors: item.authors?.map((a) => a.name).join('; ') ?? '',
        date: item.publish_date ?? '',
        publisher: item.publishers?.map((p) => p.name).join('; '),
      };
    }
    case 'arxiv': {
      if (!(data instanceof Uint8Array)) return;
      const feed = parseXML(data, 20_000);
      const entries = children(feed, 'entry');
      const entry = entries[0];
      if (localName(feed) !== 'feed' || !entry || entries.length !== 1) return;
      const field = (name: string, node = entry) => {
        const part = child(node, name);
        return part ? text.parse(xmlText(part)) : '';
      };
      const id = arxivID(field('id'));
      if (!id || (id !== value && id.replace(/v\d+$/, '') !== value)) return;
      return {
        arxiv: id,
        url: 'https://arxiv.org/abs/' + id,
        type: 'preprint',
        title: field('title'),
        authors: children(entry, 'author')
          .map((a) => field('name', a))
          .join('; '),
        date: field('published').split('T')[0] ?? '',
        doi: field('doi') || undefined,
      };
    }
  }
}

function endpoint({ kind, value }: Identifier) {
  const base = 'https://' + providers[kind].host;
  switch (kind) {
    case 'doi':
      return base + '/works/' + value.split('/').map(encodeURIComponent).join('/');
    case 'pmid':
      return base + '/entrez/eutils/esummary.fcgi?db=pubmed&id=' + value + '&retmode=json';
    case 'arxiv':
      return base + '/api/query?id_list=' + encodeURIComponent(value);
    case 'isbn':
      return base + '/api/books?bibkeys=ISBN:' + value + '&jscmd=data&format=json';
  }
}

const limit = 2_000_000;

export class MetadataLookups {
  private next = new Map<IdentifierKind, number>();
  private pending = new Map<
    IdentifierKind,
    { owner: number; requestID: string; controller: AbortController }
  >();

  constructor(private request: typeof fetch = fetch) {}

  cancel(owner: number, requestID: string) {
    for (const job of this.pending.values())
      if (job.owner === owner && job.requestID === requestID) job.controller.abort();
  }

  async lookup(owner: number, requestID: string, input: string): Promise<Reference> {
    const id = identifier(input);
    if (!id || input !== id.value) throw new Error('Check the identifier and try again.');
    const { kind } = id;
    const provider = providers[kind].name;
    if (this.pending.has(kind) || Date.now() < (this.next.get(kind) ?? 0))
      throw new Error('Wait a few seconds before asking ' + provider + ' again.');
    this.next.set(kind, Date.now() + (kind === 'arxiv' ? 3000 : 1000));
    const controller = new AbortController();
    this.pending.set(kind, { owner, requestID, controller });
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]);
    const missing = 'No matching record from ' + provider + '. Check the identifier.';
    try {
      const response = await this.request(endpoint(id), {
        signal,
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        headers: {
          Accept: kind === 'arxiv' ? 'application/atom+xml' : 'application/json',
          'User-Agent': 'Viewer/1.0 (scholarly metadata lookup)',
        },
      }).catch(() => {
        signal.throwIfAborted();
        throw new Error('Could not reach ' + provider + '. Check your connection and try again.');
      });
      if (!response.ok || response.redirected) {
        void response.body?.cancel().catch(() => {});
        if (response.status === 404) throw new Error(missing);
        if (response.status === 429)
          throw new Error(provider + ' is limiting requests. Try again later.');
        throw new Error(provider + ' is unavailable. Try again later.');
      }
      const data =
        kind === 'arxiv'
          ? await providerResponseBytes(response, signal, limit)
          : await providerResponseJSON(response, signal, limit);
      let fields;
      try {
        fields = parseRecord(id, data);
      } catch {
        throw new Error(missing);
      }
      if (!fields?.title) throw new Error(missing);
      const record: Reference = { ...fields, issues: [] };
      assignKeys([record]);
      return record;
    } catch (error) {
      if (signal.aborted)
        throw new Error(
          controller.signal.aborted ? 'Lookup canceled.' : provider + ' timed out. Try again.',
        );
      if (error instanceof ProviderResponseError && error.problem !== 'size')
        throw new Error('Could not read the response from ' + provider + '.');
      throw error;
    } finally {
      this.pending.delete(kind);
    }
  }
}

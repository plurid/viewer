import type { SavedPage, SavedPagePart } from '@/domain/previews/saved-page';
import { decodeBinaryPlist, isBinaryPlist, xmlPlistValue } from '@/domain/previews/data/plist';
import { decodeText } from '@/domain/previews/mail/mime';
import type { WebResource, WebArchive } from './mhtml';
import { archiveAddress, isPage, mimeWebPage } from './mhtml';
import {
  decodeEntities,
  escapeHtml,
  pageBase,
  partExtension,
  rewritePage,
  rewriteStyle,
  savedPageLimits,
} from '@/domain/previews/saved-page';

export const webArchiveLimits = {
  bytes: 64_000_000,
  /** Subresources read from the archive. */
  resources: 5000,
} as const;

/** What a web archive's preview names beside the page. */
export interface WebArchiveSummary {
  /** The address the page was saved from. */
  url: string;
  title: string;
  /** Subresources the archive holds. */
  resources: number;
  /** Frames saved with the page, which are not shown. */
  frames: number;
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array)
    ? (value as Record<string, unknown>)
    : undefined;
function resource(value: unknown): WebResource | undefined {
  const item = record(value);
  const data = item?.WebResourceData;
  if (!item || !(data instanceof Uint8Array)) return undefined;
  return {
    url: typeof item.WebResourceURL === 'string' ? item.WebResourceURL : '',
    type:
      typeof item.WebResourceMIMEType === 'string' ? item.WebResourceMIMEType.toLowerCase() : '',
    encoding:
      typeof item.WebResourceTextEncodingName === 'string'
        ? item.WebResourceTextEncodingName
        : undefined,
    data,
  };
}
/** Read a saved page from a Safari property list or a browser's MIME archive. */
function readArchive(bytes: Uint8Array, format: string): WebArchive {
  if (bytes.length > webArchiveLimits.bytes) throw new Error('This web archive exceeds 64 MB.');
  if (format === 'mht' || format === 'mhtml') return mimeWebPage(bytes);
  const value = isBinaryPlist(bytes)
    ? decodeBinaryPlist(bytes, { data: 'bytes' })
    : xmlPlistValue(decodeText(bytes, 'utf-8'), { data: 'bytes' });
  const archive = record(value);
  const main = resource(archive?.WebMainResource);
  if (!archive || !main) throw new Error('This property list holds no saved web page.');
  const resources = Array.isArray(archive.WebSubresources) ? archive.WebSubresources : [];
  const frames = Array.isArray(archive.WebSubframeArchives) ? archive.WebSubframeArchives : [];
  return {
    main,
    resources: resources
      .slice(0, webArchiveLimits.resources)
      .map(resource)
      .filter((item): item is WebResource => !!item),
    frames: frames.length,
  };
}

export function webArchiveSummary(
  bytes: Uint8Array,
  format = 'webarchive',
): WebArchiveSummary & { text: string } {
  const archive = readArchive(bytes, format);
  const page = isPage(archive.main) ? decodeText(archive.main.data, archive.main.encoding) : '';
  const title = decodeEntities(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(page)?.[1] ?? '');
  return {
    url: archive.main.url,
    title: title.replace(/\s+/g, ' ').trim().slice(0, 500),
    resources: archive.resources.length,
    frames: archive.frames,
    text: page
      .replace(/<(script|style|head)\b[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .slice(0, 150_000),
  };
}

/**
 * The saved page with its subresources served from the archive: each reference that resolves,
 * against the page's address and base, to a resource the archive holds is rewritten to it, a
 * stylesheet's own references too. Anything else is removed; nothing loads from the network.
 */
export function webArchivePage(bytes: Uint8Array, format = 'webarchive'): SavedPage {
  const archive = readArchive(bytes, format);
  const { main } = archive;
  const scope = 'https://saved.invalid/';
  const origin = archiveAddress(main.url, scope) ?? scope;
  const byURL = new Map<string, WebResource>();
  for (const item of archive.resources) {
    const url = item.url && archiveAddress(item.url, origin);
    if (url && !byURL.has(url)) byURL.set(url, item);
    if (item.contentID) {
      const cid = 'cid:' + item.contentID;
      if (!byURL.has(cid)) byURL.set(cid, item);
    }
  }
  const parts: SavedPagePart[] = [];
  const served = new Map<WebResource, string | null>();
  let total = 0;
  const count = { blocked: 0 };
  const serve = (item: WebResource | undefined, depth = 0): string | undefined => {
    if (!item) return undefined;
    if (served.has(item)) return served.get(item) ?? undefined;
    if (depth > 24) return undefined;
    served.set(item, null);
    const extension = partExtension(item.type);
    if (!extension || parts.length >= savedPageLimits.parts) return undefined;
    let data = item.data;
    if (extension === 'css') {
      if (data.length > savedPageLimits.partBytes) return undefined;
      const styleBase = archiveAddress(item.url, origin) ?? origin;
      const css = rewriteStyle(
        decodeText(data, item.encoding),
        (reference) => serve(byURL.get(archiveAddress(reference, styleBase) ?? ''), depth + 1),
        count,
      );
      data = new TextEncoder().encode(css);
    }
    if (data.length > savedPageLimits.partBytes || total + data.length > savedPageLimits.pageBytes)
      return undefined;
    total += data.length;
    const path = `/parts/${parts.length + 1}.${extension}`;
    parts.push({ path: path.slice(1), type: item.type, data });
    served.set(item, path);
    return path;
  };
  if (!isPage(main)) {
    const path = main.type.startsWith('image/') ? serve(main) : undefined;
    const body = path
      ? `<img src="${path}" alt="">`
      : main.type.startsWith('text/')
        ? `<pre style="white-space:pre-wrap">${escapeHtml(decodeText(main.data, main.encoding))}</pre>`
        : '<p>This archive saved a file Viewer does not show.</p>';
    return { html: `<!doctype html><meta charset="utf-8">${body}`, parts, blocked: 0 };
  }
  const source = decodeText(main.data, main.encoding);
  if (source.length > savedPageLimits.htmlBytes)
    throw new Error('The saved page exceeds 4 MB of HTML.');
  const declared = pageBase(source);
  const base = (declared && archiveAddress(declared, origin)) || origin;
  const page = rewritePage(source, (reference, kind) =>
    kind === 'navigation' ? undefined : serve(byURL.get(archiveAddress(reference, base) ?? '')),
  );
  return {
    html: page.html,
    parts,
    blocked: page.blocked + count.blocked + archive.frames,
  };
}

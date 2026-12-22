import type { MimePart } from '@/domain/previews/mail/mime';
import { decodeTransfer, field, parseMime } from '@/domain/previews/mail/mime';
import { partExtension } from '@/domain/previews/saved-page';

export interface WebResource {
  url: string;
  type: string;
  encoding?: string;
  contentID?: string;
  data: Uint8Array;
}

export interface WebArchive {
  main: WebResource;
  resources: WebResource[];
  frames: number;
}

export const isPage = (item: Pick<WebResource, 'type'>) =>
  /^(?:text\/html|application\/xhtml\+xml)$/.test(item.type);

export function archiveAddress(reference: string, base: string): string | undefined {
  try {
    const url = new URL(reference, base || undefined);
    if (url.protocol === 'cid:') return 'cid:' + decodeURIComponent(url.pathname);
    url.hash = '';
    return url.href;
  } catch {
    return undefined;
  }
}

function rootPart(container: MimePart): MimePart {
  const start = container.parameters.start?.trim().replace(/^<|>$/g, '');
  const part = start
    ? container.children.find((child) => child.id === start)
    : container.children[0];
  if (!part) throw new Error('The saved web page is missing its start part.');
  return part;
}

/** RFC 2387 and RFC 2557. The declared start part owns the page. A separate HTML part is a
 * frame, never a fallback for a missing page. */
export function mimeWebPage(bytes: Uint8Array): WebArchive {
  const { root, limited } = parseMime(bytes);
  if (limited) throw new Error('This saved web page contains too many parts or nested groups.');
  const invalid = 'This MIME file holds no saved web page.';
  if (root.type !== 'multipart/related' && !isPage(root)) throw new Error(invalid);

  let address = root.location || field(root.fields, 'snapshot-content-location') || '';
  let page = root;
  const assets: MimePart[] = [];
  while (page.type === 'multipart/related' || page.type === 'multipart/alternative') {
    const parent = page;
    if (parent.type === 'multipart/related') {
      page = rootPart(parent);
      assets.push(...parent.children.filter((child) => child !== page));
    } else {
      const best = parent.children.findLast(
        (child) => isPage(child) || child.type === 'multipart/related',
      );
      if (!best) throw new Error(invalid);
      page = best;
    }
    if (page.location) address = archiveAddress(page.location, address) || page.location;
  }
  if (!isPage(page)) throw new Error(invalid);
  const resources: WebResource[] = [];
  let frames = 0;
  for (const part of assets) {
    if (isPage(part) || part.type === 'multipart/related') {
      frames++;
    } else if (partExtension(part.type) && (part.location || part.id)) {
      resources.push({
        url: part.location ?? '',
        type: part.type,
        contentID: part.id,
        encoding: part.parameters.charset,
        get data() {
          return decodeTransfer(part.body, part.encoding);
        },
      });
    }
  }
  return {
    main: {
      url: address,
      type: page.type,
      encoding: page.parameters.charset,
      data: decodeTransfer(page.body, page.encoding),
    },
    resources,
    frames,
  };
}

import { tr } from '@/domain/language/text';
import {
  embeddedFactLimit,
  embeddedPictureLimits,
  fixedPageLimit,
} from '@/domain/previews/documents/embedded';
import { fixedPage, type FixedPage } from '@/domain/previews/documents/fixed-page';
import type { Resource } from '@/domain/contracts';
import type { PreviewContext } from '@/renderer/previews/contracts';

/** A member's text through its own resource, released once read. */
export async function memberText(
  services: PreviewContext['services'],
  id: string,
  name: string,
  limit = embeddedFactLimit,
): Promise<string | undefined> {
  const child = await services.archiveEntry(id, name).catch(() => undefined);
  if (!child) return undefined;
  try {
    const read = await services.read(child.id, limit);
    return read.binary || read.truncated ? undefined : read.text;
  } finally {
    void services.release(child.id).catch(() => {});
  }
}

export interface LoadedPage extends FixedPage {
  resources: Map<string, Resource>;
}

export async function readPage(
  services: PreviewContext['services'],
  id: string,
  part: string,
  names: ReadonlySet<string>,
  signal: AbortSignal,
): Promise<LoadedPage> {
  const xml = await memberText(services, id, part, fixedPageLimit);
  signal.throwIfAborted();
  if (!xml) throw new Error(tr('This page is missing, unreadable or larger than 4 MB.'));
  const page = fixedPage(part, xml);
  const resources = new Map<string, Resource>();
  signal.addEventListener(
    'abort',
    () => {
      for (const resource of resources.values()) void services.release(resource.id).catch(() => {});
    },
    { once: true },
  );
  let bytes = 0;
  let pixels = 0;
  for (const image of page.pictures) {
    if (
      !names.has(image) ||
      bytes >= embeddedPictureLimits.bytes ||
      pixels >= embeddedPictureLimits.pixels
    )
      continue;
    const resource = await services.archiveEntry(id, image).catch(() => undefined);
    const size = resource?.dimensions;
    if (resource && size) {
      bytes += resource.entry.size;
      pixels += size.width * size.height;
    }
    if (
      resource &&
      size &&
      !signal.aborted &&
      bytes <= embeddedPictureLimits.bytes &&
      pixels <= embeddedPictureLimits.pixels
    )
      resources.set(image, resource);
    else if (resource) void services.release(resource.id).catch(() => {});
    signal.throwIfAborted();
  }
  if (page.pictures.size !== resources.size) page.partial = true;
  if (!page.marks.length && page.partial)
    throw new Error(tr('This page has no supported drawing or text.'));
  return { ...page, resources };
}

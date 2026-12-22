import { unzipSync } from 'fflate';
import { elements, tag } from '@/domain/previews/data/elements';
import { parseXML, xmlEncoding } from '@/domain/previews/data/xml';
import { invalidScore, scoreLimit } from './timeline';

function member(archive: Uint8Array, path: string, limit: number) {
  if (
    !path ||
    path.length > 1024 ||
    /[\\:\p{Cc}]/u.test(path) ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  )
    invalidScore();
  let seen = false;
  let count = 0;
  const files = unzipSync(archive, {
    filter(entry) {
      if (++count > 2048) scoreLimit();
      if (entry.name !== path) return false;
      if (seen) invalidScore();
      if (entry.originalSize > limit) scoreLimit();
      seen = true;
      return true;
    },
  });
  const result = files[path];
  if (!seen || !ArrayBuffer.isView(result) || !result.length || result.length > limit)
    invalidScore();
  return result;
}

function xml(data: Uint8Array) {
  const decoded = new TextDecoder(xmlEncoding(data), { fatal: true }).decode(data);
  // Standard MusicXML includes a PUBLIC identifier. Never resolve a DTD or accept an internal subset.
  const source = decoded.replace(
    /<!DOCTYPE\s+(?:score-(?:partwise|timewise)|container)\s+PUBLIC\s+["'][^"'<>\[\]]{1,256}["']\s+["'][^"'<>\[\]]{1,512}["']\s*>/u,
    '',
  );
  return parseXML(new TextEncoder().encode(source));
}

export function scoreDocument(bytes: Uint8Array, compressed: boolean) {
  if (!compressed) return xml(bytes);
  const container = xml(member(bytes, 'META-INF/container.xml', 64000));
  if (tag(container) !== 'container') invalidScore();
  const file = elements(elements(container, 'rootfiles')[0], 'rootfile')[0];
  return xml(member(bytes, file?.attributes['full-path'] ?? '', 4000000));
}

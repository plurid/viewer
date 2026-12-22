import { asView, type PreviewBytes } from '@/domain/previews/data/bytes';

const formats = new Set(['png', 'apng', 'gif', 'webp', 'avif']);
export const maybeAnimated = (extension: string, size: number) =>
  formats.has(extension) && size > 0 && size <= 32 * 1024 * 1024;

export async function animationType(source: PreviewBytes, extension: string) {
  if (!maybeAnimated(extension, source.size)) return;
  const bytes = await source.read(0, Math.min(4096, source.size));
  const view = asView(bytes);
  const marker = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (extension === 'gif' && /^GIF8/.test(marker(0))) return 'image/gif';
  if (
    extension === 'webp' &&
    marker(0) === 'RIFF' &&
    marker(8) === 'WEBP' &&
    marker(12) === 'VP8X' &&
    (bytes[20] ?? 0) & 2
  )
    return 'image/webp';
  if (extension === 'avif' && marker(4) === 'ftyp') {
    for (let at = 8; at + 4 <= Math.min(bytes.length, view.getUint32(0)); at += 4)
      if (marker(at) === 'avis') return 'image/avif';
  }
  if ((extension === 'png' || extension === 'apng') && marker(0) === '\x89PNG') {
    if (extension === 'apng') return 'image/png';
    for (let n = 8; n + 12 <= bytes.length; n += 12 + view.getUint32(n)) {
      if (marker(n + 4) === 'IDAT') return;
      if (marker(n + 4) === 'acTL') return 'image/png';
    }
  }
}

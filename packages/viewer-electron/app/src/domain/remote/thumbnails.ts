import type { FileEntry } from '@/domain/contracts';
import { remoteLimits } from './limits';

/**
 * The pictures of a server that get thumbnails: those the image processor makes a thumbnail of
 * from their bytes alone. HEIC, RAW and the other formats this Mac decodes from a file on disk show
 * their icons, since a tile is not worth a copy in the session cache, and so does an animated picture.
 */
export const serverThumbnailFormats: ReadonlySet<string> = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'avif',
  'gif',
  'tif',
  'tiff',
]);

/** Whether a server item gets a thumbnail: a picture of up to `thumbnailImageBytes` (16 MB). */
export function serverThumbnail(
  entry: Pick<FileEntry, 'directory' | 'extension' | 'size'>,
): boolean {
  return (
    !entry.directory &&
    entry.size <= remoteLimits.thumbnailImageBytes &&
    serverThumbnailFormats.has(entry.extension.toLowerCase())
  );
}

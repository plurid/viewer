import type { PreviewBytes } from '../../src/domain/previews/data/bytes';
export function byteSource(data: Uint8Array): PreviewBytes {
  return {
    size: data.byteLength,
    async read(start, length) {
      if (start < 0 || length < 0 || start + length > data.byteLength)
        throw new Error('Invalid byte range.');
      return data.subarray(start, start + length);
    },
  };
}

import { tr } from '@/domain/language/text';
import type { PreviewBytes } from '@/domain/previews/data/bytes';

const maxRange = 64 * 1024 * 1024;
export function sourceBytes(
  url: string,
  size: number,
  signal: AbortSignal,
  request: typeof fetch = fetch,
): PreviewBytes {
  return {
    size,
    async read(start, length) {
      signal.throwIfAborted();
      if (
        !Number.isSafeInteger(size) ||
        !Number.isSafeInteger(start) ||
        start < 0 ||
        !Number.isSafeInteger(length) ||
        length < 0 ||
        length > maxRange ||
        start > size - length
      )
        throw new Error(tr('Invalid byte range.'));
      if (!length) return new Uint8Array();
      const range = start + '-' + (start + length - 1);
      const response = await request(url, {
        headers: { Range: 'bytes=' + range },
        signal,
        redirect: 'error',
      });
      const exact =
        response.status === 206 &&
        response.headers.get('content-range') === 'bytes ' + range + '/' + size;
      const complete = response.status === 200 && start === 0 && length === size;
      if ((!exact && !complete) || Number(response.headers.get('content-length')) !== length) {
        await response.body?.cancel();
        throw new Error(tr('The preview data changed or was truncated.'));
      }
      const result = new Uint8Array(await response.arrayBuffer());
      signal.throwIfAborted();
      if (result.length !== length)
        throw new Error(tr('The preview data changed or was truncated.'));
      return result;
    },
  };
}

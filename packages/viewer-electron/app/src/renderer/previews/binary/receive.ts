import { receiveMessages } from '@/renderer/worker-language';
import { errorMessage } from '@/domain/errors';
import { readerProblemFields } from '@/domain/previews/reader-problem';
import type { PreviewBytes } from '@/domain/previews/data/bytes';
import type { BinaryRequest } from './reader';
import { sourceBytes } from './source';

export function receiveBinary<T>(read: (source: PreviewBytes, extension: string) => Promise<T>) {
  receiveMessages(async ({ data }: MessageEvent<BinaryRequest>) => {
    const { id, url, size, extension } = data;
    try {
      const value = await read(sourceBytes(url, size, new AbortController().signal), extension);
      self.postMessage({ id, value });
    } catch (error) {
      self.postMessage({ id, error: errorMessage(error), ...readerProblemFields(error) });
    }
  });
}

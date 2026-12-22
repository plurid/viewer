import type { FileEntry } from '@/domain/contracts';
import type { PreviewBytes } from '@/domain/previews/data/bytes';
import { PreviewWorker } from '@/renderer/previews/worker-client';

export interface BinaryRequest {
  id: number;
  url: string;
  extension: string;
  size: number;
}

/** One worker, one granted URL. Closing the preview also terminates parsing in progress. */
export function binaryLoader<T>(create: () => Worker, name: string) {
  return async (source: PreviewBytes, entry: FileEntry, signal: AbortSignal, url: string) => {
    signal.throwIfAborted();
    const client = new PreviewWorker(create, name);
    try {
      return await client.request<T>(
        { url, extension: entry.extension, size: source.size },
        signal,
      );
    } finally {
      client.close();
    }
  };
}

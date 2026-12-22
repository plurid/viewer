import type { Resource } from '@/domain/contracts';
import { PreviewWorker } from '@/renderer/previews/worker-client';

export function previewSeries<Info, Item>(
  { entry, url }: Resource,
  create: () => Worker,
  name: string,
) {
  const worker = new PreviewWorker(create, name);
  let last = Promise.resolve();
  return {
    info: (signal: AbortSignal) =>
      worker.request<Info>(
        { action: 'open', url, size: entry.size, extension: entry.extension },
        signal,
      ),
    read(dataset: number, slice: number, signal: AbortSignal) {
      // Scrubbing can queue many large planes. Skip cancelled positions before the worker allocates them.
      const request = last.then(() => {
        signal.throwIfAborted();
        return worker.request<Item>({ action: 'slice', dataset, slice });
      });
      last = request.then(
        () => {},
        () => {},
      );
      return request;
    },
    close: () => worker.close(),
  };
}

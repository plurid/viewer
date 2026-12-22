import { receiveMessages } from '@/renderer/worker-language';
import { tr } from '@/domain/language/text';
import type { PreviewBytes } from '@/domain/previews/data/bytes';
import { errorMessage } from '@/domain/errors';
import { readerProblemFields } from '@/domain/previews/reader-problem';
import { sourceBytes } from './source';
import type { BinaryRequest } from './reader';

type Request =
  | ({ action: 'open' } & BinaryRequest)
  | { id: number; action: 'slice'; dataset: number; slice: number };

export function receiveSeries<Info, Item>(
  open: (
    source: PreviewBytes,
    extension: string,
  ) => Promise<{
    info: Info;
    read: (dataset: number, index: number) => Promise<Item>;
  }>,
  transfer?: (item: Item) => Transferable[],
) {
  let series: Awaited<ReturnType<typeof open>> | undefined;
  receiveMessages(async ({ data }: MessageEvent<Request>) => {
    const { id } = data;
    try {
      if (data.action === 'open') {
        series = await open(
          sourceBytes(data.url, data.size, new AbortController().signal),
          data.extension,
        );
        self.postMessage({ id, value: series.info });
      } else {
        if (!series) throw new Error(tr('Open the file before choosing a part.'));
        const value = await series.read(data.dataset, data.slice);
        self.postMessage({ id, value }, { transfer: transfer?.(value) ?? [] });
      }
    } catch (error) {
      self.postMessage({ id, error: errorMessage(error), ...readerProblemFields(error) });
    }
  });
}

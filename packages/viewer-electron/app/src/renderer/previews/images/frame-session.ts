import { tr, currentLanguage } from '@/domain/language/text';
import type { Resource } from '@/domain/contracts';
import { previewSeries } from '@/renderer/previews/binary/series';
import type { PreviewBitmap } from './bitmap';

export interface Frame extends PreviewBitmap {
  time: number;
  duration: number;
}

export function openFrames(resource: Resource) {
  const session = previewSeries<number, Frame>(
    resource,
    () =>
      new Worker(new URL('./frames.worker.ts', import.meta.url), {
        type: 'module',
        name: currentLanguage(),
      }),
    tr('Frame reader'),
  );
  return {
    ...session,
    async info(signal: AbortSignal) {
      const count = await session.info(signal);
      if (count < 2) session.close();
      return count;
    },
  };
}

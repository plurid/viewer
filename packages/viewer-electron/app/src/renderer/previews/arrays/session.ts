import { tr, currentLanguage } from '@/domain/language/text';
import type { Resource } from '@/domain/contracts';
import type { GridInfo, GridSlice } from '@/domain/previews/arrays/grid';
import { previewSeries } from '@/renderer/previews/binary/series';

export function openArrays(resource: Resource) {
  return previewSeries<GridInfo[], GridSlice>(
    resource,
    () =>
      new Worker(new URL('./grid.worker.ts', import.meta.url), {
        type: 'module',
        name: currentLanguage(),
      }),
    tr('Array reader'),
  );
}
export type ArraySession = ReturnType<typeof openArrays>;

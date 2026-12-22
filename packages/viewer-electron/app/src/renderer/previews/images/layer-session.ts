import { tr, currentLanguage } from '@/domain/language/text';
import type { Resource } from '@/domain/contracts';
import type { PhotoshopLayer } from '@/domain/previews/images/layer-records';
import type { PreviewBitmap } from './bitmap';
import { previewSeries } from '@/renderer/previews/binary/series';

export type LayerInfo = Omit<PhotoshopLayer, 'channels'>;

export function openLayers(resource: Resource) {
  return previewSeries<LayerInfo[], PreviewBitmap>(
    resource,
    () =>
      new Worker(new URL('./layers.worker.ts', import.meta.url), {
        type: 'module',
        name: currentLanguage(),
      }),
    tr('Layer reader'),
  );
}

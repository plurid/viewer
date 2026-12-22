import { tr, currentLanguage } from '@/domain/language/text';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { BinaryDocument } from '@/renderer/previews/binary/BinaryDocument';
import { binaryLoader } from '@/renderer/previews/binary/reader';
import { BitmapView } from '@/renderer/previews/images/BitmapView';
import type { PreviewBitmap } from '@/renderer/previews/images/bitmap';

const load = binaryLoader<PreviewBitmap>(
  () =>
    new Worker(new URL('../images/jxl.worker.ts', import.meta.url), {
      type: 'module',
      name: currentLanguage(),
    }),
  'JPEG XL decoder',
);

export default function JPEGXLPreview(context: PreviewContext) {
  return (
    <BinaryDocument context={context} label={tr('JPEG XL image')} load={load}>
      {(bitmap) => <BitmapView context={context} bitmap={bitmap} />}
    </BinaryDocument>
  );
}

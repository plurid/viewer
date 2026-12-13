import type { PreviewContext } from '../contracts';
import { BinaryDocument } from '../binary/BinaryDocument';
import { binaryLoader } from '../binary/reader';
import { BitmapView } from '../images/BitmapView';
import type { PreviewBitmap } from '../images/bitmap';

const load = binaryLoader<PreviewBitmap>(
  () => new Worker(new URL('../images/jxl.worker.ts', import.meta.url), { type: 'module' }),
  'JPEG XL decoder',
);

export default function JPEGXLPreview(context: PreviewContext) {
  return (
    <BinaryDocument context={context} label="JPEG XL image" load={load}>
      {(bitmap) => <BitmapView context={context} bitmap={bitmap} />}
    </BinaryDocument>
  );
}

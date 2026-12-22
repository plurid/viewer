import { tr } from '@/domain/language/text';
export interface PreviewBitmap {
  blob: Blob;
  width: number;
  height: number;
}

/** Bound the display copy in its worker before it crosses into the window. */
export async function picture(pixels: ImageData | VideoFrame): Promise<PreviewBitmap> {
  const w = 'displayWidth' in pixels ? pixels.displayWidth : pixels.width;
  const h = 'displayHeight' in pixels ? pixels.displayHeight : pixels.height;
  const scale = Math.min(1, 4096 / Math.max(w, h));
  const width = Math.max(1, Math.round(w * scale)),
    height = Math.max(1, Math.round(h * scale));
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error(tr('The image decoder returned an invalid preview.'));
  if ('displayWidth' in pixels) context.drawImage(pixels, 0, 0, width, height);
  else if (scale === 1) context.putImageData(pixels, 0, 0);
  else {
    const reduced = await createImageBitmap(pixels, {
      resizeWidth: width,
      resizeHeight: height,
      resizeQuality: 'high',
    });
    context.drawImage(reduced, 0, 0);
    reduced.close();
  }
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  if (blob.size > 32 * 1024 * 1024)
    throw new Error(tr('The derived preview exceeds its memory limit.'));
  return { blob, width, height };
}

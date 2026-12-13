import { nativeImage, type BrowserWindow, type NativeImage } from 'electron';
import { z } from 'zod';
import { modelImageLimits, type ModelImage } from '../../domain/models/images';
import { insidePixels, type Area } from '../../domain/agents/observation';
import type { Surface, ObservationWindowKey } from '../agents/observation';
import { macFiles } from './macos-files';

const windowKey = z.strictObject({
  number: z.int().positive(),
  pid: z.int().positive(),
  launch: z.int().positive(),
  identity: z.string().min(1).max(500),
  application: z.string().min(1).max(255),
  title: z.string().max(1024),
  width: z.number().min(32).max(32768),
  height: z.number().min(32).max(32768),
});
function native() {
  const invoke = macFiles().windowObservation;
  if (!invoke) throw new Error('This build of Viewer cannot capture a window.');
  return invoke;
}
export async function visibleWindows() {
  const data = await native()('windows');
  if (typeof data !== 'string' || data.length > 1_000_000)
    throw new Error('Could not read the windows list.');
  return z.array(windowKey).max(200).parse(JSON.parse(data));
}
async function recognize(data: Buffer) {
  const value = await native()('text', data);
  if (typeof value !== 'string') throw new Error('Could not read the selected text.');
  return value.slice(0, 20000);
}
export function planeBounds(
  input: Area,
  zoom: number,
  [maxWidth = 0, maxHeight = 0]: readonly number[],
) {
  const x = Math.ceil(input.x * zoom),
    y = Math.ceil(input.y * zoom);
  const width = Math.floor((input.x + input.width) * zoom) - x,
    height = Math.floor((input.y + input.height) * zoom) - y;
  if (
    !Number.isFinite(zoom) ||
    zoom <= 0 ||
    x < 0 ||
    y < 0 ||
    x + width > maxWidth ||
    y + height > maxHeight ||
    width < 1 ||
    height < 1 ||
    width * height > 12_000_000
  )
    throw new Error('Bring the preview fully into view and choose a region again.');
  return { x, y, width, height };
}
function signature(picture: NativeImage) {
  const pixels = picture.resize({ width: 64, height: 64, quality: 'good' }).toBitmap();
  if (pixels.length !== 64 * 64 * 4) throw new Error('Could not compare region pixels.');
  const luma = new Uint8Array(64 * 64);
  for (let i = 0; i < luma.length; i++) {
    const start = i * 4;
    luma[i] = Math.round((pixels[start]! + pixels[start + 1]! * 6 + pixels[start + 2]! * 3) / 10);
  }
  return luma;
}
function encode(picture: NativeImage) {
  const png = picture.toPNG();
  if (png.length && png.length <= modelImageLimits.bytes)
    return { type: 'image/png' as const, data: png };
  for (const quality of [92, 75, 60]) {
    const data = picture.toJPEG(quality);
    if (data.length && data.length <= modelImageLimits.bytes)
      return { type: 'image/jpeg' as const, data };
  }
  throw new Error('Select a smaller region.');
}
/** All derived content is computed from the inner crop, including local OCR. */
export function surfaceFor(
  source: NativeImage,
  readText: (data: Buffer) => Promise<string>,
  labels?: (area: Area) => Promise<string>,
): Surface {
  const bounds = source.getSize();
  if (source.isEmpty() || !bounds.width || !bounds.height)
    throw new Error('This window has no visible content.');
  return {
    read: async (area, ocr, accessibility, signal) => {
      signal.throwIfAborted();
      const box = insidePixels(area, bounds.width, bounds.height);
      let cropped = source.crop(box);
      if (cropped.isEmpty()) throw new Error('Choose a visible region.');
      const longest = Math.max(box.width, box.height);
      if (longest > 2048) {
        const size = Math.max(1, Math.round((2048 * Math.min(box.width, box.height)) / longest));
        cropped = cropped.resize(
          box.width >= box.height ? { width: 2048, height: size } : { width: size, height: 2048 },
        );
      }
      const picture: ModelImage & { data: Buffer } = encode(cropped);
      const text = ocr ? await readText(picture.data) : '';
      signal.throwIfAborted();
      if (accessibility && !labels) throw new Error('Visible controls are unavailable.');
      const controls = accessibility && labels ? await labels(area) : '';
      signal.throwIfAborted();
      return {
        ...cropped.getSize(),
        ...(longest > 2048 ? { sourceSize: { width: box.width, height: box.height } } : {}),
        picture,
        text,
        controls,
        signature: signature(cropped),
      };
    },
  };
}
export async function captureWindow(source: ObservationWindowKey) {
  const invoke = native();
  const data = await invoke('capture', JSON.stringify({ source }));
  if (!Buffer.isBuffer(data) || data.length > 20_000_000)
    throw new Error('Could not capture the selected window.');
  return surfaceFor(nativeImage.createFromBuffer(data), recognize, async (area) => {
    const value = await invoke('controls', JSON.stringify({ source, area }));
    if (typeof value !== 'string') throw new Error('Could not read the selected controls.');
    return value.slice(0, 10000);
  });
}
export async function capturePlane(window: BrowserWindow, rect: Area, testing = false) {
  const contents = window.webContents;
  if (!testing && (!window.isVisible() || !window.isFocused() || window.isMinimized()))
    throw new Error('Bring this Viewer window to the front first.');
  const zoom = contents.getZoomFactor();
  // A review viewport can be larger than its hidden host. The bitmap still belongs to this webContents.
  const box = planeBounds(rect, zoom, testing ? [16384, 16384] : window.getContentSize());
  const frame = await contents.capturePage(box);
  if (frame.isEmpty() || contents.isDestroyed() || zoom !== contents.getZoomFactor())
    throw new Error('The preview moved. Choose the region again.');
  return surfaceFor(nativeImage.createFromBuffer(frame.toPNG()), recognize);
}

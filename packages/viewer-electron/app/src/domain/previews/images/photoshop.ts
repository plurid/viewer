import { inflateChecked } from '@/domain/previews/data/inflate';
import { asView, type PreviewBytes } from '@/domain/previews/data/bytes';
import { damagedLayer, layerLimit, type PhotoshopDocument } from './layer-records';
export { photoshopLayers } from './layer-records';

function checkDimensions(width: number, height: number) {
  if (width <= 0 || height <= 0 || width > 30000 || height > 30000 || width * height > 24000000)
    layerLimit();
}

function packBits(body: Uint8Array, width: number, height: number) {
  const view = asView(body);
  const bytes = new Uint8Array(width * height);
  let cursor = 2 * height;
  if (cursor > body.length) damagedLayer();
  for (let y = 0; y < height; y++) {
    const end = cursor + view.getUint16(y * 2);
    if (end > body.length) damagedLayer();
    let pos = y * width;
    const stop = pos + width;
    while (cursor < end) {
      const prefix = view.getInt8(cursor++);
      if (prefix === -128) continue;
      const length = Math.abs(prefix) + 1;
      if (pos + length > stop) damagedLayer();
      if (prefix >= 0) {
        if (cursor + length > end) damagedLayer();
        bytes.set(body.subarray(cursor, cursor + length), pos);
        cursor += length;
      } else {
        if (cursor >= end) damagedLayer();
        bytes.fill(body[cursor++]!, pos, pos + length);
      }
      pos += length;
    }
    if (pos !== stop) damagedLayer();
  }
  return bytes;
}

export function channelPixels(channel: Uint8Array, width: number, height: number) {
  checkDimensions(width, height);
  const length = width * height;
  if (channel.length < 2) damagedLayer();
  const mode = asView(channel).getUint16(0);
  const body = channel.subarray(2);
  if (!mode) {
    if (body.length < length) damagedLayer();
    return body.subarray(0, length);
  }
  if (mode === 1) return packBits(body, width, height);
  if (mode !== 2 && mode !== 3) damagedLayer();
  let inflated: Uint8Array;
  try {
    inflated = inflateChecked(body, length);
  } catch {
    return damagedLayer();
  }
  if (inflated.length !== length) damagedLayer();
  if (mode === 3) {
    for (let i = 1; i < length; i++) if (i % width) inflated[i] = inflated[i]! + inflated[i - 1]!;
  }
  return inflated;
}

export async function layerPixels(
  source: PreviewBytes,
  document: PhotoshopDocument,
  index: number,
) {
  const layer = document.layers[index];
  if (!layer?.raster) throw new Error('This layer has no saved pixels to show separately.');
  checkDimensions(document.width, document.height);
  checkDimensions(layer.width, layer.height);
  const { width, height, x, y, mask } = layer;
  const left = Math.max(0, x),
    right = Math.min(document.width, x + width);
  const top = Math.max(0, y),
    bottom = Math.min(document.height, y + height);
  if (left >= right || top >= bottom) throw new Error('This layer is outside the canvas.');
  let budget = 96 * 1024 * 1024;
  async function plane(id: number, w = width, h = height) {
    const channel = layer!.channels.find((entry) => entry.id === id);
    if (!channel || !channel.length) return;
    if (channel.length > 32 * 1024 * 1024 || (budget -= channel.length) < 0) layerLimit();
    return channelPixels(await source.read(channel.start, channel.length), w, h);
  }
  const pixels = new Uint8ClampedArray(document.width * document.height * 4);
  for (let channel = 0; channel < (document.rgb ? 3 : 1); channel++) {
    const values = (await plane(channel)) ?? damagedLayer();
    for (let row = top; row < bottom; row++) {
      let input = (row - y) * width + left - x;
      let output = (row * document.width + left) * 4;
      for (let col = left; col < right; col++, output += 4) {
        const sample = values[input++]!;
        pixels[output + channel] = sample;
        if (!document.rgb) pixels[output + 1] = pixels[output + 2] = sample;
      }
    }
  }
  const alpha = await plane(-1);
  const coverage =
    mask && !(mask.flags & 2) && mask.width && mask.height
      ? await plane(-2, mask.width, mask.height)
      : undefined;
  for (let row = top; row < bottom; row++) {
    let output = (row * document.width + left) * 4 + 3;
    let input = (row - y) * width + left - x;
    for (let col = left; col < right; col++, input++, output += 4) {
      let value = ((alpha?.[input] ?? 255) * layer.opacity) / 255;
      if (mask && coverage) {
        const a = col - mask.x,
          b = row - mask.y;
        const weight =
          a >= 0 && b >= 0 && a < mask.width && b < mask.height
            ? coverage[b * mask.width + a]!
            : mask.outside;
        value *= (mask.flags & 4 ? 255 - weight : weight) / 255;
      }
      pixels[output] = value;
    }
  }
  return pixels;
}

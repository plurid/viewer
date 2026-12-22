import { asView, type PreviewBytes } from '@/domain/previews/data/bytes';

const limit = () => new Error('This JPEG XL image exceeds the preview limit.');
const invalid = () => new Error('This JPEG XL image is damaged or unsupported.');
const ratios = [
  [1, 1],
  [6, 5],
  [4, 3],
  [3, 2],
  [16, 9],
  [5, 4],
  [2, 1],
] as const;

/** Read the first bytes of a raw codestream or of consecutive parts inside JPEG XL boxes. */
function sizeHeader(data: Uint8Array) {
  if (data[0] === 255 && data[1] === 10) return data.subarray(0, 16);
  const view = asView(data);
  if (
    data.length < 12 ||
    view.getUint32(0) !== 12 ||
    view.getUint32(4) !== 0x4a584c20 ||
    view.getUint32(8) !== 0x0d0a870a
  )
    throw invalid();
  const header = new Uint8Array(16);
  let length = 0,
    index = 0,
    boxes = 0,
    finished = false;
  for (let cursor = 12; cursor < data.length;) {
    if (++boxes > 4096) throw limit();
    if (cursor + 8 > data.length) throw invalid();
    const start = cursor;
    const type = view.getUint32(start + 4);
    let size = view.getUint32(start);
    cursor += 8;
    if (size === 1) {
      if (cursor + 8 > data.length || view.getUint32(cursor) !== 0) throw invalid();
      size = view.getUint32(cursor + 4);
      cursor += 8;
    } else if (size === 0) size = data.length - start;
    const end = start + size;
    if (end > data.length || end < cursor) throw invalid();
    if (type === 0x6a786c63 || type === 0x6a786c70) {
      if (finished) throw invalid();
      if (type === 0x6a786c63) {
        if (index) throw invalid();
        finished = true;
      } else {
        if (end < cursor + 4) throw invalid();
        const part = view.getUint32(cursor);
        if ((part & 0x7fffffff) !== index++) throw invalid();
        finished = part >= 0x80000000;
        cursor += 4;
      }
      const prefix = data.subarray(cursor, Math.min(end, cursor + header.length - length));
      header.set(prefix, length);
      length += prefix.length;
    }
    cursor = end;
  }
  if (!finished || header[0] !== 255 || header[1] !== 10) throw invalid();
  return header.subarray(0, length);
}

export function jxlDimensions(data: Uint8Array) {
  const header = sizeHeader(data);
  let cursor = 16;
  function bits(count: number) {
    if (cursor + count > header.length * 8) throw invalid();
    let result = 0;
    for (let i = 0; i < count; i++, cursor++)
      result += ((header[cursor >> 3]! >> (cursor & 7)) & 1) * 2 ** i;
    return result;
  }
  const small = bits(1);
  function side() {
    const n = small ? 8 * (1 + bits(5)) : 1 + bits([9, 13, 18, 30][bits(2)]!);
    if (n > 32768) throw limit();
    return n;
  }
  const height = side();
  const ratio = ratios[bits(3) - 1];
  const width = ratio ? Math.floor((height * ratio[0]) / ratio[1]) : side();
  if (width > 32768 || width * height > 24000000) throw limit();
  return { width, height };
}

export async function jpegXL<T extends { width: number; height: number; data: Uint8ClampedArray }>(
  source: PreviewBytes,
  decode: (buffer: ArrayBuffer) => Promise<T>,
): Promise<T> {
  if (source.size > 32 * 1024 * 1024) throw limit();
  const data = await source.read(0, source.size);
  const { width, height } = jxlDimensions(data);
  const buffer =
    data.buffer instanceof ArrayBuffer && !data.byteOffset && data.length === data.buffer.byteLength
      ? data.buffer
      : Uint8Array.from(data).buffer;
  const pixels = await decode(buffer).catch(() => {
    throw invalid();
  });
  const oriented =
    (pixels.width === width && pixels.height === height) ||
    (pixels.width === height && pixels.height === width);
  if (!oriented || pixels.data.length !== width * height * 4) throw invalid();
  return pixels;
}

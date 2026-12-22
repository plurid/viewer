import { asView, type PreviewBytes } from '@/domain/previews/data/bytes';

export function layerLimit(): never {
  throw new Error('This Photoshop layer exceeds the preview limit.');
}
export function damagedLayer(): never {
  throw new Error('This Photoshop layer is incomplete or damaged.');
}
interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
interface Channel {
  id: number;
  start: number;
  length: number;
}
export interface PhotoshopLayer extends Rect {
  name: string;
  opacity: number;
  visible: boolean;
  blend: string;
  clipped: boolean;
  channels: Channel[];
  mask?: Rect & { flags: number; outside: number };
  section: number;
  raster: boolean;
}

export interface PhotoshopDocument {
  width: number;
  height: number;
  rgb: boolean;
  layers: PhotoshopLayer[];
}

class NeedMore extends Error {}
class Cursor {
  offset = 0;
  constructor(private readonly data: Uint8Array) {}
  get left() {
    return this.data.length - this.offset;
  }
  bytes(length: number) {
    if (length < 0 || length > this.left) throw new NeedMore();
    const start = this.offset;
    this.offset += length;
    return this.data.subarray(start, this.offset);
  }
  byte() {
    return this.bytes(1)[0]!;
  }
  short() {
    return asView(this.bytes(2)).getUint16(0);
  }
  signed() {
    return asView(this.bytes(2)).getInt16(0);
  }
  long() {
    return asView(this.bytes(4)).getUint32(0);
  }
  tag() {
    return String.fromCharCode(...this.bytes(4));
  }
  section() {
    return new Cursor(this.bytes(this.long()));
  }
  rectangle(): Rect {
    const bounds = asView(this.bytes(16));
    const y = bounds.getInt32(0),
      x = bounds.getInt32(4);
    return { x, y, width: bounds.getInt32(12) - x, height: bounds.getInt32(8) - y };
  }
}

function layer(cursor: Cursor): PhotoshopLayer {
  const box = cursor.rectangle();
  const count = cursor.short();
  if (count > 56) layerLimit();
  const channels = Array.from({ length: count }, () => ({
    id: cursor.signed(),
    length: cursor.long(),
    start: 0,
  }));
  if (cursor.tag() !== '8BIM') damagedLayer();
  const blend = cursor.tag();
  const opacity = cursor.byte();
  const clipped = !!cursor.byte();
  const flags = cursor.byte();
  cursor.byte();
  const extra = cursor.section();
  const maskData = extra.section();
  const mask =
    maskData.left >= 18
      ? {
          ...maskData.rectangle(),
          outside: maskData.byte(),
          flags: maskData.byte(),
        }
      : undefined;
  extra.section();
  const length = extra.byte();
  let name = new TextDecoder('macintosh').decode(extra.bytes(length));
  extra.bytes((3 - (length % 4)) % 4);
  let section = 0;
  while (extra.left >= 12) {
    const signature = extra.tag();
    if (signature !== '8BIM' && signature !== '8B64') break;
    const key = extra.tag();
    const data = extra.section();
    if (key === 'luni' && data.left >= 4) {
      const size = data.long();
      if (size * 2 <= data.left)
        name = new TextDecoder('utf-16be').decode(data.bytes(Math.min(size, 256) * 2));
    }
    if ((key === 'lsct' || key === 'lsdk') && data.left >= 4) section = data.long();
  }
  const raster =
    !section &&
    box.width > 0 &&
    box.height > 0 &&
    channels.some((c) => c.id === 0 && c.length >= 2);
  return {
    ...box,
    name: name.replace(/\p{Cc}/gu, ' ').trim(),
    visible: !(flags & 2),
    opacity,
    blend,
    clipped,
    channels,
    section,
    raster,
    mask,
  };
}

async function records(source: PreviewBytes, start: number, length: number) {
  const cap = Math.min(length, 4 * 1024 * 1024);
  let size = Math.min(cap, 65536);
  for (;;) {
    const cursor = new Cursor(await source.read(start, size));
    try {
      const count = Math.abs(cursor.signed());
      if (count > 1024) layerLimit();
      const layers = Array.from({ length: count }, () => layer(cursor));
      let offset = start + cursor.offset;
      for (const item of layers)
        for (const channel of item.channels) {
          channel.start = offset;
          offset += channel.length;
          if (offset > start + length) damagedLayer();
        }
      return layers.reverse().filter((item) => item.section !== 3);
    } catch (error) {
      if (!(error instanceof NeedMore)) throw error;
      if (size === cap) return cap < length ? layerLimit() : damagedLayer();
      size = Math.min(cap, size * 2);
    }
  }
}

export async function photoshopLayers(source: PreviewBytes): Promise<PhotoshopDocument> {
  const read = async (start: number, length: number) => {
    if (start + length > source.size) damagedLayer();
    return asView(await source.read(start, length));
  };
  const header = await read(0, 30);
  const height = header.getUint32(14),
    width = header.getUint32(18),
    color = header.getUint16(24);
  if (header.getUint32(0) !== 0x38425053 || header.getUint16(4) !== 1) damagedLayer();
  if (!width || !height || width > 30000 || height > 30000 || width * height > 24000000)
    layerLimit();
  if (header.getUint16(22) !== 8 || ![1, 3].includes(color))
    throw new Error('Layer previews require an 8-bit RGB or grayscale PSD.');
  const result: PhotoshopDocument = { width, height, rgb: color === 3, layers: [] };
  const resources = 30 + header.getUint32(26);
  const start = resources + 4 + (await read(resources, 4)).getUint32(0);
  const outer = (await read(start, 4)).getUint32(0);
  if (!outer) return result;
  if (outer < 4 || start + 4 + outer > source.size) damagedLayer();
  const length = (await read(start + 4, 4)).getUint32(0);
  if (length > outer - 4) damagedLayer();
  if (length) result.layers = await records(source, start + 8, length);
  return result;
}

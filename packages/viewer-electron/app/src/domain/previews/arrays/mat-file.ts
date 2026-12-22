import { asView, type PreviewBytes } from '@/domain/previews/data/bytes';
import { inflateChecked } from '@/domain/previews/data/inflate';
import { check, dimensions, grid, limit, memorySource, type GridSeries, type Scalar } from './grid';
import { ReaderRefusal } from '@/domain/previews/reader-problem';

const scalar: Record<number, Scalar> = {
  1: 'i1',
  2: 'u1',
  3: 'i2',
  4: 'u2',
  5: 'i4',
  6: 'u4',
  7: 'f4',
  9: 'f8',
  12: 'i8',
  13: 'u8',
};
const budget = 64 * 1024 * 1024;

class Elements {
  private cursor = 0;
  constructor(
    private readonly data: Uint8Array,
    private readonly le: boolean,
  ) {}
  get done() {
    return this.cursor === this.data.length;
  }

  next() {
    const view = asView(this.data);
    const start = this.cursor;
    check(start + 8 <= this.data.length);
    const tag = view.getUint32(start, this.le);
    const small = tag >= 65536;
    const type = small ? view.getUint16(start, this.le) : tag;
    const length = small ? view.getUint16(start + 2, this.le) : view.getUint32(start + 4, this.le);
    const body = start + (small ? 4 : 8);
    if (small) check(length <= 4 && length > 0);
    // Compressed level 5 elements can be back-to-back without eight-byte padding.
    this.cursor = small ? start + 8 : body + (type === 15 ? length : Math.ceil(length / 8) * 8);
    check(this.cursor <= this.data.length);
    return { type, bytes: this.data.subarray(body, body + length) };
  }
}

function matrix(bytes: Uint8Array, le: boolean) {
  const elements = new Elements(bytes, le);
  const flags = elements.next();
  check(flags.type === 6 && flags.bytes.length === 8);
  const word = asView(flags.bytes).getUint32(0, le);
  const kind = word & 255;
  if (kind < 6 || kind > 15 || word & 0x800) return;
  const dims = elements.next();
  check(
    dims.type === 5 &&
      dims.bytes.length % 4 === 0 &&
      dims.bytes.length >= 8 &&
      dims.bytes.length <= 128,
  );
  const shape = Array.from({ length: dims.bytes.length / 4 }, (_, i) =>
    asView(dims.bytes).getInt32(4 * i, le),
  );
  if (shape.includes(0)) return;
  const name = elements.next();
  check([1, 2, 16].includes(name.type) && name.bytes.length <= 1024);
  const label =
    new TextDecoder()
      .decode(name.bytes)
      .replace(/\p{Cc}/gu, ' ')
      .trim() || 'Matrix';
  const data = elements.next();
  const type = scalar[data.type];
  check(type && data.bytes.length === dimensions(shape) * Number(type[1]));
  return grid(memorySource(data.bytes), {
    label,
    format: 'MATLAB',
    type,
    shape,
    width: shape[1]!,
    height: shape[0]!,
    start: 0,
    little: le,
    transpose: true,
  });
}

const legacyTypes: Scalar[] = ['f8', 'f4', 'i4', 'i2', 'u2', 'u1'];

function levelFour(data: Uint8Array) {
  const view = asView(data);
  const fields: GridSeries[] = [];
  let at = 0;
  let count = 0;
  while (at < data.length) {
    limit(++count <= 2048);
    check(at + 20 <= data.length);
    // MOPT encodes the machine, storage order, precision and matrix kind as decimal digits.
    const little = view.getUint32(at, true) < 100;
    const tag = view.getUint32(at, little) - (little ? 0 : 1000);
    const type = legacyTypes[Math.floor(tag / 10)];
    check(type && tag % 10 <= 2);
    const height = view.getUint32(at + 4, little);
    const width = view.getUint32(at + 8, little);
    const imaginary = view.getUint32(at + 12, little);
    const length = view.getUint32(at + 16, little);
    at += 20;
    check(imaginary <= 1 && length > 0 && length <= 1024 && data[at + length - 1] === 0);
    const label =
      new TextDecoder()
        .decode(data.subarray(at, at + length - 1))
        .replace(/\p{Cc}/gu, ' ')
        .trim() || 'Matrix';
    at += length;
    const start = at;
    at += height * width * Number(type[1]) * (1 + imaginary);
    check(Number.isSafeInteger(at) && at <= data.length);
    if (imaginary || tag % 10 !== 0 || !width || !height) continue;
    limit(fields.length < 1024);
    fields.push(
      grid(memorySource(data), {
        label,
        format: 'MATLAB 4',
        type,
        shape: [height, width],
        width,
        height,
        start,
        little,
        transpose: true,
      }),
    );
  }
  if (!fields.length)
    throw new ReaderRefusal('This MAT-file has no supported real numeric matrices.');
  return fields;
}

export async function matlab(source: PreviewBytes): Promise<GridSeries[]> {
  limit(source.size <= budget);
  check(source.size >= 20);
  const head = await source.read(0, Math.min(128, source.size));
  if (
    head.length < 128 ||
    asView(head).getUint32(0, true) < 100 ||
    asView(head).getUint32(0) < 1100
  )
    return levelFour(await source.read(0, source.size));
  const magic = new TextDecoder().decode(head.subarray(0, 16));
  if (magic.startsWith('MATLAB 7.') && asView(head).getUint16(124, head[126] === 73) === 0x0200)
    return (await import('./hdf')).hdf(source, 'MATLAB 7.3');
  const mark = asView(head).getUint16(126);
  const little = mark === 0x494d;
  check((little || mark === 0x4d49) && asView(head).getUint16(124, little) === 0x0100);
  const elements = new Elements(await source.read(128, source.size - 128), little);
  const fields: GridSeries[] = [];
  let remaining = budget,
    count = 0;
  while (!elements.done) {
    limit(++count <= 2048);
    let entry = elements.next();
    if (entry.type === 15) {
      const decoded = inflateChecked(entry.bytes, remaining);
      remaining -= decoded.byteLength;
      const packed = new Elements(decoded, little);
      entry = packed.next();
      check(packed.done);
    }
    check(entry.type === 14);
    const item = matrix(entry.bytes, little);
    if (item) fields.push(item);
    limit(fields.length <= 1024);
  }
  if (!fields.length)
    throw new ReaderRefusal('This MAT-file has no supported real numeric matrices.');
  return fields;
}

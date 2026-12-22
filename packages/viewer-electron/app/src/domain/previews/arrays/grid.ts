import type { PreviewBytes } from '@/domain/previews/data/bytes';
import { asView } from '@/domain/previews/data/bytes';
import { ReaderRefusal } from '@/domain/previews/reader-problem';

export interface GridInfo {
  label: string;
  format: string;
  type: string;
  shape: number[];
  width: number;
  height: number;
  frames: number;
  units?: string;
  medical?: boolean;
  inverted?: boolean;
}
export interface GridSlice {
  values: Float64Array;
  min: number;
  max: number;
  finite: number;
}
export interface GridSeries {
  info: GridInfo;
  read(index: number): Promise<GridSlice>;
}
export function check(ok: unknown): asserts ok {
  if (!ok) throw new ReaderRefusal('This array is incomplete or has an unsupported layout.');
}
export function limit(ok: unknown): asserts ok {
  if (!ok)
    throw new ReaderRefusal('This array exceeds the preview limit. Try a smaller slice or export.');
}
export function memorySource(data: Uint8Array): PreviewBytes {
  return {
    size: data.length,
    async read(at, n) {
      check(
        Number.isSafeInteger(at) &&
          at >= 0 &&
          Number.isSafeInteger(n) &&
          n >= 0 &&
          at + n <= data.length,
      );
      return data.subarray(at, at + n);
    },
  };
}

export type Scalar = 'u1' | 'i1' | 'u2' | 'i2' | 'u4' | 'i4' | 'f4' | 'f8' | 'i8' | 'u8';
export function readNumber(type: Scalar, le: boolean) {
  switch (type) {
    case 'u1':
      return (d: DataView, i: number) => d.getUint8(i);
    case 'i1':
      return (d: DataView, i: number) => d.getInt8(i);
    case 'i2':
      return (d: DataView, i: number) => d.getInt16(i, le);
    case 'u2':
      return (d: DataView, i: number) => d.getUint16(i, le);
    case 'i4':
      return (d: DataView, i: number) => d.getInt32(i, le);
    case 'u4':
      return (d: DataView, i: number) => d.getUint32(i, le);
    case 'f4':
      return (d: DataView, i: number) => d.getFloat32(i, le);
    case 'f8':
      return (d: DataView, i: number) => d.getFloat64(i, le);
    case 'i8':
    case 'u8':
      return (d: DataView, i: number) => {
        const n = Number(type === 'i8' ? d.getBigInt64(i, le) : d.getBigUint64(i, le));
        limit(Number.isSafeInteger(n));
        return n;
      };
  }
}
interface Layout extends Omit<GridInfo, 'type' | 'frames'> {
  type: Scalar;
  start: number;
  little: boolean;
  transpose?: boolean;
  slope?: number;
  intercept?: number;
  blank?: number;
  /** The space between consecutive records of an interleaved file. */
  record?: { frames: number; stride: number };
  bits?: { width: number; signed: boolean };
}
export function dimensions(shape: number[]) {
  check(
    shape.length > 0 && shape.length <= 32 && shape.every((n) => Number.isSafeInteger(n) && n > 0),
  );
  const count = shape.reduce((a, b) => a * b, 1);
  limit(Number.isSafeInteger(count));
  return count;
}
export function summarize(values: Float64Array): GridSlice {
  let min = Infinity,
    max = -Infinity,
    finite = 0;
  for (const n of values) {
    if (!Number.isFinite(n)) continue;
    finite++;
    if (n < min) min = n;
    if (n > max) max = n;
  }
  return { values, min: finite ? min : 0, max: finite ? max : 0, finite };
}

/** Only the visible plane is allocated, even for an uncompressed multi-gigabyte source. */
export function grid(source: PreviewBytes, layout: Layout): GridSeries {
  const {
    label,
    format,
    shape,
    type,
    width,
    height,
    start,
    little,
    units,
    medical,
    inverted,
    record,
    bits,
    slope = 1,
    intercept = 0,
  } = layout;
  const size = dimensions([width, height]);
  const frames = dimensions(shape) / size;
  check(
    Number.isSafeInteger(frames) &&
      frames > 0 &&
      Number.isFinite(slope) &&
      Number.isFinite(intercept),
  );
  limit(size <= 4_194_304 && width <= 16384 && height <= 16384 && frames <= 10_000_000);
  const step = Number(type[1]),
    bytes = size * step;
  const pos = (i: number) =>
    start +
    (record
      ? Math.floor(i / record.frames) * record.stride + (i % record.frames) * bytes
      : i * bytes);
  check(Number.isSafeInteger(start) && start >= 0 && pos(frames - 1) + bytes <= source.size);
  const info: GridInfo = {
    label,
    format,
    shape,
    type: bits
      ? (bits.signed ? 'int' : 'uint') + bits.width
      : ({ i: 'int', u: 'uint', f: 'float' }[type[0]!] ?? '') + step * 8,
    width,
    height,
    frames,
    units,
    medical,
    inverted,
  };
  const read = readNumber(type, little);
  return {
    info,
    async read(index: number) {
      check(Number.isInteger(index) && index >= 0 && index < frames);
      const block = asView(await source.read(pos(index), bytes));
      const values = new Float64Array(size);
      for (let i = 0; i < size; i++) {
        let raw = read(block, i * step);
        if (bits) {
          const shift = 32 - bits.width;
          raw = bits.signed ? (raw << shift) >> shift : (raw << shift) >>> shift;
        }
        const p = layout.transpose ? (i % height) * width + Math.floor(i / height) : i;
        values[p] = raw === layout.blank ? NaN : raw * slope + intercept;
      }
      return summarize(values);
    },
  };
}

import { tr } from '@/domain/language/text';
import { asView, type PreviewBytes } from '@/domain/previews/data/bytes';
import { check, grid, limit, memorySource, type GridSeries, type Scalar } from './grid';

const scalar: Record<number, Scalar> = {
  2: 'u1',
  4: 'i2',
  8: 'i4',
  16: 'f4',
  64: 'f8',
  256: 'i1',
  512: 'u2',
  768: 'u4',
  1024: 'i8',
  1280: 'u8',
};
async function expand(source: PreviewBytes): Promise<PreviewBytes> {
  limit(source.size <= 48 * 1024 * 1024);
  const compressed = new Uint8Array(await source.read(0, source.size));
  const chunks = new Blob([compressed])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'))
    .getReader();
  const expected = asView(compressed).getUint32(compressed.length - 4, true);
  limit(expected <= 128 * 1024 * 1024);
  const output = new Uint8Array(expected);
  let position = 0;
  try {
    for (;;) {
      const { done, value } = await chunks.read();
      if (done) break;
      check(position + value.length <= expected);
      output.set(value, position);
      position += value.length;
    }
  } finally {
    await chunks.cancel().catch(() => {});
  }
  check(position === expected);
  return memorySource(output);
}

/** Storage order only. No patient axes or orientation are inferred from the image. */
export async function nifti(source: PreviewBytes): Promise<GridSeries[]> {
  let prefix = asView(await source.read(0, 4));
  if (prefix.getUint16(0) === 0x1f8b) {
    source = await expand(source);
    prefix = asView(await source.read(0, 4));
  }
  const le = [348, 540].includes(prefix.getInt32(0, true));
  const header = prefix.getInt32(0, le);
  check(header === 348 || header === 540);
  const second = header === 540;
  const bytes = await source.read(0, header);
  const v = asView(bytes);
  check(
    second
      ? String.fromCharCode(...bytes.subarray(4, 12)) === 'n+2\0\r\n\x1a\n'
      : String.fromCharCode(...bytes.subarray(344, 348)) === 'n+1\0',
  );
  const dim = (i: number) =>
    second ? Number(v.getBigInt64(16 + i * 8, le)) : v.getInt16(40 + i * 2, le);
  const rank = dim(0);
  check(rank >= 2 && rank <= 7);
  const shape = Array.from({ length: rank }, (_, i) => dim(i + 1));
  const type = scalar[v.getInt16(second ? 12 : 70, le)];
  check(type && v.getInt16(second ? 14 : 72, le) === Number(type[1]) * 8);
  const start = second ? Number(v.getBigInt64(168, le)) : v.getFloat32(108, le);
  check(start >= header + 4);
  const scale = second ? v.getFloat64(176, le) : v.getFloat32(112, le);
  const offset = second ? v.getFloat64(184, le) : v.getFloat32(116, le);
  const apply = Number.isFinite(scale) && scale !== 0;
  return [
    grid(source, {
      label: tr('Volume'),
      format: 'NIfTI-' + (second ? 2 : 1),
      medical: true,
      shape,
      type,
      width: shape[0]!,
      height: shape[1]!,
      start,
      little: le,
      slope: apply ? scale : 1,
      intercept: apply ? offset : 0,
    }),
  ];
}

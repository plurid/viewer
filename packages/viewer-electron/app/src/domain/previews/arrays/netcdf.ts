import { ReaderRefusal } from '@/domain/previews/reader-problem';
import { asView, type PreviewBytes } from '@/domain/previews/data/bytes';
import { check, dimensions, grid, limit, readNumber, type GridSeries, type Scalar } from './grid';

const types: Record<number, Scalar> = { 1: 'i1', 2: 'u1', 3: 'i2', 4: 'i4', 5: 'f4', 6: 'f8' };
const round = (n: number) => Math.ceil(n / 4) * 4;
const decoder = new TextDecoder();
type Attributes = Map<string, string | number>;

/** CDF-1 and CDF-2 use the same header grammar except for variable offsets. */
function catalog(data: Uint8Array) {
  const view = asView(data);
  const version = data[3];
  if (view.getUint32(0) >>> 8 !== 0x434446 || (version !== 1 && version !== 2))
    throw new ReaderRefusal(
      'Viewer reads classic, 64-bit offset and NetCDF-4 arrays. This file uses a different layout.',
    );
  let at = 4;
  const next = () => {
    const n = view.getUint32(at);
    at += 4;
    return n;
  };
  const records = next();
  const list = (tag: number) => {
    const label = next(),
      count = next();
    check(label === tag || (!label && !count));
    limit(count <= 1024);
    return count;
  };
  const name = () => {
    const length = next();
    check(length > 0 && length <= 512 && length <= data.length - at);
    const text = decoder.decode(data.subarray(at, at + length));
    at += round(length);
    return text;
  };
  const attributes = () => {
    const count = list(12);
    const attrs: Attributes = new Map();
    for (let i = 0; i < count; i++) {
      const key = name(),
        code = next(),
        type = types[code],
        size = next();
      check(type);
      const length = size * Number(type[1]);
      check(length <= data.length - at);
      if (code === 2)
        attrs.set(
          key,
          decoder.decode(data.subarray(at, at + Math.min(160, length))).replace(/\0+$/, ''),
        );
      else if (size === 1) attrs.set(key, readNumber(type, false)(view, at));
      at += round(length);
    }
    return attrs;
  };
  const dims = Array.from({ length: list(10) }, () => {
    name();
    return next();
  });
  check(dims.filter((d) => !d).length <= 1);
  attributes();
  const variables = Array.from({ length: list(11) }, () => {
    const label = name(),
      rank = next();
    limit(rank <= 32);
    const axes = Array.from({ length: rank }, (_, i) => {
      const dim = dims[next()];
      check(dim !== undefined && (i === 0 || dim));
      return dim;
    });
    const attrs = attributes(),
      code = next(),
      type = types[code],
      stored = next();
    check(type);
    const start = version === 1 ? next() : Number(view.getBigUint64(at));
    if (version === 2) at += 8;
    const repeated = axes[0] === 0;
    const sizes = repeated ? axes.slice(1) : axes;
    const shape = sizes.length ? sizes : [1];
    const bytes = dimensions(shape) * Number(type[1]);
    check(
      Number.isSafeInteger(bytes) &&
        (stored === round(bytes) || stored === bytes || stored === 0xffffffff),
    );
    return { label, type, start, shape, repeated, bytes, attrs, code };
  });
  return { records, variables, header: at };
}

export async function netcdf(source: PreviewBytes): Promise<GridSeries[]> {
  const { records, variables, header } = catalog(
    await source.read(0, Math.min(source.size, 1024 * 1024)),
  );
  const repeated = variables.filter((v) => v.repeated);
  // A lone record variable has no padding between its records, even with a padded vsize.
  const stride = repeated.reduce(
    (p, v) => p + (repeated.length === 1 ? v.bytes : round(v.bytes)),
    0,
  );
  const series: GridSeries[] = [];
  for (const variable of variables) {
    const { label, start, shape: sizes, type, attrs } = variable;
    if (variable.code === 2 || (variable.repeated && !records)) continue;
    check(start >= header);
    const width = sizes.at(-1)!,
      height = sizes.at(-2) ?? 1;
    const num = (key: string) => {
      const n = attrs.get(key);
      return typeof n === 'number' ? n : undefined;
    };
    const unit = attrs.get('units');
    const shape = variable.repeated ? [records, ...sizes] : sizes;
    const record = variable.repeated
      ? { frames: dimensions(sizes) / (width * height), stride }
      : undefined;
    series.push(
      grid(source, {
        label,
        start,
        shape,
        type,
        format: 'NetCDF',
        width,
        height,
        little: false,
        record,
        slope: num('scale_factor'),
        intercept: num('add_offset'),
        blank: num('_FillValue') ?? num('missing_value'),
        units: typeof unit === 'string' ? unit : undefined,
      }),
    );
  }
  check(series.length);
  return series.sort((a, b) => b.info.width * b.info.height - a.info.width * a.info.height);
}

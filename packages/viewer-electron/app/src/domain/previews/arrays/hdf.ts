import { File, Dataset, Group, Module, ready, type Metadata } from 'h5wasm';
import type { PreviewBytes } from '@/domain/previews/data/bytes';
import { check, dimensions, grid, limit, type GridSeries, type Scalar } from './grid';
import { ReaderRefusal } from '@/domain/previews/reader-problem';

let serial = 0;
const signature = [137, 72, 68, 70, 13, 10, 26, 10];

function scalar(meta: Metadata): Scalar | undefined {
  if (meta.vlen || meta.array_type || meta.enum_type || meta.virtual_sources?.length) return;
  if (meta.type === 0 && [1, 2, 4, 8].includes(meta.size))
    return ((meta.signed ? 'i' : 'u') + meta.size) as Scalar;
  if (meta.type === 1 && [4, 8].includes(meta.size)) return meta.size === 4 ? 'f4' : 'f8';
}

function attribute(dataset: Dataset, name: string) {
  const attrs = dataset.attrs;
  const entry = Object.hasOwn(attrs, name) ? attrs[name] : undefined;
  if (!entry) return;
  const meta = entry.metadata;
  if (meta.total_size !== 1 || meta.size > 4096 || (meta.type !== 3 && !scalar(meta))) return;
  const raw = entry.value;
  const value = typeof raw === 'object' && raw && 'length' in raw ? raw[0] : raw;
  if (typeof value === 'string')
    return value
      .replace(/\p{Cc}/gu, ' ')
      .trim()
      .slice(0, 200);
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'bigint' && Number.isSafeInteger(Number(value))) return Number(value);
}

function calibrated(dataset: Dataset) {
  const unit = attribute(dataset, 'units');
  const number = (name: string) => {
    const value = attribute(dataset, name);
    return typeof value === 'number' ? value : undefined;
  };
  return {
    slope: number('scale_factor'),
    intercept: number('add_offset'),
    blank: number('_FillValue') ?? number('missing_value'),
    units: typeof unit === 'string' ? unit : undefined,
  };
}

function withFile<T>(name: string, read: (file: File) => T): T {
  const file = new File(name, 'r');
  check(file.file_id >= 0n);
  try {
    return read(file);
  } finally {
    file.close();
  }
}

function slice(name: string, path: string, shape: number[], index: number, length: number) {
  const offset = shape.map(() => 0n);
  const count = shape.map(BigInt);
  for (let i = shape.length - 3; i >= 0; i--) {
    offset[i] = BigInt(index % shape[i]!);
    index = Math.floor(index / shape[i]!);
    count[i] = 1n;
  }
  check(!index);
  return withFile(name, (file) => {
    const ptr = Module._malloc(length);
    limit(ptr);
    try {
      // The high-level slice API discards the H5Dread status, even on a failed checksum.
      const status = Module.get_dataset_data(
        file.file_id,
        path,
        count,
        offset,
        shape.map(() => 1n),
        BigInt(ptr),
      );
      if (status < 0)
        throw new ReaderRefusal('This HDF5 slice is incomplete or could not be decoded.');
      return Module.HEAPU8.slice(ptr, ptr + length);
    } finally {
      Module._free(ptr);
    }
  });
}

function series(name: string, dataset: Dataset, format: string) {
  if (format === 'MATLAB 7.3') {
    const kind = attribute(dataset, 'MATLAB_class');
    if (
      attribute(dataset, 'MATLAB_empty') ||
      (kind !== undefined &&
        !(typeof kind === 'string' && /^(?:u?int(?:8|16|32|64)|single|double|logical)$/.test(kind)))
    )
      return;
  }
  const meta = dataset.metadata;
  const type = scalar(meta);
  const stored = meta.shape;
  if (!type || !stored?.length || stored.includes(0)) return;
  const bytes = dimensions(stored) * meta.size;
  limit(Number.isSafeInteger(bytes));
  if (meta.chunks) limit(dimensions(meta.chunks) * meta.size <= 32 * 1024 * 1024);
  if (dataset.filters.some((f) => ![1, 2, 3, 5, 6].includes(f.id))) return;
  const transpose = format === 'MATLAB 7.3';
  const shape = transpose ? stored.slice().reverse() : stored;
  const width = transpose ? (shape[1] ?? 1) : shape.at(-1)!;
  const height = transpose ? shape[0]! : (shape.at(-2) ?? 1);
  const path = dataset.path;
  const source: PreviewBytes = {
    size: bytes,
    async read(start, length) {
      check(length === width * height * meta.size && start % length === 0);
      return slice(name, path, stored, start / length, length);
    },
  };
  return grid(source, {
    shape,
    type,
    format,
    width,
    height,
    start: 0,
    transpose,
    little: true,
    label: path.slice(1),
    ...calibrated(dataset),
  });
}

function datasets(file: File, format: string) {
  const queue: Group[] = [file];
  const seen = new Set<string>();
  const entries: GridSeries[] = [];
  let budget = 8192;
  for (const group of queue) {
    const keys = group.keys();
    budget -= keys.length;
    limit(budget >= 0);
    for (const key of keys) {
      if (!key || key === '.' || key === '..' || /[\p{Cc}/]/u.test(key)) continue;
      if (format === 'MATLAB 7.3' && key.startsWith('#')) continue;
      const path = (group.path === '/' ? '' : group.path) + '/' + key;
      if (path.length > 1024 || path.split('/').length > 24) continue;
      if (group.get_link(path) !== null || Object.hasOwn(group.get_external_link(path), 'filename'))
        continue;
      const item = group.get(key);
      if (!(item instanceof Group || item instanceof Dataset)) continue;
      const identity = item.create_reference().ref_data.join('.');
      if (seen.has(identity)) continue;
      seen.add(identity);
      if (item instanceof Group) queue.push(item);
      else {
        try {
          const field = series(file.filename, item, format);
          if (field) entries.push(field);
        } catch (error) {
          if (!(error instanceof ReaderRefusal)) throw error;
        }
      }
      limit(entries.length <= 1024);
    }
  }
  if (!entries.length)
    throw new ReaderRefusal('This HDF5 file has no numeric arrays within the preview limits.');
  // NetCDF coordinate vectors and boundary tables often precede the field they describe.
  const priority = (item: GridSeries) =>
    item.info.shape.length < 2 ? 0 : format === 'NetCDF-4' ? item.info.shape.length : 1;
  return entries.sort((a, b) => priority(b) - priority(a));
}

/** The browser build has a private in-memory filesystem in this file's worker. It never mounts host paths. */
export async function hdf(source: PreviewBytes, format: 'HDF5' | 'NetCDF-4' | 'MATLAB 7.3') {
  limit(source.size <= 64 * 1024 * 1024);
  check(source.size >= 8);
  const bytes = await source.read(0, source.size);
  let offset = 0;
  while (
    offset + signature.length <= bytes.length &&
    !signature.every((b, i) => bytes[offset + i] === b)
  )
    offset = offset ? offset * 2 : 512;
  check(offset + signature.length <= bytes.length);
  if (format === 'MATLAB 7.3')
    check(
      offset === 512 &&
        new TextDecoder().decode(bytes.subarray(0, 20)).match(/^MATLAB 7\.[03] MAT-file/),
    );
  await ready;
  const name = '/array-' + ++serial + '.h5';
  Module.FS.writeFile(name, bytes);
  return withFile(name, (file) => datasets(file, format));
}

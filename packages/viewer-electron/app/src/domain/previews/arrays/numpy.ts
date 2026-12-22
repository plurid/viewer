import { unzipSync } from 'fflate';
import { tr } from '@/domain/language/text';
import { ReaderRefusal } from '@/domain/previews/reader-problem';
import { asView, type PreviewBytes } from '@/domain/previews/data/bytes';
import { check, grid, limit, memorySource, type GridSeries, type Scalar } from './grid';

/** Read just NumPy's scalar descriptor and positive integer shape. The Python header is never evaluated. */
export async function numpy(source: PreviewBytes, label = tr('Array')): Promise<GridSeries[]> {
  const prefix = await source.read(0, 10);
  check(
    prefix[0] === 147 &&
      String.fromCharCode(...prefix.subarray(1, 6)) === 'NUMPY' &&
      [1, 2, 3].includes(prefix[6]!),
  );
  const first = prefix[6] === 1;
  const start = first ? 10 : 12;
  const n = first
    ? asView(prefix).getUint16(8, true)
    : asView(await source.read(8, 4)).getUint32(0, true);
  limit(n <= 65536);
  const text = new TextDecoder().decode(await source.read(start, n));
  const descriptor = /['"]descr['"]\s*:\s*['"]([<>=|])(i[1248]|u[1248]|f[48]|b1)['"]/.exec(text);
  if (!descriptor)
    throw new ReaderRefusal(
      'Viewer opens numeric arrays only. Object and structured arrays are unavailable.',
    );
  const order = /['"]fortran_order['"]\s*:\s*(True|False)/.exec(text);
  const dims = /['"]shape['"]\s*:\s*\(([\d,\s]*)\)/.exec(text);
  check(dims && order && text.endsWith('\n'));
  const shape = dims[1]!.trim().replace(/,$/, '').split(',').map(Number);
  const transpose = order[1] === 'True' && shape.length > 1;
  const width = transpose ? shape[1]! : shape.at(-1)!;
  const height = transpose ? shape[0]! : (shape.at(-2) ?? 1);
  const type = descriptor[2] === 'b1' ? 'u1' : (descriptor[2] as Scalar);
  check(descriptor[1] !== '|' || type[1] === '1');
  return [
    grid(source, {
      label,
      format: 'NumPy',
      shape,
      width,
      height,
      transpose,
      start: start + n,
      type,
      little: descriptor[1] !== '>',
    }),
  ];
}

export async function numpyArchive(source: PreviewBytes): Promise<GridSeries[]> {
  limit(source.size <= 32 * 1024 * 1024);
  let remaining = 64 * 1024 * 1024;
  const names = new Set<string>();
  const files = unzipSync(await source.read(0, source.size), {
    filter: (entry) => {
      const name = entry.name;
      check(/^[^/\\\x00-\x1f]{1,200}\.npy$/i.test(name) && !names.has(name));
      names.add(name);
      remaining -= entry.originalSize;
      limit(names.size <= 128 && remaining >= 0);
      return true;
    },
  });
  const series: GridSeries[] = [];
  for (const [name, bytes] of Object.entries(files))
    series.push(...(await numpy(memorySource(bytes), name.slice(0, -4))));
  check(series.length);
  return series;
}

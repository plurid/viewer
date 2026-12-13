import { expect, it } from 'vitest';
import { zipSync } from 'fflate';
import { byteSource } from './support/byte-source';
import { numpy, numpyArchive } from '../src/domain/previews/arrays/numpy';
import { npy } from '../tools/playground/samples/arrays';

it('reads just a header and the requested slice of a NumPy cube', async () => {
  const data = npy(
    [2, 2, 3],
    Array.from({ length: 12 }, (_, i) => i - 4),
  );
  const ranges: number[][] = [];
  const source = byteSource(data);
  const [series] = await numpy({
    ...source,
    async read(at, n) {
      ranges.push([at, n]);
      return source.read(at, n);
    },
  });
  expect(series!.info).toMatchObject({ width: 3, height: 2, frames: 2, shape: [2, 2, 3] });
  expect(ranges.every(([at, n]) => at! + n! <= data.length - 24)).toBe(true);
  const slice = await series!.read(1);
  expect([...slice.values]).toEqual([2, 3, 4, 5, 6, 7]);
  expect(slice).toMatchObject({ min: 2, max: 7, finite: 6 });
  expect(ranges.at(-1)).toEqual([data.length - 12, 12]);
  await expect(series!.read(2)).rejects.toThrow();
});
it('keeps Fortran matrices in row order and handles big endian signed samples', async () => {
  const file = npy([2, 3], [1, -1, 2, -2, 3, -3], true, true);
  const [matrix] = await numpy(byteSource(file));
  expect([...(await matrix!.read(0)).values]).toEqual([1, 2, 3, -1, -2, -3]);
});
it('selects separate numeric members from NumPy archives without unpacking to disk', async () => {
  const file = zipSync({ 'm.npy': npy([1, 2], [5, 7]), 'v.npy': npy([2], [8, 9]) });
  const series = await numpyArchive(byteSource(file));
  expect(series.map((s) => s.info.label)).toEqual(['m', 'v']);
  expect([...(await series[1]!.read(0)).values]).toEqual([8, 9]);
});
it('refuses pickles, impossible shapes, short arrays and traversal names', async () => {
  const pickle = npy([2], [4, 5]);
  pickle.write('|O8', pickle.indexOf('<i2'));
  for (const file of [pickle, npy([90000000, 3], [4, 5]), npy([2, 2], [4, 5])])
    await expect(numpy(byteSource(file))).rejects.toThrow();
  await expect(
    numpyArchive(byteSource(zipSync({ '../data.npy': npy([2], [2, 3]) }))),
  ).rejects.toThrow();
});

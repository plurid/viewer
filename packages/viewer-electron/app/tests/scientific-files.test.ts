import { expect, it } from 'vitest';
import { byteSource } from './support/byte-source';
import { fitsData, netcdfData, waves } from '../tools/playground/samples/arrays';
import { fits } from '../src/domain/previews/arrays/fits';
import { netcdf } from '../src/domain/previews/arrays/netcdf';

it('reads FITS headers in full blocks, scales signed pixels and excludes blank pixels from range', async () => {
  const [field] = await fits(byteSource(fitsData()));
  expect(field!.info).toMatchObject({ width: 64, height: 48, frames: 2, units: 'adu' });
  const zero = await field!.read(0);
  expect(zero.finite).toBe(64 * 48 - 1);
  expect(zero.values[0]).toBeNaN();
  expect(zero.values[1]).toBe(waves(1)[1]! * 0.5 + 100);
  expect((await field!.read(1)).values[0]).toBe(waves(2)[64 * 48]! * 0.5 + 100);
});
it.each([1, 2])(
  'reads classic NetCDF revision %d with fill, scale and interleaved record variables',
  async (version) => {
    const series = await netcdf(byteSource(netcdfData(version)));
    const field = series.find((s) => s.info.label === 'temperature')!;
    expect(field.info).toMatchObject({ width: 4, height: 3, frames: 2, units: 'K' });
    const frame = await field.read(1);
    expect(frame.values[0]).toBe(279);
    expect(frame.values[10]).toBeNaN();
    expect(frame.finite).toBe(11);
    const lat = series.find((s) => s.info.label === 'latitude')!;
    expect([...(await lat.read(0)).values]).toEqual([-20, 0, 20]);
    const quality = series.find((s) => s.info.label === 'quality')!;
    expect([...(await quality.read(1)).values]).toEqual([2]);
  },
);
it('refuses oversized axes, out of bounds data and malformed variable counts', async () => {
  const file = fitsData();
  file.write('9999999999', 80 * 3 + 10);
  await expect(fits(byteSource(file))).rejects.toThrow();
  const net = netcdfData(1);
  await expect(netcdf(byteSource(net.subarray(0, net.length - 10)))).rejects.toThrow();
  net.writeUInt32BE(0xffffffff, 12);
  await expect(netcdf(byteSource(net))).rejects.toThrow();
});

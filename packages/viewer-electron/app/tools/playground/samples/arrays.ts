import type { Sample } from '@tools/playground/types';
import { zipSync } from 'fflate';
import { sample } from './documents';

export function npy(shape: number[], values: number[], fortran = false, big = false) {
  const details =
    "{'descr': '" +
    (big ? '>' : '<') +
    "i2', 'fortran_order': " +
    (fortran ? 'True' : 'False') +
    ", 'shape': (" +
    shape.join(', ') +
    ',), }';
  const header = details.padEnd(Math.ceil((details.length + 11) / 64) * 64 - 11) + '\n';
  const file = Buffer.alloc(10 + header.length + 2 * values.length);
  file.set([147, 78, 85, 77, 80, 89, 1, 0]);
  file.writeUInt16LE(header.length, 8);
  file.write(header, 10);
  values.forEach((v, i) =>
    big
      ? file.writeInt16BE(v, 10 + header.length + 2 * i)
      : file.writeInt16LE(v, 10 + header.length + 2 * i),
  );
  return file;
}
export function waves(slices: number) {
  return Array.from({ length: 64 * 48 * slices }, (_, i) => {
    const x = i % 64,
      y = Math.floor(i / 64) % 48,
      z = Math.floor(i / (64 * 48));
    const r = Math.hypot(x - 32 - z * 5, y - 24 + z * 2);
    return Math.round(
      300 * Math.exp((-r * r) / 580) * Math.cos(r * 0.47) + 120 * Math.sin(x * 0.12 + y * 0.2 - z),
    );
  });
}
export function arraySamples(): Sample[] {
  const data = npy([3, 48, 64], waves(3));
  return [
    sample('previews/arrays/Waves.npy', ['npy'], 'Amplitude field', 'Three numeric slices.', data),
    sample(
      'previews/arrays/Experiment.npz',
      ['npz'],
      'Two datasets',
      'Amplitude field and time series.',
      Buffer.from(
        zipSync({ 'Amplitude.npy': data, 'Reading.npy': npy([64], waves(1).slice(0, 64)) }),
      ),
    ),
    ...['fits', 'fts'].map((ext) =>
      sample(
        'previews/arrays/Amplitude.' + ext,
        [ext],
        'FITS image stack',
        'Two signed images and a missing sample.',
        fitsData(),
      ),
    ),
    ...['nc', 'netcdf'].map((ext, index) =>
      sample(
        'previews/arrays/Weather.' + ext,
        [ext],
        'NetCDF variables',
        'Three variables in record and fixed dimensions.',
        netcdfData(index + 1),
      ),
    ),
  ];
}

export function fitsData() {
  const lines = [
    'SIMPLE  =                    T',
    'BITPIX  =                   16',
    'NAXIS   =                    3',
    'NAXIS1  =                   64',
    'NAXIS2  =                   48',
    'NAXIS3  =                    2',
    'BSCALE  =                  0.5',
    'BZERO   =                  100',
    'BLANK   =               -32768',
    "BUNIT   = 'adu'",
    'END',
  ];
  const values = waves(2);
  const file = Buffer.alloc(2880 + Math.ceil((values.length * 2) / 2880) * 2880);
  file.write(
    lines
      .map((s) => s.padEnd(80))
      .join('')
      .padEnd(2880),
  );
  values[0] = -32768;
  values.forEach((value, i) => file.writeInt16BE(value, 2880 + 2 * i));
  return file;
}

// Classic and 64-bit offset files from scipy.io, with two interleaved record variables.
export function netcdfData(version: number) {
  return Buffer.from(
    version === 1
      ? 'Q0RGAQAAAAIAAAAKAAAAAwAAAAR0aW1lAAAAAAAAAAhsYXRpdHVkZQAAAAMAAAAJbG9uZ2l0dWRlAAAAAAAABAAAAAAAAAAAAAAACwAAAAMAAAAIbGF0aXR1ZGUAAAABAAAAAQAAAAAAAAAAAAAABQAAAAwAAAFAAAAAC3RlbXBlcmF0dXJlAAAAAAMAAAAAAAAAAQAAAAIAAAAMAAAABAAAAAV1bml0cwAAAAAAAAIAAAABSwAAAAAAAAxzY2FsZV9mYWN0b3IAAAAFAAAAAT8AAAAAAAAKYWRkX29mZnNldAAAAAAABQAAAAFDiIAAAAAACl9GaWxsVmFsdWUAAAAAAAMAAAABgAEAAAAAAAMAAAAYAAABTAAAAAdxdWFsaXR5AAAAAAEAAAAAAAAAAAAAAAAAAAAEAAAABAAAAWTBoAAAAAAAAEGgAAAAAAABAAIAAwAEAAUABgAHAAgACQAKAAsAAAABAAwADQAOAA8AEAARABIAEwAUABWAAQAXAAAAAg=='
      : 'Q0RGAgAAAAIAAAAKAAAAAwAAAAR0aW1lAAAAAAAAAAhsYXRpdHVkZQAAAAMAAAAJbG9uZ2l0dWRlAAAAAAAABAAAAAAAAAAAAAAACwAAAAMAAAAIbGF0aXR1ZGUAAAABAAAAAQAAAAAAAAAAAAAABQAAAAwAAAAAAAABTAAAAAt0ZW1wZXJhdHVyZQAAAAADAAAAAAAAAAEAAAACAAAADAAAAAQAAAAFdW5pdHMAAAAAAAACAAAAAUsAAAAAAAAMc2NhbGVfZmFjdG9yAAAABQAAAAE/AAAAAAAACmFkZF9vZmZzZXQAAAAAAAUAAAABQ4iAAAAAAApfRmlsbFZhbHVlAAAAAAADAAAAAYABAAAAAAADAAAAGAAAAAAAAAFYAAAAB3F1YWxpdHkAAAAAAQAAAAAAAAAAAAAAAAAAAAQAAAAEAAAAAAAAAXDBoAAAAAAAAEGgAAAAAAABAAIAAwAEAAUABgAHAAgACQAKAAsAAAABAAwADQAOAA8AEAARABIAEwAUABWAAQAXAAAAAg==',
    'base64',
  );
}

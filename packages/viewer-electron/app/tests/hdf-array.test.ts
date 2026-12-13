import { inflateSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';
import { openArray } from '../src/domain/previews/arrays/open';
import { numericFile } from '../tools/playground/samples/hdf';
import { byteSource } from './support/byte-source';

// h5py encodings with a cycle, an extra large sibling, and a MATLAB user block.
const decode = (base64: string) => byteSource(inflateSync(Buffer.from(base64, 'base64')));
const mixed =
  'eNrtWE1PE0EYfme3W5YKWBBpBZTiJ4pS40dCvAgIpIkJEiXGk1DbqW1cWtLdoje5mOAP8OPixZM3f4FJY2JCYozGkxcTY+If8OQN39mZ2XYHKNWDwbBP82Y63+37Pjuz7/M4NTndHumNAINpQgiiUI91gZ99/rrsXxAlEeWqKF9psj3i9sVFe1Ss/0M0fBHtc9enptjodQVyn28GL+MQYDciNTU+y8pboj4myjXNP266QK0slsWSQ20syzRTKmdtSFuFNKsn3QHJObq4RMtpp1Kmfv6q/CL40eraOwV/Uzqv543m+DtqBvwN+Fvjb0Kel4Z/nErMOzRXYl8lP0f/cN8bM9cmCZ7qptxX9/Nd5XFCOffl4zWkrCtviWpP4/0l3z/H/u/4yXtMOo6ISBCdN0g/yVJX6mq7jh5kM6Otso971MBIsXZN19yF98CsWye6XMd0zyQ7X8nlLOqtS0R7luastEMx4rV9GHCsk8nT8vlzvN0Ukda10EprjRKa+IkaKPd1db//oue80jxeDbU0x4Pt+LfbwO4N5kf13mj2nngn3suU8GyJr30qrxvzNkCAAAECBAgQIECAADsHbSIzJxDGXMyESrHgMJ1rH+Hv9vL9/qo3XuStmFm24fj56YJl3UxbFaGDRU1/Pirnv1iX88e8+d04P53NzpdyOZs6vL8zMSByzwTETIg9VPOSldUr/nXa3XXsTNqi87l0ximVm1oH4DKvG0pezjMnQrbKy3l+Lf3j5dsaz7dNMV8nn2KbZ0LPdzQfxie28whRPKnDkvu9R+PZ370md6pnit1k1ii9Dg09/z3uz0Ulzv6VR0yY0Dz5YXN5NiJ+iip6fOjldSm6hYVoQkxiuIJy1+Z6cth7eAxXh5YiWViGAlqELu2XxcLyYTbHWkoVxy5kKfYvFmy7ULw7kr8ISWrZ9H6eCnFwY6hTvAw1FqVC24hTIVWkMsF7GBuHzhDyQlUJwsI/IX+d392wSLGp5vfwMjvq7DcHNsytV79C7n9k8wBa3P8H0OryhAly7PACPLYAOtD2iqOyE62LURytWwgyLOwswGx3tiOjE3NQP9pBtENoA8Krg2iH0Y6gHUU7hnYc7QRw8fUk2im0YbTTaGfQRtCSaA9uZxZ+faxWq2sXnj160g5tL8nrp8PvB1k7kOWOmZEibvUWLvVHeuK/ARKo6sA=';
const oversized =
  'eNrr9HBx4+WS4mIAAQ4OBhYGAQZk8B8KZrCh8mHyCVCaEUp3QOkVTDBxRrCcBFRcEGo+urqQIFdXkOr/aABmjwELhEZ13SgYKcDD1TEAREdA+QpQ+gQTqrri3MScHCBdkp8fn5NYlJ6Klj4tSLSXkYEVopcRxoekZEZGiADMehjNDJQHyQgq2DNwgEUcGEy4GUz+M0PkWYGiIHkmJiawARxQ85gZK1ixp/COQRUPwX7+LoxA33LA4oEZv3qYbzpYR9MwJhByOHsGBBgcMNOZBoSGJBOGBW34aWZgSDNCwxsiwoGa3pjR0hsTM6yIZYImX6jNDYMiZAC/Dkfv';
const matlab =
  'eNrtVs1OwkAQnm2plIpG48V42sSLByUY/4gna0QxESXKgZtWXJSkoGlL1DfQmy/g3aNHj56MT2B8Ap/BG267u8A2Iv7EqJG5TGeY3S6z3/dNs2Z+zVzEc4kpnDXzE6WyTcZxzra80qFTmccra+sFc3Z6HGeWlmewWzwgFQtPJpJJnMCfNhCmrGahaz9q5/Ri+4wRIwh0HSIwwO+GuTq3p345Fut3uEfcn3F/pYg8Cn4b5vlBvn+4Lr+ZTvvV9ZCJ9yQjzI91r+xfWiZt5nxfEHjg/l6R6zxSOSKO5dUcEsSjDim5owC2tUtsGteqNZfsNfHaCU8IelgtEnGKeRW10gRUkGjTNq9S/PsrB2Iix/iggR7kFUUJNtY5Y1R0orGVw9K54rwDCPporQ7ZQMe3i7blun5+CPl7Nv9nuepNzgZPqS/dw9b6xhKiKiFOc6HJ/L/h8WOUeSH218bb++rcY/XtOnFfd71/HNB+ExXQ6pcUYFEwaAN6IQbxdnoZ7msnvdyJyX3t2v/WSz7V4Tkq15X3q4e+VAr+Zr4May2klwzJCCFJJ1BYD3WB1YUOenhlvI7si195D0wvUeO0uS4hP4mrdvNYxpcamrsNfMF75+0tnyw9H563kZZzFg8shz0VvrUvVSBw3LErSruvkHez7iEu64joSqrRlXizK/QbzDsV1aiFrWH2Uz58a3f40IQX6zOIvw==';

it('reads gzip, shuffle and Fletcher32 together, converting big-endian temperatures with calibration, units and missing values', async () => {
  for (const ext of ['h5', 'hdf5', 'nc', 'nc4', 'netcdf']) {
    const netcdf = ext.includes('nc') || ext === 'netcdf';
    const result = await openArray(byteSource(numericFile(netcdf ? 'nc4' : 'h5')), ext);
    const series = result[0]!;
    expect(series.info).toMatchObject({
      format: netcdf ? 'NetCDF-4' : 'HDF5',
      label: netcdf ? 'Temperature' : 'Field/Temperature',
      units: 'K',
      type: 'int16',
      width: 3,
      height: 2,
      frames: 2,
    });
    const first = await series.read(0);
    expect([...first.values]).toEqual([273.5, 274, NaN, 275, 275.5, 276]);
    expect(first.finite).toBe(5);
    expect([...(await series.read(1)).values]).toEqual([276.5, 277, 277.5, 278, 278.5, 279]);
    await expect(series.read(2)).rejects.toThrow();
  }
});

it('opens a NetCDF field ahead of boundary coordinates and retains both datasets', async () => {
  const datasets = await openArray(
    decode(
      'eNrtWs1PE1EQn7e7haWAlIhQDVG8ISaGKAfiRWq7CLEUQonxQCyb7m5osrSk3RpucjHBu18HTYzx4E0PHjg2njAevHj06B/hDXf75i3dV3ZDqhKI73d5O7Mz72Nm3sub2X0yl5ntj1+IgwdVBQUS0Ip9xJeJIM3er2FLsN3B9r3E+KT5Lon8Qeyfl1tZ1jRPep8DG2dSoW1wdgL/C+a01JLX3kd6Gts9KSh3u1IvGzUAB2lbp092pUzjzNzYNKu6U6+agbgdCxmXQIzKEEaP01aiDDZ8WCu7EetJJlQApWWkGKhNviTRjlTcITLZih0e6dsnwg/53GKGNGePdpOj5cexfdoTLcfOhzdd0XLMT7vd0XLMejuxkxvTBONEbj7HuTijFiGE/KW4eomWVQNz6INJHK/LfaNCOpvK5136LNqQ7Y/M/IKWy88v5gr5dCqruXrj/v7w9HKpBQ1QT2rRc3x/UI98x+FnOP4qBkqDs8+/t8vH7uOyi9Kix84ltv6hnsPtMnqlM7vIvj06tcueyixxrHbBc5qtfyXELj9C7CI15ziN9Bn3WYVCznSKhjWVKW2UjENsQLh92ak++UN9ye+nl/Mt9ieHxTxE8n3f97B3iaDvZer7XliisSWzftTm7a22Xrcs22yZH+UbpuWGsYlroeN4cGWd4rpZvXGd7Sy6TllS3sXbjz4JON/+HKb0Fjm4GxJXjL8bJo94zr7Cu+s5zk9h+DTRfk5H2VtAQEBAQEBAQEBA4OTgIPekOWu9XHJqXu5JWC5Ncbctf+ul+dtsybbv6XbdxDxFDeZRTP/1PtOf8fWHXH3dMAoVy6qZWAwZHLvk538jKow84vOS7Z10sJ/+Zj+1om6bBUsvOpXqkfoBuEX72UT+gDvjZEtunp3PrwCcx5WMYBUkrIbgcVcx6VI4OsbRXrHpTnoxS1qKcWxeKlebk0L4MsdntUElRD4WIt/F8fna4dqA2CMCAgICAgICAgICAgICAp2iD3b9uoMDSVjWZrVlLZfWsO4wLNHSgKE7ul8ciQCrTxilDbNcK+GfAvyfG+1IAPe9Hesb/Hd7/h+l0zp/csrnz+pBWw+Ka7++NRqNvakXj5/1Q99b8uH51a+XPT6Qh2dy18oXAT7DzdH4cPI3C1DrHg==',
    ),
    'nc',
  );
  expect(datasets[0]!.info.label).toBe('Temperature');
  expect(datasets.map((d) => d.info.label)).toContain('Bounds');
});

it('skips links, cycles and nonnumeric data, and indexes higher dimensions in storage order', async () => {
  const values = await openArray(decode(mixed), 'hdf5');
  expect(values.map(({ info }) => info.label).sort()).toEqual(['Field/Temperature', 'values']);
  const tensor = values.find((v) => v.info.label === 'values')!;
  expect(tensor.info.frames).toBe(4);
  expect([...(await tensor.read(2)).values]).toEqual(Array.from({ length: 12 }, (_, i) => 24 + i));
});

it('keeps a readable sibling when an array is too large and checks source limits first', async () => {
  const values = await openArray(decode(oversized), 'h5');
  expect(values.map((item) => item.info.label)).toEqual(['small']);
  expect([...(await values[0]!.read(0)).values]).toEqual([4.5, 2.1]);
  const read = vi.fn();
  await expect(openArray({ size: 512 * 1024 * 1024, read }, 'h5')).rejects.toThrow(/limit/);
  expect(read).not.toHaveBeenCalled();
  await expect(openArray(byteSource(Uint8Array.of(42)), 'h5')).rejects.toThrow();
});

it('checks HDF5 read status on a corrupt chunk instead of displaying residual memory', async () => {
  const bytes = numericFile('h5');
  bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 255;
  const [values] = await openArray(byteSource(bytes), 'h5');
  await expect(values!.read(1)).rejects.toThrow();
});

it('exposes v7.3 MAT dimensions in MATLAB order without listing internal references', async () => {
  const items = await openArray(decode(matlab), 'mat');
  expect(items).toHaveLength(1);
  expect(items[0]!.info).toMatchObject({
    label: 'temperature',
    format: 'MATLAB 7.3',
    width: 3,
    height: 2,
    shape: [2, 3, 2],
    frames: 2,
  });
  expect([...(await items[0]!.read(1)).values]).toEqual([7, 8, 9, 10, 11, 12]);
});

it('recognizes the early 7.0 HDF5 schema by its MAT-file header and HDF5 block', async () => {
  const file = inflateSync(Buffer.from(matlab, 'base64'));
  file.write('MATLAB 7.0 MAT-file');
  const arrays = await openArray(byteSource(file), 'mat');
  expect(arrays[0]!.info.label).toBe('temperature');
});

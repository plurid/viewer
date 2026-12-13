import { expect, it, vi } from 'vitest';
import { inflateSync } from 'node:zlib';
import { byteSource } from './support/byte-source';
import { numericFile } from '../tools/playground/samples/hdf';
import { openArray } from '../src/domain/previews/arrays/open';

const plain = () =>
  inflateSync(
    Buffer.from(
      'eNrzdQzxcXRSMNUzUPB1DNFNy8xJ1VEIyEksScsvyrVSCMtMLU8t0lFwLkpNLElNUUiqVAhOzgyoVKAEMMAAo6cvH5DKAGI2IOaA0iDACuUzATEzSClULjexpCizgoGBE8g2gBv0wR5CCzhABaC0CJTmgNISDiD7LJDs40KzjxEJg8QScwoyEsFuYGJIAdJ8UMNh+lmw6OcD0ywMJakVJQJQfkq+Ql5+iUJqRWpyaUkqRCwAhzt4kPzNBAsqoHnliWWpIDEJsAgbUI4DKMoFlGMHquUE6uVmAAAsHS0z',
      'base64',
    ),
  );
it('opens both compressed and uncompressed level 5 matrices, including a scalar and two planes in column order', async () => {
  for (const data of [plain(), numericFile('mat')]) {
    const arrays = await openArray(byteSource(data), 'mat');
    expect(arrays.map((entry) => entry.info.label)).toEqual(['matrix', 'alpha', 'wave']);
    expect(arrays[0]!.info).toMatchObject({ width: 3, height: 2, type: 'float64' });
    expect([...(await arrays[0]!.read(0)).values]).toEqual([1, 2, 3, 4, 5, 6]);
    expect([...(await arrays[1]!.read(0)).values]).toEqual([100]);
    expect([...(await arrays[2]!.read(1)).values]).toEqual([1, 3, 5, 7, 9, 11]);
  }
});

it('refuses truncated elements, bogus lengths, corrupted ZIP checksums and files over budget', async () => {
  const damaged = numericFile('mat');
  damaged[damaged.length - 1] = damaged[damaged.length - 1]! ^ 5;
  const length = plain();
  length.writeUInt32LE(0xffffffff, 132);
  for (const data of [plain().subarray(0, 200), length, damaged])
    await expect(openArray(byteSource(data), 'mat')).rejects.toThrow();
  const read = vi.fn();
  await expect(openArray({ size: 512 * 1024 * 1024, read }, 'mat')).rejects.toThrow(/limit/);
  expect(read).not.toHaveBeenCalled();
});

function levelFour(little: boolean, type = 0) {
  const data = Buffer.alloc(22 + 12);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const header = [(little ? 0 : 1000) + 30 + type, 2, 3, 0, 2];
  header.forEach((value, i) => view.setInt32(i * 4, value, little));
  data.write('x', 20);
  [4, 2, 5, 1, 6, -1].forEach((value, i) => view.setInt16(22 + i * 2, value, little));
  return data;
}

it('reads IEEE Level 4 matrices in both byte orders and skips text records', async () => {
  for (const little of [true, false]) {
    const file = Buffer.concat([levelFour(little, 1), levelFour(little)]);
    const arrays = await openArray(byteSource(file), 'mat');
    expect(arrays).toHaveLength(1);
    expect(arrays[0]!.info).toMatchObject({ label: 'x', width: 3, height: 2, type: 'int16' });
    expect([...(await arrays[0]!.read(0)).values]).toEqual([4, 5, 6, 2, 1, -1]);
    await expect(openArray(byteSource(file.subarray(0, -1)), 'mat')).rejects.toThrow();
  }
});

import { expect, it } from 'vitest';
import { columnarData } from '../tools/playground/samples/columnar';
import { readColumnar } from '../src/domain/previews/records/columnar';
import { byteSource } from './support/byte-source';

it.each(['parquet', 'pq', 'arrow', 'arrows', 'feather'])(
  'inspects real %s columns and preserves identifiers, blanks and typed values',
  async (ext) => {
    const data = await readColumnar(byteSource(columnarData(ext)), ext);
    expect(data.table.headers).toEqual(['station', 'sample', 'depth']);
    expect(data.table.rows.map((row) => row.cells.map((c) => c.value))).toEqual([
      ['Ridge', '9007199254740993', '2.5'],
      ['Valley', '5', 'null'],
      ['null', '4', '-1'],
      ['Delta', '0', '2'],
    ]);
    expect(data.schema.rows.map((row) => row.cells[0]!.value)).toEqual(data.table.headers);
    expect(data.schema.rows.map((row) => row.cells.at(-1)!.value)).toEqual(['1', '0', '1']);
    expect(data.table.notice).toBeFalsy();
  },
);
it('refuses oversized Arrow data before reading and bounds oversized metadata on Parquet', async () => {
  const sizes: number[] = [];
  const source = {
    size: 2 ** 34,
    async read(start: number, size: number) {
      sizes.push(size);
      const bytes = new Uint8Array(size);
      bytes.set([80, 65, 82, 49], size - 4);
      if (size >= 8) bytes.fill(255, size - 8, size - 4);
      return bytes;
    },
  };
  await expect(readColumnar(source, 'arrow')).rejects.toThrow(/limit/);
  expect(sizes).toEqual([]);
  await expect(readColumnar(source, 'parquet')).rejects.toThrow(/limit/);
  expect(Math.max(...sizes)).toBeLessThanOrEqual(8);
});
it.each(['parquet', 'arrow', 'feather'])('blocks partial %s files', async (ext) => {
  const b = columnarData(ext);
  await expect(readColumnar(byteSource(b.subarray(0, b.length - 13)), ext)).rejects.toThrow();
});

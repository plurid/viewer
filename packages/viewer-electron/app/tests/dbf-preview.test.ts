import { expect, it } from 'vitest';
import { dbfSample } from '../tools/playground/samples/records';
import { readDBF } from '../src/domain/previews/records/dbf';
import { sourceBytes } from '../src/renderer/previews/binary/source';

it('reads fixed-width dBASE rows, omits deleted rows and keeps exact amounts', async () => {
  const data = dbfSample();
  const ranges: number[][] = [];
  const table = await readDBF({
    size: data.length,
    read: async (start, count) => {
      ranges.push([start, count]);
      return data.subarray(start, start + count);
    },
  });
  expect(table.headers).toEqual(['PART', 'PRICE', 'RECEIVED']);
  expect(table.rows.map((row) => row.row)).toEqual([1, 3]);
  expect(table.rows[0]!.cells.map((c) => c.value)).toEqual(['Panneau', '120.40', '2026-03-10']);
  expect(table.notice).toMatch(/1 deleted/);
  expect(ranges[0]).toEqual([0, 32]);
  expect(JSON.stringify(table)).not.toContain('Deleted part');
});
it('refuses truncated, oversized and overlapping field layouts', async () => {
  for (const patch of [
    (b: Buffer) => b.writeUInt16LE(33, 8),
    (b: Buffer) => b.writeUInt32LE(0xffffffff, 4),
    (b: Buffer) => b.writeUInt16LE(2, 10),
    (b: Buffer) => b.writeUInt8(0, 48),
  ]) {
    const data = dbfSample();
    patch(data);
    await expect(
      readDBF({
        size: data.length,
        read: async (start, count) => data.subarray(start, start + count),
      }),
    ).rejects.toThrow();
  }
});
it('checks exact resource ranges, including when a changed file returns the wrong bytes', async () => {
  const calls: string[] = [];
  const source = sourceBytes(
    'viewer-resource://test/asset/x',
    120,
    new AbortController().signal,
    async (_url, options) => {
      calls.push(new Headers(options?.headers).get('Range')!);
      return new Response(new Uint8Array([5, 6]), {
        status: 206,
        headers: { 'content-length': '2', 'content-range': 'bytes 5-6/120' },
      });
    },
  );
  expect(await source.read(5, 2)).toEqual(new Uint8Array([5, 6]));
  await expect(source.read(6, 2)).rejects.toThrow();
  await expect(source.read(119, 2)).rejects.toThrow();
  expect(calls).toEqual(['bytes=5-6', 'bytes=6-7']);
});

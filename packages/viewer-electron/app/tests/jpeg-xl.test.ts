import { readFile } from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import decode, { init } from '@jsquash/jxl/decode.js';
import { identifyBytes } from '../src/domain/files/signatures';
import { jpegXL, jxlDimensions } from '../src/domain/previews/images/jpeg-xl';
import { byteSource } from './support/byte-source';
import { assetBytes } from '../tools/playground/files';

function box(type: string, data: Uint8Array, extended = false) {
  const size = extended ? 16 : 8;
  const header = Buffer.alloc(size);
  header.writeUInt32BE(extended ? 1 : data.length + size);
  header.write(type, 4);
  if (extended) header.writeUInt32BE(data.length + size, 12);
  return Buffer.concat([header, data]);
}
const marker = box('JXL ', Uint8Array.of(13, 10, 135, 10));

it('checks raw, extended and fragmented codestreams before allocating pixels', () => {
  const raw = Uint8Array.of(255, 10, 0x41, 0);
  const extended = Buffer.concat([marker, box('jxlc', raw, true)]);
  const split = Buffer.concat([
    marker,
    box('jxlp', Uint8Array.of(0, 0, 0, 0, 255, 10)),
    box('jxlp', Uint8Array.of(128, 0, 0, 1, 65, 0)),
  ]);
  for (const data of [raw, extended, split]) {
    expect(jxlDimensions(data)).toEqual({ width: 8, height: 8 });
    expect(identifyBytes(data)?.extension).toBe('jxl');
  }
  expect(() => jxlDimensions(split.subarray(0, split.length - 1))).toThrow();
  expect(() => jxlDimensions(Buffer.concat([extended, box('jxlc', raw)]))).toThrow();
  expect(() => jxlDimensions(Uint8Array.of(255, 10, 254, 255, 255, 255, 255, 1))).toThrow(/limit/);
  expect(() => jxlDimensions(Uint8Array.of(255, 10, 0x04))).toThrow();
});

it('decodes the study in the bundled WebAssembly reader and verifies its pixels', async () => {
  const wasmBinary = await readFile(
    new URL(import.meta.resolve('@jsquash/jxl/codec/dec/jxl_dec.wasm')),
  );
  const options = { noInitialRun: true, wasmBinary };
  await init(options);
  const result = await jpegXL(byteSource(await assetBytes('study.jxl')), decode);
  expect([result.width, result.height]).toEqual([640, 480]);
  expect(result.data).toHaveLength(640 * 480 * 4);
  expect(new Set(result.data).size).toBeGreaterThan(32);
});

it('refuses oversized inputs before reading and checks decoded dimensions before display', async () => {
  const read = vi.fn();
  const invalid = vi.fn(
    async () => ({ width: 999, height: 1, data: new Uint8ClampedArray(4) }) as ImageData,
  );
  await expect(jpegXL({ size: 2 ** 32, read }, invalid)).rejects.toThrow(/limit/);
  expect(read).not.toHaveBeenCalled();
  expect(invalid).not.toHaveBeenCalled();
  await expect(jpegXL(byteSource(await assetBytes('study.jxl')), invalid)).rejects.toThrow(
    /JPEG XL/,
  );
});

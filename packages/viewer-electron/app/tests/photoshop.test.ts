import { expect, it, vi } from 'vitest';
import { unzlibSync, zlibSync } from 'fflate';
import {
  photoshopLayers,
  layerPixels,
  channelPixels,
} from '../src/domain/previews/images/photoshop';
import { layeredPoster } from '../tools/playground/samples/photoshop';
import { byteSource } from './support/byte-source';
import { assetBytes } from '../tools/playground/files';

it('lists layers from front to back without decoding hidden pixels or losing the composite', async () => {
  const input = byteSource(layeredPoster());
  const read = vi.fn(input.read);
  const stack = await photoshopLayers({ size: input.size, read });
  expect(stack.layers.map((item) => item.name)).toEqual(['Guides', 'Sun · 日', 'Hills', 'Sky']);
  expect(stack.layers[0]).toMatchObject({ visible: false });
  expect(stack.layers[1]).toMatchObject({ width: 72, height: 72, visible: true, x: 208, y: 32 });
  expect(stack.width).toBe(320);
  expect(stack.height).toBe(220);
  expect((await photoshopLayers(byteSource(await assetBytes('study.psd')))).layers).toEqual([]);
  read.mockClear();
  const data = await layerPixels({ size: input.size, read }, stack, 1);
  expect(read).toHaveBeenCalledTimes(4);
  expect(data).toHaveLength(320 * 220 * 4);
  expect(data.slice(0, 4)).toEqual(Uint8ClampedArray.of(0, 0, 0, 0));
  const index = (68 * 320 + 244) * 4;
  expect(data.slice(index, index + 4)).toEqual(Uint8ClampedArray.of(246, 183, 91, 255));
  expect(data[(32 * 320 + 208) * 4 + 3]).toBe(0);
  await expect(layerPixels(input, stack, -1)).rejects.toThrow();
});

it('bounds channel data and decodes each PackBits row independently', () => {
  const bytes = Uint8Array.of(0, 1, 0, 2, 0, 5, 253, 4, 3, 5, 6, 7, 8);
  expect([...channelPixels(bytes, 4, 2)]).toEqual([4, 4, 4, 4, 5, 6, 7, 8]);
  for (const bad of [
    bytes.subarray(0, 12),
    Uint8Array.of(0, 1, 0, 2, 252, 4),
    Uint8Array.of(0, 1, 0, 1, 128),
  ])
    expect(() => channelPixels(bad, 4, bad.length > 10 ? 2 : 1)).toThrow();
  expect(() => channelPixels(bytes, 65536, 65536)).toThrow(/limit/);
});

it('expands ZIP channels including prediction and rejects short planes', () => {
  const compressed = zlibSync(Uint8Array.of(8, 2, 255, 7, 1, 2));
  expect(channelPixels(Uint8Array.of(0, 2, ...compressed), 3, 2)).toEqual(unzlibSync(compressed));
  expect([...channelPixels(Uint8Array.of(0, 3, ...compressed), 3, 2)]).toEqual([
    8, 10, 9, 7, 8, 10,
  ]);
  expect(() => channelPixels(Uint8Array.of(0, 3, ...compressed), 3, 3)).toThrow();
  expect(() => channelPixels(Uint8Array.of(0, 3, ...compressed), 2, 2)).toThrow();
});

it('refuses truncated layer metadata and excessive image sizes before reading pixels', async () => {
  const data = layeredPoster();
  for (const length of [0, 26, 34, 96, 512])
    await expect(photoshopLayers(byteSource(data.subarray(0, length)))).rejects.toThrow();
  data.writeUInt32BE(500000, 14);
  await expect(photoshopLayers(byteSource(data))).rejects.toThrow(/limit/);
});

import { it, expect, vi } from 'vitest';
import type { NativeImage } from 'electron';
import { surfaceFor, planeBounds } from '../src/desktop/native/window-observation';
vi.mock('electron', () => ({ nativeImage: {} }));

it('captures only the requested visible area at the current zoom', () => {
  const rect = { x: 10, y: 15, width: 124, height: 210 };
  expect(planeBounds(rect, 1.5, [640, 460])).toEqual({ x: 15, y: 23, width: 186, height: 314 });
  expect(() => planeBounds(rect, 3, [640, 460])).toThrow();
  expect(() => planeBounds({ ...rect, x: -10 }, 1, [640, 460])).toThrow();
});
it('crops before encoding, local text recognition and change detection', async () => {
  const png = Buffer.from('selected');
  const cropped = {
    getSize: () => ({ width: 200, height: 100 }),
    isEmpty: () => false,
    toPNG: () => png,
    resize: vi.fn(() => ({ toBitmap: () => Buffer.alloc(64 * 64 * 4, 50) })),
  };
  const source = {
    getSize: () => ({ width: 400, height: 200 }),
    isEmpty: () => false,
    crop: vi.fn(() => cropped),
    toPNG: vi.fn(),
  };
  const recognize = vi.fn(async () => 'Run Complete');
  const region = surfaceFor(source as unknown as NativeImage, recognize);
  const frame = await region.read(
    { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
    true,
    false,
    new AbortController().signal,
  );
  expect(source.crop).toHaveBeenCalledWith({ x: 100, y: 50, width: 200, height: 100 });
  expect(source.toPNG).not.toHaveBeenCalled();
  expect(recognize).toHaveBeenCalledWith(png);
  expect(frame).toMatchObject({ text: 'Run Complete', width: 200, height: 100 });
  expect(frame.signature.length).toBe(4096);
});

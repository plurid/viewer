import { expect, it, vi } from 'vitest';
import { animationType, maybeAnimated } from '../src/domain/previews/images/sequence';
import { byteSource } from './support/byte-source';
import { assetBytes } from '../tools/playground/files';

it('distinguishes animated PNG, WebP and AVIF headers without decoding ordinary pictures', async () => {
  const animated = await assetBytes('study.apng');
  expect(await animationType(byteSource(animated), 'png')).toBe('image/png');
  expect(await animationType(byteSource(animated), 'apng')).toBe('image/png');
  for (const extension of ['png', 'webp', 'avif', 'jpg']) {
    const bytes = await assetBytes('study.' + extension);
    const read = vi.fn(byteSource(bytes).read);
    expect(await animationType({ size: bytes.length, read }, extension)).toBeUndefined();
    for (const [_start, length] of read.mock.calls) expect(length).toBeLessThanOrEqual(4096);
  }
  expect(await animationType(byteSource(Buffer.from('RIFFxxxxWEBPVP8Xxxxx\x02')), 'webp')).toBe(
    'image/webp',
  );
  expect(await animationType(byteSource(Buffer.from('xxxxftypavis0000')), 'avif')).toBe(
    'image/avif',
  );
  expect(await animationType(byteSource(await assetBytes('study.gif')), 'gif')).toBe('image/gif');
  expect(maybeAnimated('heic', 90)).toBe(false);
  expect(maybeAnimated('gif', 80 * 1024 * 1024)).toBe(false);
});

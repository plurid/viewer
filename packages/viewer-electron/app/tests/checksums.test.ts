import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { Checksums } from '@/desktop/files/checksums';
import { temporaryRoot, trashTemporary } from '@tools/temporary';

let root = '';
afterEach(() => trashTemporary(root));

async function sample(bytes: Buffer): Promise<string> {
  root = await temporaryRoot('viewer-checksums-');
  const file = path.join(root, 'Raport ș 日本.bin');
  await writeFile(file, bytes);
  return file;
}
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

it('reads a file’s SHA-256, an empty file’s too', async () => {
  const bytes = Buffer.alloc(700_001, 'viewer');
  const file = await sample(bytes);
  const access = vi.fn(async () => {});
  const checksums = new Checksums(access);
  await expect(checksums.sha256(1, 'a', file)).resolves.toBe(digest(bytes));
  expect(access).toHaveBeenCalledWith([file]);
  await writeFile(file, '');
  await expect(checksums.sha256(1, 'b', file)).resolves.toBe(digest(Buffer.alloc(0)));
});

it('refuses a folder, and a file outside the folders Viewer may read', async () => {
  const file = await sample(Buffer.from('text'));
  await mkdir(path.join(root, 'Folder'));
  const checksums = new Checksums(async () => {});
  await expect(checksums.sha256(1, 'a', path.join(root, 'Folder'))).rejects.toThrow(
    'Only a file has a checksum.',
  );
  const refused = new Checksums(async () => {
    throw new Error('Allow access to this folder.');
  });
  await expect(refused.sha256(1, 'a', file)).rejects.toThrow('Allow access to this folder.');
});

it('stops for its own window only, and when that window closes', async () => {
  const file = await sample(Buffer.alloc(64 * 1024 * 1024));
  const checksums = new Checksums(async () => {});
  const settled = (work: Promise<string>) =>
    work.then(
      () => 'read',
      (error: unknown) => (error as Error).message,
    );
  const first = settled(checksums.sha256(1, 'a', file));
  const second = settled(checksums.sha256(2, 'a', file));
  const third = settled(checksums.sha256(3, 'a', file));
  checksums.cancel(1, 'a');
  checksums.release(3);
  await expect(first).resolves.toBe('The checksum was canceled.');
  await expect(third).resolves.not.toBe('read');
  await expect(second).resolves.toBe('read');
});

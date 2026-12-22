import { lstat, fileStat } from '@/desktop/files/stats';
import type { FileStats as Stats } from '@/desktop/files/stats';

import { versionIdentity } from '@/domain/files/item-identity';
import { sameItem } from '@/desktop/files/item-identity';
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { sameSourceVersion, type SourceVersion } from '@/domain/files/inspection';

/** A specific regular file reviewed before a native Trash action. */
export interface ReviewedFile {
  path: string;
  version: SourceVersion;
  sha256: string;
}

export type ReviewedFileExpectation = Pick<ReviewedFile, 'version' | 'sha256'>;

export interface InspectedFile {
  reviewed: ReviewedFile;
  bytes: Buffer;
  mode: number;
}

const stable = (before: Stats, after: Stats) =>
  sameItem(before, after) &&
  before.size === after.size &&
  before.mode === after.mode &&
  before.mtimeMs === after.mtimeMs &&
  before.ctimeMs === after.ctimeMs;

/** Open without following the leaf, and bind bytes to both descriptor and directory entry. */
async function inspect(file: string, limit: number, keep: boolean): Promise<InspectedFile> {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await fileStat(handle);
    if (!before.isFile() || before.size > limit)
      throw new Error('The reviewed file is too large or is not a regular file. It was kept.');
    const bytes = Buffer.alloc(keep ? before.size : Math.min(before.size, 1024 * 1024));
    const hash = createHash('sha256');
    let offset = 0;
    while (offset < before.size) {
      const start = keep ? offset : 0;
      const length = Math.min(before.size - offset, bytes.length - start);
      const { bytesRead } = await handle.read(bytes, start, length, offset);
      if (!bytesRead) throw new Error('The reviewed file changed while it was inspected.');
      hash.update(bytes.subarray(start, start + bytesRead));
      offset += bytesRead;
    }
    const after = await fileStat(handle);
    const current = await lstat(file);
    if (!stable(before, after) || !stable(before, current))
      throw new Error('The reviewed file changed while it was inspected.');
    return {
      bytes,
      mode: before.mode,
      reviewed: {
        path: file,
        version: {
          identity: versionIdentity(before),
          modified: before.mtimeMs,
          size: before.size,
        },
        sha256: hash.digest('hex'),
      },
    };
  } finally {
    await handle.close();
  }
}

export function inspectReviewedFile(file: string, limit: number): Promise<InspectedFile> {
  return inspect(file, limit, true);
}

export async function reviewFileDigest(file: string, limit: number): Promise<ReviewedFile> {
  return (await inspect(file, limit, false)).reviewed;
}

/** A single owned file directly in the expected private folder. Links and shared files stay put. */
export async function assertPrivateFile(root: string, folder: string, file: string): Promise<void> {
  const parent = path.dirname(file);
  const info = await lstat(parent);
  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    (await realpath(parent)) !== path.join(await realpath(root), folder)
  )
    throw new Error('The private folder changed. The file was kept.');
  const item = await lstat(file);
  if (
    !item.isFile() ||
    item.isSymbolicLink() ||
    item.nlink !== 1 ||
    (process.getuid && item.uid !== process.getuid())
  )
    throw new Error('This is not an ordinary private file. The file was kept.');
}

export const sameReviewedFile = (a: ReviewedFileExpectation, b: ReviewedFileExpectation) =>
  sameSourceVersion(a.version, b.version) && a.sha256 === b.sha256;

/** Called inside the operation's native delete claim, immediately before its Trash adapter. */
export async function verifyReviewedFile(reviewed: ReviewedFile, limit = 1024 ** 3) {
  const current = await reviewFileDigest(reviewed.path, limit);
  if (!sameReviewedFile(current, reviewed))
    throw new Error('The file changed after confirmation. It was preserved.');
}

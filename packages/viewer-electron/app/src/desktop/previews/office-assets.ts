import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createZstdDecompress } from 'node:zlib';
import {
  isPackedOfficeFile,
  officeEngineFiles,
  officeRuntimeFiles,
  officeStoredName,
} from './office-runtime-manifest';
import type { OfficeAssetPin } from './office-runtime-manifest';

/** The runtime as Viewer ships it: its large files compressed, checked by what they hold. */
export async function verifyOfficeRuntime(directory: string): Promise<void> {
  await verifyFolder(directory);
  // the two large files take nearly all the time, so they are read at once
  await Promise.all(
    officeRuntimeFiles.map((pin) =>
      isPackedOfficeFile(pin[0]) ? verifyPacked(directory, pin) : verifyPlain(directory, pin),
    ),
  );
}
/** The engine as its makers publish it, which the build composes the runtime from. */
export async function verifyOfficeEngine(directory: string): Promise<void> {
  await verifyFolder(directory);
  for (const pin of officeEngineFiles) await verifyPlain(directory, pin);
}

async function verifyFolder(directory: string): Promise<void> {
  const root = await lstat(directory);
  if (!root.isDirectory() || root.isSymbolicLink())
    throw new Error('Invalid Office runtime folder.');
}
const invalid = (name: string) => new Error(`Invalid bundled Office asset: ${name}`);
const mismatch = (name: string) => new Error(`Office asset checksum mismatch: ${name}`);

async function verifyPlain(directory: string, [name, size, digest]: OfficeAssetPin): Promise<void> {
  const file = path.join(directory, name);
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink() || info.size !== size) throw invalid(name);
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  if (hash.digest('hex') !== digest) throw mismatch(name);
}

async function verifyPacked(
  directory: string,
  [name, size, digest]: OfficeAssetPin,
): Promise<void> {
  const file = path.join(directory, officeStoredName(name));
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink()) throw invalid(name);
  const hash = createHash('sha256');
  let length = 0;
  await pipeline(
    createReadStream(file),
    createZstdDecompress(),
    async (unpacked: AsyncIterable<Buffer>) => {
      for await (const bytes of unpacked) {
        length += bytes.length;
        // a damaged file cannot make it read on without end
        if (length > size) throw invalid(name);
        hash.update(bytes);
      }
    },
  );
  if (length !== size) throw invalid(name);
  if (hash.digest('hex') !== digest) throw mismatch(name);
}

import { createReadStream, createWriteStream } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { constants, createZstdCompress } from 'node:zlib';
import { z } from 'zod';
import { officeFontConfiguration } from '@/desktop/previews/office-font-manifest';

const metadataSchema = z
  .object({
    files: z
      .array(
        z
          .object({
            filename: z.string(),
            start: z.number().int().nonnegative(),
            end: z.number().int().nonnegative(),
          })
          .strict(),
      )
      .max(10000),
    remote_package_size: z.number().int().nonnegative(),
  })
  .strict();

export interface OfficeFontAsset {
  virtualPath: string;
  bytes: number;
}

/** Append fonts and their owned fallback configuration without shifting engine
 * ranges. Reject duplicate or escaping paths, gaps and overlaps. */
export function officeFontMetadata(raw: unknown, fonts: readonly OfficeFontAsset[]): Buffer {
  const metadata = metadataSchema.parse(raw);
  const names = new Set<string>();
  let position = 0;
  for (const file of metadata.files) {
    if (
      file.start !== position ||
      file.end < file.start ||
      !file.filename.startsWith('/') ||
      file.filename.includes('\0') ||
      path.posix.normalize(file.filename) !== file.filename ||
      names.has(file.filename)
    )
      throw new Error('Invalid Office filesystem metadata.');
    names.add(file.filename);
    position = file.end;
  }
  if (position !== metadata.remote_package_size)
    throw new Error('Office filesystem size does not match its file ranges.');
  for (const font of fonts) {
    if (
      (!/^\/instdir\/share\/fonts\/truetype\/[A-Za-z0-9_-]+\.(?:ttf|ttc|otf)$/.test(
        font.virtualPath,
      ) &&
        font.virtualPath !== officeFontConfiguration.virtualPath) ||
      !Number.isSafeInteger(font.bytes) ||
      font.bytes <= 0 ||
      !Number.isSafeInteger(position + font.bytes) ||
      names.has(font.virtualPath)
    )
      throw new Error('Invalid bundled Office font.');
    metadata.files.push({
      filename: font.virtualPath,
      start: position,
      end: position + font.bytes,
    });
    names.add(font.virtualPath);
    position += font.bytes;
  }
  metadata.remote_package_size = position;
  return Buffer.from(JSON.stringify(metadata));
}

const compression = {
  [constants.ZSTD_c_compressionLevel]: 19,
  // 8 MiB, the largest window a browser accepts in a response
  [constants.ZSTD_c_windowLog]: 23,
  [constants.ZSTD_c_checksumFlag]: 1,
  // no worker threads: with them Node 26 ends the stream early (ERR_STREAM_PUSH_AFTER_EOF)
};
/** Write the sources, one after another, as one new compressed file. */
export async function packOfficeAsset(
  destination: string,
  sources: readonly string[],
): Promise<void> {
  async function* contents() {
    for (const source of sources) yield* createReadStream(source, { highWaterMark: 1 << 20 });
  }
  await pipeline(
    Readable.from(contents(), { objectMode: false }),
    createZstdCompress({ params: compression }),
    createWriteStream(destination, { flags: 'wx' }),
  );
}

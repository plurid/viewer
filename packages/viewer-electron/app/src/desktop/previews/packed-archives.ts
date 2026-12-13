import type { FileHandle } from 'node:fs/promises';
import { basename } from 'node:path';
import { constants, zstdDecompress } from 'node:zlib';
import { promisify } from 'node:util';
import { assetPath } from '../native/assets';
import { runProcessor } from '../transforms/process';
import {
  compressedMember,
  gzipLimits,
  packedArchive,
  streamCompression,
} from '../../domain/files/containers';
import type { ArchiveEntry } from '../../domain/contracts';

const profile = [
  '(version 1)(deny default)(import "dyld-support.sb")',
  '(allow syscall*)(allow mach-bootstrap)(allow mach-register (local-name-prefix ""))',
  '(allow sysctl-read)(allow file-read-metadata)',
  '(allow file-read* file-map-executable (subpath "/System") (literal "/dev/null" "/dev/urandom" "/dev/random")',
  '(subpath "/private/var/db/dyld") (subpath "/usr/lib") (subpath "/usr/share/locale") (literal (param "HELPER")))',
  '(allow process-exec (literal (param "HELPER")))(allow mach-lookup (global-name "com.apple.system.logger"))',
].join('');
const damaged = 'The archive is damaged or incomplete.';
const expandZstd = promisify(zstdDecompress);
const entryLimit = 32_000_000;
const maxIndexBytes = 16 * 1024 * 1024;
const expandedTar = 128 * 1024 * 1024;

async function decode(
  handle: FileHandle,
  mode: 'browse' | 'xz' | 'bz2',
  argument: number,
  outputLimit: number,
) {
  if (process.platform !== 'darwin') throw new Error('This archive needs the macOS reader.');
  const tool = assetPath('viewer-archive-preview');
  const args = [mode, String(argument)];
  // The Store helper inherits its app sandbox. Direct builds pass just one read-only descriptor.
  try {
    return await runProcessor(
      process.mas ? tool : '/usr/bin/sandbox-exec',
      process.mas ? args : ['-D', 'HELPER=' + tool, '-p', profile, tool, ...args],
      [handle.fd],
      new AbortController().signal,
      { cwd: '/', timeout: 15_000, outputLimit, lowPriority: true },
    );
  } catch {
    throw new Error('The archive could not be decoded within the preview limits.');
  }
}
interface PackedEntry extends ArchiveEntry {
  ordinal: number;
}
export function packedDirectory(bytes: Buffer) {
  let offset = 0,
    ordinal = 0;
  const entries: PackedEntry[] = [];
  const names = new Map<string, PackedEntry>();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  while (offset < bytes.length) {
    const tag = bytes[offset++]!;
    if (tag <= 1 && offset === bytes.length) return { entries, truncated: tag === 1 };
    if (tag < 2 || tag > 4 || offset + 10 > bytes.length || ordinal >= 20_000) break;
    const size = Number(bytes.readBigInt64LE(offset));
    const length = bytes.readUInt16LE(offset + 8);
    offset += 10;
    if (length > 4096 || offset + length > bytes.length) break;
    const name = decoder.decode(bytes.subarray(offset, offset + length));
    offset += length;
    const index = ordinal++;
    if (
      !name ||
      name === '.' ||
      /^([/]|[a-z]:)/i.test(name) ||
      /[\\\x00-\x1f\x7f]/.test(name) ||
      name.split('/').includes('..')
    )
      continue;
    const other = names.get(name);
    if (other) {
      other.previewable = false;
      continue;
    }
    const valid = Number.isSafeInteger(size) && size >= 0;
    const item = {
      ordinal: index,
      name,
      size: valid ? size : 0,
      directory: tag === 3,
      previewable: tag === 2 && valid && size <= entryLimit,
    };
    names.set(name, item);
    entries.push(item);
  }
  throw new Error(damaged);
}

export async function readPackedEntry(handle: FileHandle, ordinal: number, size: number) {
  const data = await decode(handle, 'browse', ordinal, size);
  if (data.length !== size) throw new Error(damaged);
  return data;
}

export type PackedContents =
  | { kind: 'directory'; entries: PackedEntry[]; truncated: boolean }
  | { kind: 'member'; name: string; data: Buffer }
  | { kind: 'tar'; data: Buffer };

export async function loadPacked(
  handle: FileHandle,
  file: string,
  size: number,
  read: () => Promise<Buffer>,
): Promise<PackedContents | undefined> {
  const name = basename(file);
  if (packedArchive(name)) {
    const index = await decode(handle, 'browse', -1, maxIndexBytes);
    return { kind: 'directory', ...packedDirectory(index) };
  }
  const format = streamCompression(name);
  if (!format || format === 'gz') return;
  const member = compressedMember(name);
  const maxOutputLength = member ? gzipLimits.expanded : expandedTar;
  if (size > (member ? gzipLimits.compressed : 64_000_000))
    throw new Error('This compressed file exceeds the preview limit.');
  let data: Buffer;
  if (format === 'zst') {
    const input = await read();
    try {
      data = await expandZstd(input, {
        maxOutputLength,
        params: { [constants.ZSTD_d_windowLogMax]: 27 },
      });
    } catch {
      throw new Error('The archive could not be decoded within the preview limits.');
    }
    if (data.length > maxOutputLength) throw new Error(damaged);
  } else data = await decode(handle, format, maxOutputLength, maxOutputLength);
  if (member) return { kind: 'member', name: member, data };
  if (data.length < 512) throw new Error(damaged);
  return { kind: 'tar', data };
}

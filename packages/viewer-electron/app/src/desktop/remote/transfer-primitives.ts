import type { PauseSwitch } from '@/domain/operations/pause';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { itemIdentity, readItemIdentity } from '@/domain/files/item-identity';
import { remoteLimits } from '@/domain/remote/limits';
import { connectionID, remotePath } from '@/domain/remote/location';
import { RemoteRequestError } from './primitives';
import type { SFTPClient } from './sftp/client';
import { SFTPError } from './sftp/errors';
import { pread, pwrite } from './sftp/streams';
import type {
  LocalFileVersion,
  RemotePrimitive,
  RemotePrimitiveReply,
  RemoteProgress,
} from './session';

// Copies between this Mac and a server, and between two servers, in SFTP's own steps and this Mac's
// file calls. As with every other request, nothing here removes, replaces or truncates anything:
// each file is made by exclusive creation, on the server and on this Mac alike.

/** A request that moves a file's bytes between this Mac and a server, or between two servers. */
export type RemoteTransferPrimitive = Extract<
  RemotePrimitive,
  { type: 'upload' | 'download' | 'relay' }
>;

export const isTransferPrimitive = (request: RemotePrimitive): request is RemoteTransferPrimitive =>
  request.type === 'upload' || request.type === 'download' || request.type === 'relay';

/** What runs a transfer: on the request's own channel, and for a relay on its source's too. */
export type TransferRun = (
  target: SFTPClient,
  signal: AbortSignal,
  progress: RemoteProgress,
  source?: SFTPClient,
  pause?: PauseSwitch,
) => Promise<RemotePrimitiveReply>;

/** The bytes read from a file of this Mac at a time, as a local copy streams them. */
const localBlockBytes = 256 * 1024;

const regularFile = (permissions: number | undefined) =>
  permissions !== undefined && (permissions & 0xf000) === 0x8000;

const changed = (message: string) => new RemoteRequestError('VIEWER_REMOTE_CHANGED', message);

/** A path of this Mac as the main process names one: absolute and normalized, without NUL. */
function localPath(file: string): string {
  if (
    !path.isAbsolute(file) ||
    path.normalize(file) !== file ||
    file.includes('\0') ||
    Buffer.byteLength(file) > remoteLimits.macPathBytes
  ) {
    throw new RemoteRequestError(
      'VIEWER_REMOTE_INVALID_REQUEST',
      'Use a normalized absolute path on this Mac.',
    );
  }
  return file;
}

/** Why this Mac could not read or write a file, as a person reads it after the item's name. */
const localReasons: Record<string, string> = {
  ENOSPC: 'This Mac’s disk is full.',
  EDQUOT: 'This Mac’s disk is full.',
  EROFS: 'The disk on this Mac is read-only.',
  EACCES: 'This Mac does not let Viewer use that place.',
  EPERM: 'This Mac does not let Viewer use that place.',
  EEXIST: 'Another item took its place on this Mac.',
  ENOENT: 'Its place on this Mac is no longer there.',
  EIO: 'This Mac’s disk could not be read or written.',
};

/**
 * A call on this Mac's files. Its failure keeps its system code and gets a sentence a person can
 * read, since the worker passes only its own and the server's failures on to the main process.
 */
async function onMac<Result>(work: () => Promise<Result>): Promise<Result> {
  try {
    return await work();
  } catch (error) {
    if (
      error instanceof RemoteRequestError ||
      error instanceof SFTPError ||
      (error instanceof Error && error.name === 'AbortError')
    ) {
      throw error;
    }
    const code = (error as NodeJS.ErrnoException | undefined)?.code ?? 'VIEWER_REMOTE_LOCAL';
    throw new RemoteRequestError(
      code,
      localReasons[code] ?? 'This Mac could not read or write the file.',
    );
  }
}

/** SFTP v3 carries whole seconds in 32 bits: a time outside them is left for the server to set. */
function serverTimes(
  atimeMs: number,
  mtimeMs: number,
): { atime: number; mtime: number } | undefined {
  const atime = Math.floor(atimeMs / 1000);
  const mtime = Math.floor(mtimeMs / 1000);
  const fits = (value: number) => Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
  return fits(atime) && fits(mtime) ? { atime, mtime } : undefined;
}

/**
 * The bytes of an open file of this Mac, `size` of them, one block at a time. pwrite copies a block
 * before it asks for the next one, so one buffer serves every read.
 */
async function* readLocal(
  input: FileHandle,
  size: number,
  signal: AbortSignal,
  pause?: PauseSwitch,
): AsyncGenerator<Buffer> {
  const buffer = Buffer.allocUnsafe(Math.min(localBlockBytes, Math.max(size, 1)));
  let offset = 0;
  while (offset < size) {
    signal.throwIfAborted();
    await pause?.wait(signal);
    const length = Math.min(buffer.length, size - offset);
    const { bytesRead } = await onMac(() => input.read(buffer, 0, length, offset));
    if (!bytesRead) throw changed('The file on this Mac became shorter while it was sent.');
    offset += bytesRead;
    yield buffer.subarray(0, bytesRead);
  }
}

/** Every byte of `bytes` into the new file `output` at `position`. */
async function writeLocal(output: FileHandle, bytes: Buffer, position: number): Promise<void> {
  let written = 0;
  while (written < bytes.length) {
    const result = await onMac(() =>
      output.write(bytes, written, bytes.length - written, position + written),
    );
    if (!result.bytesWritten) {
      throw new RemoteRequestError('EIO', 'This Mac’s disk stopped taking the file.');
    }
    written += result.bytesWritten;
  }
}

/** The open file is still the one the main process saw: its identity exactly, then its version. */
async function sameLocal(input: FileHandle, expect: LocalFileVersion): Promise<boolean> {
  const identity = itemIdentity(await onMac(() => input.stat({ bigint: true })));
  const info = await onMac(() => input.stat());
  return (
    info.isFile() &&
    identity === expect.identity &&
    info.size === expect.size &&
    info.mtimeMs === expect.modified &&
    info.ctimeMs === expect.changed
  );
}

/**
 * The bytes of a new file on a server are all there and given the original's permissions and
 * times: its size is checked on the handle, it is flushed where the server offers that, and the
 * close is asked with the job's signal, since a server may say only then that it lost them.
 */
async function finish(
  client: SFTPClient,
  handle: Buffer,
  size: bigint,
  permissions: number,
  times: { atime: number; mtime: number } | undefined,
  signal: AbortSignal,
): Promise<void> {
  if ((await client.fstat(handle, { signal })).size !== size) {
    throw new RemoteRequestError(
      'VIEWER_REMOTE_FAILURE',
      'The server kept fewer bytes than were sent.',
    );
  }
  if (client.supports('fsync')) {
    // a large file can take the server longer to flush than to answer about a folder
    await client.fsync(handle, { signal, timeoutMs: remoteLimits.transferStallTimeoutMs });
  }
  const read = permissions & 0o777;
  await client.fsetstat(handle, times ? { permissions: read, times } : { permissions: read }, {
    signal,
  });
}

async function upload(
  client: SFTPClient,
  target: Buffer,
  request: Extract<RemotePrimitive, { type: 'upload' }>,
  signal: AbortSignal,
  progress: RemoteProgress,
  pause?: PauseSwitch,
): Promise<RemotePrimitiveReply> {
  // the item itself: a link put in its place is refused, never followed
  const input = await onMac(() =>
    open(request.from, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK),
  );
  try {
    if (!(await sameLocal(input, request.expect))) {
      throw changed('The file on this Mac changed before it was sent.');
    }
    const before = await onMac(() => input.stat());
    const size = BigInt(before.size);
    // exclusive creation, for the account alone until every byte is there
    const handle = await client.open(target, 'create', { permissions: 0o600 }, { signal });
    let closed = false;
    try {
      const sent = await pwrite(client, handle, readLocal(input, before.size, signal, pause), {
        signal,
        onProgress: (bytes) => progress(Number(bytes)),
      });
      const after = await onMac(() => input.stat());
      if (
        sent !== size ||
        after.size !== before.size ||
        after.mtimeMs !== before.mtimeMs ||
        after.ctimeMs !== before.ctimeMs
      ) {
        throw changed('The file on this Mac changed while it was sent.');
      }
      const times = serverTimes(before.atimeMs, before.mtimeMs);
      await finish(client, handle, size, before.mode, times, signal);
      closed = true;
      await client.close(handle, { signal });
      return { type: 'upload', bytes: size };
    } finally {
      if (!closed) await client.close(handle).catch(() => {});
    }
  } finally {
    await input.close().catch(() => {});
  }
}

async function download(
  client: SFTPClient,
  file: Buffer,
  request: Extract<RemotePrimitive, { type: 'download' }>,
  signal: AbortSignal,
  progress: RemoteProgress,
  pause?: PauseSwitch,
): Promise<RemotePrimitiveReply> {
  // the item itself, not what a link points to. A FIFO would block the whole channel on OPEN.
  if (!regularFile((await client.lstat(file, { signal })).permissions)) {
    throw new RemoteRequestError(
      'VIEWER_REMOTE_NOT_FILE',
      'Only regular server files can be copied.',
    );
  }
  const source = await client.open(file, 'read', undefined, { signal });
  try {
    const before = await client.fstat(source, { signal });
    if (!regularFile(before.permissions) || before.size === undefined) {
      throw changed('The server file changed before it was copied.');
    }
    // exclusive creation in the private folder the main process made for it
    const output = await onMac(() =>
      open(
        request.to,
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
        0o600,
      ),
    );
    try {
      let written = 0;
      for await (const chunk of pread(client, source, { signal, length: before.size, pause })) {
        await writeLocal(output, chunk, written);
        written += chunk.length;
        progress(written);
      }
      const after = await client.fstat(source, { signal });
      if (
        BigInt(written) !== before.size ||
        after.size !== before.size ||
        after.mtime !== before.mtime
      ) {
        throw changed('The server file changed while it was copied.');
      }
      // FileHandle.sync is F_FULLFSYNC on macOS
      if (request.sync) await onMac(() => output.sync());
    } finally {
      await output.close().catch(() => {});
    }
    return { type: 'download', bytes: before.size, attributes: before };
  } finally {
    await client.close(source).catch(() => {});
  }
}

async function relay(
  source: SFTPClient,
  target: SFTPClient,
  from: Buffer,
  to: Buffer,
  signal: AbortSignal,
  progress: RemoteProgress,
  pause?: PauseSwitch,
): Promise<RemotePrimitiveReply> {
  if (!regularFile((await source.lstat(from, { signal })).permissions)) {
    throw new RemoteRequestError(
      'VIEWER_REMOTE_NOT_FILE',
      'Only regular server files can be copied.',
    );
  }
  const input = await source.open(from, 'read', undefined, { signal });
  try {
    const before = await source.fstat(input, { signal });
    if (!regularFile(before.permissions) || before.size === undefined) {
      throw changed('The server file changed before it was copied.');
    }
    const output = await target.open(to, 'create', { permissions: 0o600 }, { signal });
    let closed = false;
    try {
      // one channel's reads are the other's writes: each waits for the other's room
      const bytes = pread(source, input, { signal, length: before.size, pause });
      const sent = await pwrite(target, output, bytes, {
        signal,
        onProgress: (done) => progress(Number(done)),
      });
      const after = await source.fstat(input, { signal });
      if (sent !== before.size || after.size !== before.size || after.mtime !== before.mtime) {
        throw changed('The server file changed while it was copied.');
      }
      const times =
        before.atime === undefined || before.mtime === undefined
          ? undefined
          : { atime: before.atime, mtime: before.mtime };
      await finish(target, output, before.size, before.permissions!, times, signal);
      closed = true;
      await target.close(output, { signal });
      return { type: 'relay', bytes: before.size };
    } finally {
      if (!closed) await target.close(output).catch(() => {});
    }
  } finally {
    await source.close(input).catch(() => {});
  }
}

/**
 * Checks a transfer and returns what runs it. A request with an unsafe path on this Mac or on a
 * server is refused here, before any channel is opened for it.
 */
export function transferPrimitive(request: RemoteTransferPrimitive): TransferRun {
  const file = Buffer.from(remotePath.parse(request.path));
  switch (request.type) {
    case 'upload': {
      localPath(request.from);
      const { expect } = request;
      if (
        typeof expect.identity !== 'string' ||
        readItemIdentity(expect.identity) !== expect.identity ||
        ![expect.size, expect.modified, expect.changed].every(Number.isFinite)
      ) {
        throw new RemoteRequestError(
          'VIEWER_REMOTE_INVALID_REQUEST',
          'A file of this Mac is sent only as it was seen.',
        );
      }
      return (client, signal, progress, _source, pause) =>
        upload(client, file, request, signal, progress, pause);
    }
    case 'download':
      localPath(request.to);
      return (client, signal, progress, _source, pause) =>
        download(client, file, request, signal, progress, pause);
    case 'relay': {
      connectionID.parse(request.connection);
      const to = Buffer.from(remotePath.parse(request.to));
      return (client, signal, progress, source, pause) => {
        if (!source) {
          throw new RemoteRequestError(
            'VIEWER_REMOTE_DISCONNECTED',
            'Connect to both servers first.',
          );
        }
        return relay(source, client, file, to, signal, progress, pause);
      };
    }
  }
}

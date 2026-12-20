import { remoteLimits } from '../../domain/remote/limits';
import { remotePath, remoteUTF8Bytes } from '../../domain/remote/location';
import type { SFTPClient } from './sftp/client';
import { decodeListingName } from './sftp/codec';
import type { SFTPListingName } from './sftp/codec';
import { SFTPError } from './sftp/errors';
import { pread, pwrite } from './sftp/streams';
import type { RemotePrimitive, RemotePrimitiveReply, RemoteProgress } from './session';

// What one request does on a server, in SFTP's own steps. The worker runs these on a channel;
// nothing here removes, replaces or truncates anything.

/** A request the worker refuses before touching the server. */
export class RemoteRequestError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const regularFile = (permissions: number | undefined) =>
  permissions !== undefined && (permissions & 0xf000) === 0x8000;

function checkBounds(request: RemotePrimitive): void {
  if (
    request.type === 'read' &&
    (!Number.isSafeInteger(request.length) ||
      request.length < 0 ||
      request.length > remoteLimits.readBytesPerStream ||
      request.offset < 0n)
  ) {
    throw new RemoteRequestError('VIEWER_REMOTE_LIMIT', 'The server read exceeds its byte limit.');
  }
  if (request.type === 'write' && request.bytes.byteLength > remoteLimits.readBytesPerStream) {
    throw new RemoteRequestError('VIEWER_REMOTE_LIMIT', 'The server write exceeds its byte limit.');
  }
  if (
    request.type === 'symlink' &&
    (!request.target ||
      request.target.includes('\0') ||
      remoteUTF8Bytes(request.target) > remoteLimits.serverPathBytes)
  ) {
    throw new RemoteRequestError(
      'VIEWER_REMOTE_INVALID_REQUEST',
      'A link needs a place to point to that the server can name.',
    );
  }
}

async function list(client: SFTPClient, file: Buffer, signal: AbortSignal) {
  const handle = await client.opendir(file, { signal });
  const entries: SFTPListingName[] = [];
  let truncated = false;
  try {
    for (let names = await client.readdir(handle, { signal }); names;) {
      for (const name of names) {
        const entry = decodeListingName(name);
        if (entry.kind === 'skip') {
          continue;
        }
        if (entries.length >= remoteLimits.listingEntries) {
          truncated = true;
          break;
        }
        entries.push(entry);
      }
      names = truncated ? undefined : await client.readdir(handle, { signal });
    }
  } finally {
    await client.close(handle).catch(() => {});
  }
  return { type: 'list' as const, entries, truncated };
}

async function read(
  client: SFTPClient,
  file: Buffer,
  request: Extract<RemotePrimitive, { type: 'read' }>,
  signal: AbortSignal,
) {
  // A FIFO would block the whole channel on OPEN, so only a regular file is opened.
  if (!regularFile((await client.stat(file, { signal })).permissions)) {
    throw new RemoteRequestError(
      'VIEWER_REMOTE_NOT_FILE',
      'Only regular server files can be read.',
    );
  }
  const handle = await client.open(file, 'read', undefined, { signal });
  try {
    if (!regularFile((await client.fstat(handle, { signal })).permissions)) {
      throw new RemoteRequestError(
        'VIEWER_REMOTE_CHANGED',
        'The server file changed before reading.',
      );
    }
    const chunks: Buffer[] = [];
    const range = { signal, offset: request.offset, length: BigInt(request.length) };
    for await (const chunk of pread(client, handle, range)) {
      chunks.push(chunk);
    }
    return { type: 'read' as const, bytes: Buffer.concat(chunks) };
  } finally {
    await client.close(handle).catch(() => {});
  }
}

async function write(
  client: SFTPClient,
  file: Buffer,
  request: Extract<RemotePrimitive, { type: 'write' }>,
  signal: AbortSignal,
) {
  // Exclusive creation: an existing item is never replaced or truncated.
  const attributes =
    request.permissions === undefined ? undefined : { permissions: request.permissions };
  const handle = await client.open(file, 'create', attributes, { signal });
  try {
    const bytes = await pwrite(client, handle, [Buffer.from(request.bytes)], { signal });
    if (request.sync && client.supports('fsync')) {
      await client.fsync(handle, { signal });
    }
    return { type: 'write' as const, bytes };
  } finally {
    await client.close(handle).catch(() => {});
  }
}

/**
 * The bytes of `source`, all `size` of them, into the new file `target`. The server copies them
 * itself where it offers that. When it refuses before it has written a byte, or does not offer it,
 * they are read and written back over the channel.
 */
async function copyBytes(
  client: SFTPClient,
  source: Buffer,
  target: Buffer,
  size: bigint,
  signal: AbortSignal,
  progress: RemoteProgress,
): Promise<boolean> {
  if (size === 0n) return false;
  const onProgress = (bytes: bigint) => progress(Number(bytes));
  if (client.supports('copyData')) {
    try {
      await client.copyData(source, 0n, size, target, 0n, { signal, onProgress });
      return true;
    } catch (error) {
      const refused = error instanceof SFTPError && error.code === 'ENOTSUP';
      if (!refused || (await client.fstat(target, { signal })).size !== 0n) throw error;
    }
  }
  const bytes = pread(client, source, { signal, length: size });
  const written = await pwrite(client, target, bytes, { signal, onProgress });
  if (written !== size) {
    throw new RemoteRequestError(
      'VIEWER_REMOTE_CHANGED',
      'The server file became shorter while it was copied.',
    );
  }
  return false;
}

async function copy(
  client: SFTPClient,
  file: Buffer,
  destination: Buffer,
  signal: AbortSignal,
  progress: RemoteProgress,
) {
  // The item itself, not what a link points to. A FIFO would block the whole channel on OPEN.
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
      throw new RemoteRequestError(
        'VIEWER_REMOTE_CHANGED',
        'The server file changed before it was copied.',
      );
    }
    // Exclusive creation, for the account alone until every byte is there.
    const target = await client.open(destination, 'create', { permissions: 0o600 }, { signal });
    let closed = false;
    try {
      const server = await copyBytes(client, source, target, before.size, signal, progress);
      const after = await client.fstat(source, { signal });
      if (after.size !== before.size || after.mtime !== before.mtime) {
        throw new RemoteRequestError(
          'VIEWER_REMOTE_CHANGED',
          'The server file changed while it was copied.',
        );
      }
      if ((await client.fstat(target, { signal })).size !== before.size) {
        throw new RemoteRequestError(
          'VIEWER_REMOTE_FAILURE',
          'The server kept fewer bytes than were copied.',
        );
      }
      if (client.supports('fsync')) {
        // a large file can take the server longer to flush than to answer about a folder
        const timeoutMs = remoteLimits.transferStallTimeoutMs;
        await client.fsync(target, { signal, timeoutMs });
      }
      const times =
        before.atime === undefined || before.mtime === undefined
          ? undefined
          : { atime: before.atime, mtime: before.mtime };
      const permissions = before.permissions! & 0o777;
      await client.fsetstat(target, times ? { permissions, times } : { permissions }, { signal });
      closed = true;
      // a server may say only now that it could not keep the bytes
      await client.close(target, { signal });
      return { type: 'copy' as const, bytes: before.size, server };
    } finally {
      if (!closed) await client.close(target).catch(() => {});
    }
  } finally {
    await client.close(source).catch(() => {});
  }
}

/**
 * Checks a request and returns what runs it on a channel. A request with an unsafe path or over a
 * byte limit is refused here, before any channel is opened for it. `progress` hears the bytes a
 * copy has moved so far.
 */
export function remotePrimitive(
  request: RemotePrimitive,
): (
  client: SFTPClient,
  signal: AbortSignal,
  progress?: RemoteProgress,
) => Promise<RemotePrimitiveReply> {
  checkBounds(request);
  const file = Buffer.from(request.type === 'home' ? '.' : remotePath.parse(request.path));
  const destination =
    request.type === 'rename' || request.type === 'copy'
      ? Buffer.from(remotePath.parse(request.to))
      : undefined;
  return async (client, signal, progress = () => {}) => {
    switch (request.type) {
      case 'home':
      case 'realpath': {
        const resolved = await client.realpath(file, { signal });
        const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(resolved);
        return { type: 'path', path: remotePath.parse(text) };
      }
      case 'stat': {
        const attributes = request.follow
          ? await client.stat(file, { signal })
          : await client.lstat(file, { signal });
        return { type: 'stat', attributes };
      }
      case 'list':
        return list(client, file, signal);
      case 'read':
        return read(client, file, request, signal);
      case 'write':
        return write(client, file, request, signal);
      case 'statvfs':
        return { type: 'statvfs', filesystem: await client.statvfs(file, { signal }) };
      case 'mkdir':
        await client.mkdir(file, { permissions: request.permissions & 0o777 }, { signal });
        return { type: 'done' };
      case 'rename':
        // the client looks first and renames only onto a free name
        await client.rename(file, destination!, { signal });
        return { type: 'done' };
      case 'readlink': {
        const target = await client.readlink(file, { signal });
        try {
          return {
            type: 'link',
            target: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(target),
          };
        } catch {
          return { type: 'link' };
        }
      }
      case 'copy':
        return copy(client, file, destination!, signal, progress);
      case 'symlink':
        // SYMLINK makes a new name or fails: an item already there is left alone
        await client.symlink(Buffer.from(request.target), file, { signal });
        return { type: 'done' };
    }
  };
}

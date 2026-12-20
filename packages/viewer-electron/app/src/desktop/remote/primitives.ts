import { remoteLimits } from '../../domain/remote/limits';
import { remotePath } from '../../domain/remote/location';
import type { SFTPClient } from './sftp/client';
import { decodeListingName } from './sftp/codec';
import type { SFTPListingName } from './sftp/codec';
import { pread, pwrite } from './sftp/streams';
import type { RemotePrimitive, RemotePrimitiveReply } from './session';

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
 * Checks a request and returns what runs it on a channel. A request with an unsafe path or over a
 * byte limit is refused here, before any channel is opened for it.
 */
export function remotePrimitive(
  request: RemotePrimitive,
): (client: SFTPClient, signal: AbortSignal) => Promise<RemotePrimitiveReply> {
  checkBounds(request);
  const file = Buffer.from(request.type === 'home' ? '.' : remotePath.parse(request.path));
  const destination =
    request.type === 'rename' ? Buffer.from(remotePath.parse(request.to)) : undefined;
  return async (client, signal) => {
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
    }
  };
}

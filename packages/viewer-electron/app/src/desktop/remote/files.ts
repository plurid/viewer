import type { FileEntry } from '../../domain/contracts';
import { formatBytes } from '../../domain/files/entries';
import { remoteLimits } from '../../domain/remote/limits';
import { parseRemoteLocation } from '../../domain/remote/location';
import type { RemoteConnections } from './connections';
import { remoteEntry } from './folders';
import type { SFTPAttributes } from './sftp/codec';

export interface RemoteFileBytes {
  /** The file as the file views read it: a link's own place, with its file's size and date. */
  entry: FileEntry;
  data: Buffer;
}

interface RemoteFilesOptions {
  remote: Pick<RemoteConnections, 'perform'>;
  /** The most one file may hold; `remoteLimits.previewMemoryFileBytes` in the app. */
  limitBytes?: number;
  /** The most one read asks for; the transport's own limit in the app. */
  chunkBytes?: number;
}

const failure = (code: string, message: string) => Object.assign(new Error(message), { code });

const regular = 0o100000;
const kindBits = 0o170000;
const symlink = 0o120000;
const kindOf = (attributes: SFTPAttributes) =>
  attributes.permissions === undefined ? undefined : attributes.permissions & kindBits;

/**
 * Files on servers, read whole for a preview. Nothing is written on this Mac: the bytes are held in
 * memory by the preview that asked for them. A server's file is read through the transfer lane, so
 * its folders keep listing meanwhile.
 */
export class RemoteFiles {
  private limitBytes: number;
  private chunkBytes: number;

  constructor(private options: RemoteFilesOptions) {
    this.limitBytes = options.limitBytes ?? remoteLimits.previewMemoryFileBytes;
    this.chunkBytes = Math.min(
      options.chunkBytes ?? remoteLimits.readBytesPerStream,
      remoteLimits.readBytesPerStream,
    );
  }

  private async attributes(
    connectionID: string,
    file: string,
    follow: boolean,
    signal?: AbortSignal,
  ): Promise<SFTPAttributes> {
    const reply = await this.options.remote.perform(
      connectionID,
      'browse',
      { type: 'stat', path: file, ...(follow ? { follow: true } : {}) },
      signal,
    );
    if (reply.type !== 'stat') {
      throw failure(
        'VIEWER_REMOTE_REQUEST_FAILED',
        'The server request failed. Reconnect and try again.',
      );
    }
    return reply.attributes;
  }

  /**
   * A regular file's bytes. The item is looked at before it is opened: opening a pipe or a device
   * would hold the channel, so anything that is not a file, or a link to one, is refused unread.
   */
  async read(location: string, signal?: AbortSignal): Promise<RemoteFileBytes> {
    const { connectionID, path: file } = parseRemoteLocation(location);
    let attributes = await this.attributes(connectionID, file, false, signal);
    if (kindOf(attributes) === symlink) {
      attributes = await this.attributes(connectionID, file, true, signal);
    }
    if (kindOf(attributes) !== regular) {
      throw failure('VIEWER_REMOTE_NOT_A_FILE', 'Choose a regular file to preview.');
    }
    const size = attributes.size;
    if (size === undefined) {
      throw failure(
        'VIEWER_REMOTE_REQUEST_FAILED',
        'The server did not say how large this file is, so Viewer did not read it.',
      );
    }
    if (size > BigInt(this.limitBytes)) {
      const actual =
        size > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(size);
      throw failure(
        'VIEWER_REMOTE_TOO_LARGE',
        `Viewer previews files up to ${formatBytes(this.limitBytes)} from a server. This one is ${formatBytes(actual)}.`,
      );
    }
    const wanted = Number(size);
    const parts: Uint8Array[] = [];
    let offset = 0;
    while (offset < wanted) {
      signal?.throwIfAborted();
      const reply = await this.options.remote.perform(
        connectionID,
        'transfer',
        {
          type: 'read',
          path: file,
          offset: BigInt(offset),
          length: Math.min(this.chunkBytes, wanted - offset),
        },
        signal,
      );
      if (reply.type !== 'read') {
        throw failure(
          'VIEWER_REMOTE_REQUEST_FAILED',
          'The server request failed. Reconnect and try again.',
        );
      }
      // the file ended early: it was cut while it was read
      if (!reply.bytes.byteLength) break;
      // a server never gives more than was asked for; one that does is not believed
      if (reply.bytes.byteLength > wanted - offset) {
        throw failure(
          'VIEWER_REMOTE_PROTOCOL',
          'The server sent more of the file than was asked for.',
        );
      }
      parts.push(reply.bytes);
      offset += reply.bytes.byteLength;
    }
    // what was read is one version of the file only if it looks now as it did before the reading
    const after = await this.attributes(connectionID, file, true, signal);
    if (offset !== wanted || after.size !== size || after.mtime !== attributes.mtime) {
      throw failure(
        'VIEWER_REMOTE_CHANGED',
        'The file changed on the server while Viewer read it. Try again.',
      );
    }
    return {
      // a link's entry is made from its file's attributes: it reads as that file, at the link
      entry: remoteEntry(location, attributes),
      data: Buffer.concat(parts, wanted),
    };
  }
}

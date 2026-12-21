import { imageTransformSchema } from '../../domain/operations/transforms';
import type { ImageTransform } from '../../domain/operations/transforms';
import { remoteLimits } from '../../domain/remote/limits';
import { parseRemoteLocation } from '../../domain/remote/location';
import { serverThumbnail } from '../../domain/remote/thumbnails';
import type { Thumbnails } from '../previews/thumbnails';
import type { RemoteConnections } from './connections';
import { remoteEntry } from './folders';
import { RangeReads } from './ranges';
import type { SFTPAttributes } from './sftp/codec';

interface RemoteThumbnailsOptions {
  remote: Pick<RemoteConnections, 'perform'>;
  /** The thumbnails owner of this Mac's files, whose cache and decoder turns these share. */
  thumbnails: Pick<Thumbnails, 'cached' | 'fromBytes'>;
  /** The largest picture read; `remoteLimits.thumbnailImageBytes` in the app. */
  limitBytes?: number;
  /** The most one read asks for; the transport's own limit in the app. */
  chunkBytes?: number;
  /** Pictures held at once for all servers; `remoteLimits.thumbnailsPerConnection` in the app. */
  held?: number;
}

/** What the image processor makes of a server picture: a PNG at most `size` pixels a side. */
export const serverThumbnailPlan = (size: number): ImageTransform =>
  imageTransformSchema.parse({
    kind: 'image',
    format: 'png',
    width: size,
    height: size,
    fit: 'inside',
    metadata: 'strip',
  });

const regular = 0o100000;
const symlink = 0o120000;
const kindOf = (attributes: SFTPAttributes) =>
  attributes.permissions === undefined ? undefined : attributes.permissions & 0o170000;

/**
 * Thumbnails of pictures on servers (ADR 0023, package 6). A picture of up to 16 MB is read whole
 * into memory, as a thumbnail on the browse lane, so the worker runs at most two of a connection's
 * at once and a folder's listing goes first; a picture's bytes are held only until its thumbnail is
 * made, and at most two pictures are held for all servers together. Nothing is written to disk. A
 * request asked under an ID stops when its window lets go of that ID: its tile scrolled away, or
 * its folder changed.
 */
export class RemoteThumbnails {
  private readonly reads: RangeReads;
  private readonly requests = new Map<string, { owner: number; abort: AbortController }>();
  private readonly limitBytes: number;
  private readonly chunkBytes: number;

  constructor(private readonly options: RemoteThumbnailsOptions) {
    this.limitBytes = options.limitBytes ?? remoteLimits.thumbnailImageBytes;
    this.chunkBytes = Math.min(
      options.chunkBytes ?? remoteLimits.readBytesPerStream,
      remoteLimits.readBytesPerStream,
    );
    this.reads = new RangeReads(options.held ?? remoteLimits.thumbnailsPerConnection);
  }

  /** A server picture's thumbnail as a data URL; an empty string when it gets none. */
  async get(location: string, size: number, owner: number, requestID?: string): Promise<string> {
    const abort = new AbortController();
    if (requestID) {
      if (this.requests.has(requestID))
        throw new Error('This thumbnail request is already running.');
      this.requests.set(requestID, { owner, abort });
    }
    try {
      return await this.make(location, size, abort.signal);
    } catch {
      return '';
    } finally {
      if (requestID && this.requests.get(requestID)?.abort === abort)
        this.requests.delete(requestID);
    }
  }

  /** Stops a request this window asked for under `requestID`; false when it has none such. */
  cancel(requestID: string, owner: number): boolean {
    const request = this.requests.get(requestID);
    if (!request || request.owner !== owner) return false;
    this.requests.delete(requestID);
    request.abort.abort(new Error('The thumbnail is no longer shown.'));
    return true;
  }

  /** Requests running now, for tests. */
  get running(): number {
    return this.requests.size;
  }

  private async make(location: string, size: number, signal: AbortSignal): Promise<string> {
    const { connectionID, path: file } = parseRemoteLocation(location);
    let attributes = await this.attributes(connectionID, file, false, signal);
    if (kindOf(attributes) === symlink) {
      attributes = await this.attributes(connectionID, file, true, signal);
    }
    if (
      kindOf(attributes) !== regular ||
      attributes.size === undefined ||
      attributes.size > BigInt(this.limitBytes)
    )
      return '';
    const entry = remoteEntry(location, attributes);
    if (!serverThumbnail(entry)) return '';
    // the key names the picture's version, so a changed picture is made again
    const key = ['server', location, entry.identity, entry.modified, entry.size, size].join('\0');
    const known = this.options.thumbnails.cached(key);
    if (known !== undefined) return known;
    return this.reads.run(signal, async () => {
      const made = this.options.thumbnails.cached(key);
      if (made !== undefined) return made;
      const bytes = await this.bytes(connectionID, file, attributes, signal);
      if (!bytes) return '';
      return this.options.thumbnails.fromBytes(key, location, bytes, size, signal);
    });
  }

  private async attributes(
    connectionID: string,
    file: string,
    follow: boolean,
    signal: AbortSignal,
  ): Promise<SFTPAttributes> {
    const reply = await this.options.remote.perform(
      connectionID,
      'browse',
      { type: 'stat', path: file, ...(follow ? { follow: true } : {}) },
      signal,
      true,
    );
    if (reply.type !== 'stat') throw new Error('The server answered with something else.');
    return reply.attributes;
  }

  /** The picture's bytes, all of one version; nothing when it changed while it was read. */
  private async bytes(
    connectionID: string,
    file: string,
    attributes: SFTPAttributes,
    signal: AbortSignal,
  ): Promise<Buffer | undefined> {
    const size = Number(attributes.size!);
    const version = {
      size: attributes.size!,
      ...(attributes.mtime === undefined ? {} : { mtime: attributes.mtime }),
    };
    const bytes = Buffer.alloc(size);
    for (let offset = 0; offset < size;) {
      const length = Math.min(this.chunkBytes, size - offset);
      const reply = await this.options.remote.perform(
        connectionID,
        'browse',
        { type: 'read', path: file, offset: BigInt(offset), length, version },
        signal,
        true,
      );
      if (reply.type !== 'read' || reply.bytes.byteLength !== length) return undefined;
      bytes.set(reply.bytes, offset);
      offset += length;
    }
    return bytes;
  }
}

import type { FileEntry } from '../../domain/contracts';
import { formatBytes } from '../../domain/files/entries';
import { chooseFilePreview, filePreviewModules } from '../../domain/previews/formats';
import {
  copyExtension,
  serverCopiedOnRequest,
  serverCopiedWhenLarge,
  serverCopyReaders,
} from '../../domain/remote/copies';
import { remoteLimits } from '../../domain/remote/limits';
import { parseRemoteLocation } from '../../domain/remote/location';
import { officeInputLimit } from '../previews/office-runtime-manifest';
import type { CachedCopy, RemoteCache } from './cache';
import type { RemoteConnections } from './connections';
import { remoteEntry } from './folders';
import { RangeReads, RemoteRangeFile } from './ranges';
import type { SFTPAttributes } from './sftp/codec';

export interface RemoteFileBytes {
  /** The file as the file views read it: a link's own place, with its file's size and date. */
  entry: FileEntry;
  data: Buffer;
}

/** A larger file whose reader asks for ranges of it: nothing of it is read yet. */
export interface RemoteFileRanges {
  entry: FileEntry;
  ranges: RemoteRangeFile;
}

/** How far a copy of a server file has come, in bytes. */
export type CopyProgress = (done: number, total: number) => void;

/** A copy on this Mac of one version of the file, made for a reader that needs a file. */
export interface RemoteFileCopy {
  entry: FileEntry;
  copy: CachedCopy;
}

/** Makes the copy a reader asks for later, of the version the preview was opened at. */
export type LaterCopy = (signal: AbortSignal, progress?: CopyProgress) => Promise<CachedCopy>;

interface RemoteFilesOptions {
  remote: Pick<RemoteConnections, 'perform'>;
  /** The most one file may hold; `remoteLimits.previewMemoryFileBytes` in the app. */
  limitBytes?: number;
  /** The most one read asks for; the transport's own limit in the app. */
  chunkBytes?: number;
  /** The most one range read asks for; `remoteLimits.previewRangeReadBytes` in the app. */
  rangeBytes?: number;
  /** Range reads at once for all files; `remoteLimits.previewRangeReads` in the app. */
  rangeReads?: number;
  /** Copies on this Mac for the readers that need a file; without it, they are refused. */
  cache?: Pick<RemoteCache, 'copy'>;
}

/**
 * The readers that work from ranges, by preview module: video and sound elements, and the PDF
 * reader. A picture reader reads at most 64 MB, as much as a whole read holds, and any other reader
 * needs the whole file, so a larger file of theirs stays too large.
 */
const rangedPreviews = new Set(['media', 'pdf']);

const failure = (code: string, message: string) => Object.assign(new Error(message), { code });

const regular = 0o100000;
const kindBits = 0o170000;
const symlink = 0o120000;
const kindOf = (attributes: SFTPAttributes) =>
  attributes.permissions === undefined ? undefined : attributes.permissions & kindBits;

/**
 * Files on servers, read for a preview: whole, held in memory by the preview that asked for them;
 * in ranges, for a larger video, sound or PDF; or copied to the cache on this Mac, for a reader
 * that needs a file (`RemoteCache`). A server's file is read through the transfer lane, so its
 * folders keep listing meanwhile.
 */
export class RemoteFiles {
  private limitBytes: number;
  private chunkBytes: number;
  private reads: RangeReads;
  private ranged = new Set<RemoteRangeFile>();

  constructor(private options: RemoteFilesOptions) {
    this.limitBytes = options.limitBytes ?? remoteLimits.previewMemoryFileBytes;
    this.chunkBytes = Math.min(
      options.chunkBytes ?? remoteLimits.readBytesPerStream,
      remoteLimits.readBytesPerStream,
    );
    this.reads = new RangeReads(options.rangeReads ?? remoteLimits.previewRangeReads);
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
    return this.readWhole(location, await this.inspect(connectionID, file, signal), signal);
  }

  /**
   * What a preview reads of a server file. Up to `limitBytes`, its bytes, read whole as `read`
   * reads them. A larger video, sound or PDF is not read here: its reader asks for the ranges it
   * shows, and only those are read (`RemoteRangeFile`). A file whose reader needs a file on this
   * Mac, and a larger text file, is copied into the cache (`RemoteCache`), with `progress` hearing
   * how far; a video or sound also brings `copyLater`, the copy its compatibility preview asks for.
   */
  async open(
    location: string,
    signal?: AbortSignal,
    progress?: CopyProgress,
  ): Promise<((RemoteFileBytes | RemoteFileRanges) & { copyLater?: LaterCopy }) | RemoteFileCopy> {
    const { connectionID, path: file } = parseRemoteLocation(location);
    const attributes = await this.inspect(connectionID, file, signal);
    const size = attributes.size!;
    const entry = remoteEntry(location, attributes);
    const reader = chooseFilePreview(entry, filePreviewModules).id;
    const copy = (signal?: AbortSignal, progress?: CopyProgress) =>
      this.copy(connectionID, file, entry, attributes, reader, signal, progress);
    if (
      this.options.cache &&
      (serverCopyReaders.has(reader) ||
        (serverCopiedWhenLarge.has(reader) && size > BigInt(this.limitBytes)))
    ) {
      return { entry, copy: await copy(signal, progress) };
    }
    const later =
      this.options.cache && serverCopiedOnRequest.has(reader)
        ? { copyLater: (signal: AbortSignal, progress?: CopyProgress) => copy(signal, progress) }
        : {};
    if (
      size <= BigInt(this.limitBytes) ||
      size > BigInt(Number.MAX_SAFE_INTEGER) ||
      !rangedPreviews.has(reader)
    ) {
      return { ...(await this.readWhole(location, attributes, signal)), ...later };
    }
    signal?.throwIfAborted();
    const ranges: RemoteRangeFile = new RemoteRangeFile({
      remote: this.options.remote,
      connectionID,
      path: file,
      entry,
      version: { size, ...(attributes.mtime === undefined ? {} : { mtime: attributes.mtime }) },
      reads: this.reads,
      chunkBytes: this.options.rangeBytes,
      done: () => this.ranged.delete(ranges),
    });
    this.ranged.add(ranges);
    return { entry, ranges, ...later };
  }

  /** A copy of the version `attributes` describe, within the reader's own limit. */
  private copy(
    connectionID: string,
    file: string,
    entry: FileEntry,
    attributes: SFTPAttributes,
    reader: string,
    signal?: AbortSignal,
    progress?: CopyProgress,
  ): Promise<CachedCopy> {
    const size = attributes.size!;
    // the Office reader takes at most 64 MB, so a larger document is not copied for it
    if (reader === 'office' && size > BigInt(officeInputLimit)) {
      throw failure(
        'VIEWER_REMOTE_TOO_LARGE',
        `Viewer previews Office documents up to ${formatBytes(officeInputLimit)}. This one is ${formatBytes(Number(size))}.`,
      );
    }
    const extension = copyExtension(entry.name);
    return this.options.cache!.copy(
      {
        connectionID,
        path: file,
        size: size > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(size),
        ...(attributes.mtime === undefined ? {} : { mtime: attributes.mtime }),
        ...(extension ? { extension } : {}),
      },
      signal ?? new AbortController().signal,
      progress,
    );
  }

  /** Before a connection closes: what its previews read in ranges stops, and reads no more. */
  quiesce(connectionID: string): void {
    for (const ranges of [...this.ranged]) {
      if (ranges.connectionID === connectionID) ranges.stop();
    }
  }

  /** Server files read in ranges and not yet let go, for tests. */
  get rangedFiles(): number {
    return this.ranged.size;
  }

  /** The item at a server path, looked at as a preview reads it: a regular file of known size. */
  private async inspect(
    connectionID: string,
    file: string,
    signal?: AbortSignal,
  ): Promise<SFTPAttributes> {
    let attributes = await this.attributes(connectionID, file, false, signal);
    if (kindOf(attributes) === symlink) {
      attributes = await this.attributes(connectionID, file, true, signal);
    }
    if (kindOf(attributes) !== regular) {
      throw failure('VIEWER_REMOTE_NOT_A_FILE', 'Choose a regular file to preview.');
    }
    if (attributes.size === undefined) {
      throw failure(
        'VIEWER_REMOTE_REQUEST_FAILED',
        'The server did not say how large this file is, so Viewer did not read it.',
      );
    }
    return attributes;
  }

  private async readWhole(
    location: string,
    attributes: SFTPAttributes,
    signal?: AbortSignal,
  ): Promise<RemoteFileBytes> {
    const { connectionID, path: file } = parseRemoteLocation(location);
    const size = attributes.size!;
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

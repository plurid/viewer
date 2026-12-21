import type { FileEntry } from '../../domain/contracts';
import { remoteLimits } from '../../domain/remote/limits';
import type { RemoteConnections } from './connections';
import { codeOf, failure } from './server';
import type { RemoteFileVersion } from './session';

/**
 * Reads of server files for their previews, a few at a time for all of them: each holds at most
 * one range read of `previewRangeReadBytes`, so what they hold together stays bounded. A read
 * canceled while it waits never starts.
 */
export class RangeReads {
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly size: number = remoteLimits.previewRangeReads) {}

  /** Reads running now, for tests. */
  get running(): number {
    return this.active;
  }

  async run<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    if (this.active >= this.size) {
      await new Promise<void>((resolve, reject) => {
        const turn = () => {
          signal.removeEventListener('abort', leave);
          resolve();
        };
        const leave = () => {
          const index = this.waiting.indexOf(turn);
          if (index >= 0) this.waiting.splice(index, 1);
          reject(signal.reason);
        };
        this.waiting.push(turn);
        signal.addEventListener('abort', leave, { once: true });
      });
    } else {
      this.active++;
    }
    try {
      signal.throwIfAborted();
      return await work();
    } finally {
      // the slot goes straight to the next in line, so a newcomer cannot take it first
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
}

export interface RemoteRangeFileOptions {
  remote: Pick<RemoteConnections, 'perform'>;
  connectionID: string;
  /** The file's path on its server. */
  path: string;
  /** The file as the file views read it. */
  entry: FileEntry;
  /** The version first looked at: every range is read from it, or not at all. */
  version: RemoteFileVersion;
  reads: RangeReads;
  /** The most one server read asks for; `previewRangeReadBytes` in the app. */
  chunkBytes?: number;
  /** Heard once no more of it is read, whether it was closed or ended. */
  done?(): void;
}

/** Codes after which no more of a file is read: it is no longer the file that was opened. */
const ending = new Set(['VIEWER_REMOTE_CHANGED', 'ENOENT', 'VIEWER_REMOTE_NOT_FILE']);

const changed = () =>
  failure('VIEWER_REMOTE_CHANGED', 'The file changed on the server while Viewer read it.');

/**
 * A server file a preview reads in the ranges its reader asks for: nothing of it is held beyond the
 * read under way, and nothing is written on this Mac. Each read is checked against the version the
 * file had when it was opened; once the file changed, or went, no more of it is read, so a reader
 * never gets bytes of two versions, and `ended` hears why.
 */
export class RemoteRangeFile {
  readonly size: number;
  readonly entry: FileEntry;
  readonly connectionID: string;
  private readonly chunkBytes: number;
  private readonly closing = new AbortController();
  private end?: Error;
  private readonly listeners = new Set<(code: string) => void>();

  constructor(private readonly options: RemoteRangeFileOptions) {
    this.size = Number(options.version.size);
    this.entry = options.entry;
    this.connectionID = options.connectionID;
    this.chunkBytes = Math.max(
      1,
      Math.min(
        options.chunkBytes ?? remoteLimits.previewRangeReadBytes,
        remoteLimits.readBytesPerStream,
      ),
    );
  }

  /** Whether no more of it is read: closed, or ended by the server. */
  get finished(): boolean {
    return !!this.end;
  }

  /** `length` bytes from `start`, at most one server read's worth. */
  async read(start: number, length: number, signal?: AbortSignal): Promise<Buffer> {
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(length) ||
      start < 0 ||
      length < 0 ||
      length > this.chunkBytes ||
      start > this.size - length
    ) {
      throw failure('VIEWER_REMOTE_INVALID_REQUEST', 'Choose a range inside the file.');
    }
    if (this.end) throw this.end;
    if (!length) return Buffer.alloc(0);
    const stop = signal ? AbortSignal.any([signal, this.closing.signal]) : this.closing.signal;
    try {
      const reply = await this.options.reads.run(stop, () =>
        this.options.remote.perform(
          this.options.connectionID,
          'transfer',
          {
            type: 'read',
            path: this.options.path,
            offset: BigInt(start),
            length,
            version: this.options.version,
          },
          stop,
        ),
      );
      if (reply.type !== 'read') {
        throw failure(
          'VIEWER_REMOTE_REQUEST_FAILED',
          'The server request failed. Reconnect and try again.',
        );
      }
      if (reply.bytes.byteLength > length) {
        throw failure(
          'VIEWER_REMOTE_PROTOCOL',
          'The server sent more of the file than was asked for.',
        );
      }
      // its size did not change, so a range that ends early was cut and written again meanwhile
      if (reply.bytes.byteLength < length) throw changed();
      if (this.end) throw this.end;
      return Buffer.from(reply.bytes.buffer, reply.bytes.byteOffset, reply.bytes.byteLength);
    } catch (error) {
      if (this.end) throw this.end;
      const code = codeOf(error);
      if (typeof code === 'string' && ending.has(code)) {
        this.finish(
          code === 'ENOENT' ? failure('ENOENT', 'The file is no longer on the server.') : changed(),
        );
        throw this.end;
      }
      throw error;
    }
  }

  /**
   * Bytes `start` to `end`, both included, read one server read at a time as the stream is pulled,
   * never ahead of it. Canceling the stream stops the read under way.
   */
  stream(start: number, end: number, signal: AbortSignal): ReadableStream<Uint8Array> {
    let next = start;
    const canceled = new AbortController();
    const stop = AbortSignal.any([signal, canceled.signal]);
    return new ReadableStream<Uint8Array>(
      {
        pull: async (controller) => {
          if (next > end) {
            controller.close();
            return;
          }
          try {
            const bytes = await this.read(next, Math.min(this.chunkBytes, end - next + 1), stop);
            next += bytes.length;
            if (stop.aborted) return;
            controller.enqueue(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
            if (next > end) controller.close();
          } catch (error) {
            // a canceled stream has no reader left to tell
            if (!stop.aborted) controller.error(error);
          }
        },
        cancel: () => canceled.abort(new Error('The reader stopped.')),
      },
      // nothing is read before the reader asks for it
      { highWaterMark: 0 },
    );
  }

  /** Hears once why no more is read; at once when that is already so. Not on `close`. */
  ended(listener: (code: string) => void): () => void {
    if (this.end) {
      const code = codeOf(this.end);
      if (typeof code === 'string' && code !== 'ABORT_ERR') queueMicrotask(() => listener(code));
      return () => {};
    }
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Its server went away or closed: reads under way stop, and none starts again. */
  stop(code = 'VIEWER_REMOTE_DISCONNECTED'): void {
    this.finish(failure(code, 'Connect to this server first.'));
  }

  /** The preview let it go: reads under way stop, quietly. */
  close(): void {
    if (this.end) return;
    this.end = failure('ABORT_ERR', 'Preview closed.');
    this.listeners.clear();
    this.closing.abort(this.end);
    this.options.done?.();
  }

  private finish(error: Error): void {
    if (this.end) return;
    this.end = error;
    this.closing.abort(error);
    this.options.done?.();
    const code = String(codeOf(error));
    for (const listener of [...this.listeners]) listener(code);
    this.listeners.clear();
  }
}

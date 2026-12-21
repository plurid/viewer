import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath, statfs } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { formatBytes } from '../../domain/files/entries';
import { itemIdentity } from '../../domain/files/item-identity';
import type { MomentIdentity } from '../../domain/files/item-identity';
import { copyExtensions, isCopyName } from '../../domain/remote/copies';
import { remoteLimits } from '../../domain/remote/limits';
import { unlinkCacheCopy } from '../operations/removal';
import type { RemoteConnections } from './connections';
import { RangeReads } from './ranges';
import { codeOf, failure } from './server';

export { isCopyName };

/** The folder's name inside Viewer's data folder. */
export const cacheFolderName = 'server-preview-copies';

const unusable = () =>
  failure(
    'VIEWER_REMOTE_CACHE_FOLDER',
    'Viewer’s folder for copies of server files is a link, another account’s, or open to others, ' +
      'so the file was not copied. Move the folder “server-preview-copies” in Viewer’s data folder ' +
      'to the Trash; Viewer makes a new one.',
  );

/**
 * The cache's folder, made by the cache with mode 0700 and checked at every use: a real folder of
 * this account's, not a link, and open to no one else. One that is not is never repaired, moved or
 * removed: the cache refuses to work, and says so.
 */
export class CacheFolder {
  private canonical?: string;

  constructor(readonly folder: string) {}

  /** The folder's path, links of its parents resolved, once it passed its checks. */
  async verify(create = true): Promise<string> {
    if (create) {
      await mkdir(this.folder, { mode: 0o700 }).catch((error: unknown) => {
        if (codeOf(error) !== 'EEXIST') throw error;
      });
    }
    this.canonical ??= path.join(
      await realpath(path.dirname(this.folder)),
      path.basename(this.folder),
    );
    const info = await lstat(this.canonical, { bigint: true });
    if (
      info.isSymbolicLink() ||
      !info.isDirectory() ||
      info.uid !== BigInt(process.getuid?.() ?? -1) ||
      (info.mode & 0o777n) !== 0o700n
    ) {
      throw unusable();
    }
    return this.canonical;
  }
}

/**
 * The one removal the cache makes, and the only place it makes one (AGENTS.md, 2026-12-21): a
 * regular file it created itself in its own folder, one at a time. `unlinkCacheCopy` in the
 * removal module looks again before it unlinks: a copy's name, directly in the folder, which is a
 * real folder of this account's with mode 0700; a regular file, not a link, this account's, and,
 * for a copy of this session, the very file the cache created (`recorded`). Anything else is left.
 */
export async function unlinkCopy(
  folder: CacheFolder,
  name: string,
  recorded?: MomentIdentity,
): Promise<void> {
  await unlinkCacheCopy(await folder.verify(false), name, recorded);
}

/** A copy of one version of a server file, made for a reader that needs a file on this Mac. */
export interface CacheRequest {
  connectionID: string;
  /** The file's path on its server. */
  path: string;
  size: number;
  /** The file's time on the server, in seconds, as its attributes give it. */
  mtime?: number;
  /** One of `copyExtensions`, for a reader that knows the format by it; anything else is dropped. */
  extension?: string;
}

/** A copy a preview holds: it is neither evicted nor unlinked until `release`. */
export interface CachedCopy {
  /** The copy on this Mac, for the desktop's readers only: it is never sent to a window. */
  readonly file: string;
  readonly size: number;
  release(): void;
}

export interface RemoteCacheOptions {
  /** The cache's own folder, inside Viewer's data folder. */
  folder: string;
  remote: Pick<RemoteConnections, 'perform'>;
  /** Marks a finished copy as downloaded from elsewhere, so macOS checks it before it opens. */
  quarantine(file: string): Promise<void> | void;
  /** `remoteLimits.previewCacheFileBytes` in the app. */
  fileBytes?: number;
  /** `remoteLimits.previewCacheTotalBytes` in the app. */
  totalBytes?: number;
  /** Copies made at once; `remoteLimits.previewCacheCopies` in the app. */
  copies?: number;
  /** The most one server read asks for; the transport's own limit in the app. */
  chunkBytes?: number;
  /** Room a copy leaves free on the disk; `remoteLimits.previewCacheSpareBytes` in the app. */
  spareBytes?: number;
  /** Free bytes on the disk that holds the folder. */
  freeBytes?(folder: string): Promise<number>;
  /** Heard after each unlink the cache tried, with why it did not happen when it did not. */
  unlinked?(name: string, error?: unknown): void;
}

interface Copy {
  key: string;
  connectionID: string;
  path: string;
  name: string;
  size: number;
  holds: number;
  /** When it was last held, for eviction: least recently used goes first. */
  used: number;
  ready: boolean;
  /** No longer wanted: unlinked once nothing holds it. */
  stale: boolean;
  /** The device and inode it had when the cache created it. */
  identity?: MomentIdentity;
  abort: AbortController;
  done?: Promise<void>;
  waiters: number;
  listeners: Set<(done: number, total: number) => void>;
}

const keyOf = (request: CacheRequest) =>
  JSON.stringify([request.connectionID, request.path, request.size, request.mtime ?? null]);

const defaultFreeBytes = async (folder: string) => {
  const space = await statfs(folder, { bigint: true });
  const free = space.bavail * space.bsize;
  return free > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(free);
};

/**
 * Copies of server files on this Mac, for the readers that need a file (ADR 0023, package 6): a
 * private folder of Viewer's, mode 0700, with files of mode 0600 under random names, each copied
 * through the transfer lane from one version of its file. They last a session at most: a copy is
 * unlinked when its copying ends unfinished, when it is evicted to make room, when its file
 * changed on the server or its server disconnected and no preview holds it, and at Quit; what a
 * session that ended abruptly left is unlinked at the next start (`sweep`). `unlinkCopy` makes
 * every one of those removals.
 */
export class RemoteCache {
  private readonly folder: CacheFolder;
  private readonly copies = new Map<string, Copy>();
  private readonly copying: RangeReads;
  private readonly fileBytes: number;
  private readonly totalBytes: number;
  private readonly chunkBytes: number;
  private clock = 0;
  private closed = false;

  constructor(private readonly options: RemoteCacheOptions) {
    this.folder = new CacheFolder(options.folder);
    this.fileBytes = options.fileBytes ?? remoteLimits.previewCacheFileBytes;
    this.totalBytes = options.totalBytes ?? remoteLimits.previewCacheTotalBytes;
    this.chunkBytes = Math.min(
      options.chunkBytes ?? remoteLimits.readBytesPerStream,
      remoteLimits.readBytesPerStream,
    );
    this.copying = new RangeReads(options.copies ?? remoteLimits.previewCacheCopies);
  }

  private folderPath?: string;
  private sweeping?: Promise<void>;

  /**
   * `text` with the cache folder's path, and a copy's path in it, put in plain words: an error of a
   * reader that read a copy says where it read it, and that is told to no window and no log.
   */
  withoutPaths(text: string): string {
    const folders = [...new Set([this.options.folder, this.folderPath ?? this.options.folder])];
    const escaped = folders.map((folder) => folder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return text.replace(
      new RegExp(`(?:${escaped.join('|')})(?:/[0-9a-z.]*)?`, 'g'),
      'a copy of a server file',
    );
  }

  /** What the copies take together, those being made included, in bytes. */
  get usedBytes(): number {
    return [...this.copies.values()].reduce((total, copy) => total + copy.size, 0);
  }

  /** The copies' names, least recently used first, for tests. */
  get names(): string[] {
    return [...this.copies.values()]
      .filter((copy) => copy.ready)
      .sort((a, b) => a.used - b.used)
      .map((copy) => copy.name);
  }

  /**
   * A copy of the file `request` names, at the version it names: one already made, or made now, a
   * few at a time. Every read is checked against that version, so a file that changes while it is
   * copied ends the copy, and its part is unlinked. `progress` hears how much is copied.
   */
  async copy(
    request: CacheRequest,
    signal: AbortSignal,
    progress?: (done: number, total: number) => void,
  ): Promise<CachedCopy> {
    if (this.closed) throw failure('VIEWER_REMOTE_DISCONNECTED', 'Viewer is quitting.');
    // what an earlier session left goes before this one adds to it
    await this.sweeping;
    if (request.size > this.fileBytes) {
      throw failure(
        'VIEWER_REMOTE_TOO_LARGE',
        `Viewer previews files up to ${formatBytes(this.fileBytes)} from a server. This one is ${formatBytes(request.size)}.`,
      );
    }
    this.folderPath = await this.folder.verify();
    signal.throwIfAborted();
    const key = keyOf(request);
    let copy = this.copies.get(key);
    if (copy?.stale) copy = undefined;
    if (!copy) copy = await this.start(key, request);
    if (progress) copy.listeners.add(progress);
    copy.waiters++;
    try {
      await this.wait(copy, signal);
    } finally {
      copy.waiters--;
      if (progress) copy.listeners.delete(progress);
    }
    return this.hold(copy);
  }

  /** Waits for a copy being made; the copying stops once no one waits for it any more. */
  private wait(copy: Copy, signal: AbortSignal): Promise<void> {
    if (copy.ready) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const leave = () => {
        if (copy.waiters <= 1 && !copy.ready) copy.abort.abort(signal.reason);
        reject(signal.reason);
      };
      if (signal.aborted) return leave();
      signal.addEventListener('abort', leave, { once: true });
      copy.done!.then(
        () => {
          signal.removeEventListener('abort', leave);
          resolve();
        },
        (error: unknown) => {
          signal.removeEventListener('abort', leave);
          reject(error);
        },
      );
    });
  }

  private hold(copy: Copy): CachedCopy {
    copy.holds++;
    copy.used = ++this.clock;
    let held = true;
    return {
      file: path.join(this.folderPath!, copy.name),
      size: copy.size,
      release: () => {
        if (!held) return;
        held = false;
        copy.holds--;
        copy.used = ++this.clock;
        if (!copy.holds && (copy.stale || this.closed)) void this.discard(copy);
      },
    };
  }

  /** Makes room, then starts copying: the copy counts toward the bound from now on. */
  private async start(key: string, request: CacheRequest): Promise<Copy> {
    this.makeRoom(request.size);
    const free = await (this.options.freeBytes ?? defaultFreeBytes)(this.folderPath!);
    const spare = this.options.spareBytes ?? remoteLimits.previewCacheSpareBytes;
    if (free < request.size + spare) {
      throw failure(
        'VIEWER_REMOTE_NO_ROOM',
        `This Mac’s disk has too little free room to copy this file for its preview. It needs ${formatBytes(request.size + spare)} free.`,
      );
    }
    // another request may have started the same copy meanwhile
    const started = this.copies.get(key);
    if (started && !started.stale) return started;
    this.makeRoom(request.size);
    const extension = request.extension?.toLowerCase();
    const name =
      randomBytes(16).toString('hex') +
      (extension && copyExtensions.includes(extension) ? '.' + extension : '');
    const copy: Copy = {
      key,
      connectionID: request.connectionID,
      path: request.path,
      name,
      size: request.size,
      holds: 0,
      used: ++this.clock,
      ready: false,
      stale: false,
      abort: new AbortController(),
      waiters: 0,
      listeners: new Set(),
    };
    this.copies.set(key, copy);
    copy.done = this.copying
      .run(copy.abort.signal, () => this.download(copy, request))
      .then(
        () => {
          copy.ready = true;
          // an older version of the same file is no longer wanted
          for (const other of this.copies.values()) {
            if (
              other !== copy &&
              other.connectionID === copy.connectionID &&
              other.path === copy.path
            ) {
              void this.forget(other);
            }
          }
        },
        async (error: unknown) => {
          if (this.copies.get(key) === copy) this.copies.delete(key);
          if (copy.identity) await this.drop(copy).catch(() => {});
          throw error;
        },
      );
    // no one may be waiting yet: a failure is heard by those who do
    copy.done.catch(() => {});
    return copy;
  }

  /** Evicts copies no preview holds, least recently used first, until `size` more fits. */
  private makeRoom(size: number): void {
    const evictable = [...this.copies.values()]
      .filter((copy) => copy.ready && !copy.holds)
      .sort((a, b) => a.used - b.used);
    while (this.usedBytes + size > this.totalBytes) {
      const next = evictable.shift();
      if (!next) {
        throw failure(
          'VIEWER_REMOTE_CACHE_FULL',
          `Previews of large server files hold all ${formatBytes(this.totalBytes)} Viewer keeps for copies. Close one of them, then try again.`,
        );
      }
      void this.forget(next);
    }
  }

  /** Copies one version of the file into a new file of the cache's, read by read. */
  private async download(copy: Copy, request: CacheRequest): Promise<void> {
    const signal = copy.abort.signal;
    const file = path.join(await this.folder.verify(), copy.name);
    const handle: FileHandle = await open(
      file,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0),
      0o600,
    );
    try {
      const created = await handle.stat({ bigint: true });
      copy.identity = itemIdentity(created);
      const version = {
        size: BigInt(request.size),
        ...(request.mtime === undefined ? {} : { mtime: request.mtime }),
      };
      let offset = 0;
      let reported = 0;
      while (offset < request.size) {
        signal.throwIfAborted();
        const wanted = Math.min(this.chunkBytes, request.size - offset);
        const reply = await this.options.remote.perform(
          copy.connectionID,
          'transfer',
          { type: 'read', path: copy.path, offset: BigInt(offset), length: wanted, version },
          signal,
        );
        if (reply.type !== 'read') {
          throw failure(
            'VIEWER_REMOTE_REQUEST_FAILED',
            'The server request failed. Reconnect and try again.',
          );
        }
        // shorter than asked for: the file was cut while it was copied
        if (reply.bytes.byteLength < wanted) {
          throw failure(
            'VIEWER_REMOTE_CHANGED',
            'The file changed on the server while Viewer read it. Try again.',
          );
        }
        if (reply.bytes.byteLength > wanted) {
          throw failure(
            'VIEWER_REMOTE_PROTOCOL',
            'The server sent more of the file than was asked for.',
          );
        }
        await handle.write(reply.bytes, 0, reply.bytes.byteLength, offset);
        offset += reply.bytes.byteLength;
        const now = Date.now();
        if (offset === request.size || now - reported >= remoteLimits.transferProgressIntervalMs) {
          reported = now;
          for (const listener of copy.listeners) listener(offset, request.size);
        }
      }
      signal.throwIfAborted();
    } catch (error) {
      // stopped: the reason it was stopped for, not how the server's read ended
      if (signal.aborted) throw signal.reason;
      throw error;
    } finally {
      await handle.close();
    }
    await this.options.quarantine(file);
    signal.throwIfAborted();
  }

  /**
   * Takes a copy off the books. One being made stops, and its part is unlinked; a finished one is
   * unlinked now, or once no preview holds it. Settles when what goes now is gone.
   */
  private forget(copy: Copy): Promise<void> {
    copy.stale = true;
    if (!copy.ready) {
      copy.abort.abort(failure('VIEWER_REMOTE_DISCONNECTED', 'The copy was stopped.'));
      return copy.done!.then(
        () => this.forget(copy),
        () => {},
      );
    }
    return copy.holds ? Promise.resolve() : this.discard(copy);
  }

  private async discard(copy: Copy): Promise<void> {
    if (this.copies.get(copy.key) === copy) this.copies.delete(copy.key);
    await this.drop(copy).catch(() => {});
  }

  /** Unlinks a copy of this session's, checked against the file the cache created. */
  private async drop(copy: Copy): Promise<void> {
    try {
      await unlinkCopy(this.folder, copy.name, copy.identity);
      this.options.unlinked?.(copy.name);
    } catch (error) {
      this.options.unlinked?.(copy.name, error);
      throw error;
    }
  }

  /**
   * Before a connection closes, at Disconnect and at Quit (`RemoteConnections` runs it within its
   * Quit budget): its copies being made stop, and its copies are unlinked, at once when no preview
   * holds them, otherwise once the last one lets go.
   */
  async quiesce(connectionID: string): Promise<void> {
    await Promise.all(
      [...this.copies.values()]
        .filter((copy) => copy.connectionID === connectionID)
        .map((copy) => this.forget(copy)),
    );
  }

  /**
   * At Quit, once the previews let go: no copy is made any more, and every copy left is unlinked,
   * one at a time, within `budgetMs`. What the budget leaves goes at the next start.
   */
  async close(budgetMs: number = remoteLimits.quitTimeoutMs): Promise<void> {
    this.closed = true;
    const deadline = Date.now() + budgetMs;
    // copies being made stop, and unlink their own parts once their reads end
    const stopping = Promise.all(
      [...this.copies.values()].filter((copy) => !copy.ready).map((copy) => this.forget(copy)),
    );
    for (const copy of [...this.copies.values()]) {
      if (Date.now() >= deadline) return;
      if (!copy.ready) continue;
      this.copies.delete(copy.key);
      await this.drop(copy).catch(() => {});
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      stopping,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, Math.max(0, deadline - Date.now()));
      }),
    ]);
    clearTimeout(timer);
  }

  /**
   * At start: the copies a session that ended abruptly left are unlinked, one at a time, before
   * this session makes any. Only a regular file of this account's under a copy's name goes
   * (`unlinkCopy` looks at each); anything else in the folder is left as it is and never followed.
   */
  sweep(): Promise<void> {
    this.sweeping ??= this.sweepOnce();
    return this.sweeping;
  }

  private async sweepOnce(): Promise<void> {
    let directory: string;
    try {
      directory = await this.folder.verify(false);
    } catch {
      // no folder yet, or one the cache refuses: nothing in it is touched
      return;
    }
    for (const name of await readdir(directory).catch(() => [] as string[])) {
      if (!isCopyName(name)) continue;
      if ([...this.copies.values()].some((copy) => copy.name === name)) continue;
      await unlinkCopy(this.folder, name).then(
        () => this.options.unlinked?.(name),
        (error: unknown) => this.options.unlinked?.(name, error),
      );
    }
  }
}

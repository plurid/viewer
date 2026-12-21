import { errorMessage } from '../../domain/errors';
import { identityKind } from '../../domain/files/item-identity';
import type { FolderSizeTask } from '../../domain/files/metadata';
import { remoteLimits } from '../../domain/remote/limits';
import { parseRemoteLocation, remoteContains } from '../../domain/remote/location';
import type { RemoteConnections } from './connections';
import { failure, join, replyOf, unreadable } from './server';
import type { RemotePrimitive } from './session';
import type { SFTPAttributes } from './sftp/codec';

/** How far one measurement on a server may go. A window's use `remoteSizeBounds`. */
export interface RemoteSizeBounds {
  /** Items counted. */
  items: number;
  /** Folders listed. */
  folders: number;
  /** Levels below the measured folder. */
  depth: number;
  timeMs: number;
  /** Folders listed at once. */
  foldersAtOnce: number;
  /** Measurements running at once on one connection. */
  running: number;
}

export const remoteSizeBounds: Readonly<RemoteSizeBounds> = Object.freeze({
  items: remoteLimits.searchVisited,
  folders: remoteLimits.searchFolders,
  depth: remoteLimits.searchDepth,
  timeMs: remoteLimits.sizeTimeoutMs,
  foldersAtOnce: remoteLimits.sizeFoldersAtOnce,
  running: remoteLimits.sizesPerConnection,
});

export interface RemoteFolderSizesOptions {
  remote: Pick<RemoteConnections, 'perform' | 'retain'>;
  /** Hears a measurement's progress and result, for the window that asked for it and no other. */
  send(owner: number, task: FolderSizeTask): void;
  /** Smaller bounds, for tests. */
  bounds?: Partial<RemoteSizeBounds>;
}

type Item = NonNullable<FolderSizeTask['items']>[number];

interface Measuring {
  owner: number;
  connection: string;
  task: FolderSizeTask;
  controller: AbortController;
  /** A bound was met: what was counted stands, and the folder holds more. */
  bounded?: boolean;
  /** The connection is closing under it. */
  lost?: boolean;
  done: Promise<void>;
}

/** A folder still to list, the item it counts towards and how deep under that it is. */
interface Folder {
  path: string;
  item: Item;
  depth: number;
}

/**
 * What folders on a server hold, as `FolderSizes` measures those of this Mac: a walk over SFTP on
 * the connection's walk lane, so it never delays a folder's listing, that adds up the sizes the
 * listings give. It opens no file, follows no link and keeps nothing. It runs for as long as the
 * window that asked wants it, within the bounds in `remoteLimits`; one that meets a bound answers
 * what it counted and that there is more.
 */
export class RemoteFolderSizes {
  private measuring = new Map<string, Measuring>();
  /** Results a window can still ask for by their ID, the latest few. */
  private finished = new Map<string, { owner: number; task: FolderSizeTask }>();
  private bounds: RemoteSizeBounds;
  private closed = false;

  constructor(private options: RemoteFolderSizesOptions) {
    this.bounds = { ...remoteSizeBounds, ...options.bounds };
  }

  /** Whether `id` is a measurement of this window's on a server. */
  owns(owner: number, id: string): boolean {
    return (this.measuring.get(id) ?? this.finished.get(id))?.owner === owner;
  }

  start(owner: number, locations: readonly string[]): FolderSizeTask {
    if (this.closed) {
      throw failure('VIEWER_REMOTE_DISABLED', 'Server connections are not available.');
    }
    const paths = [...new Set(locations)].sort();
    const connections = new Set(
      paths.map((location) => parseRemoteLocation(location).connectionID),
    );
    const [connection] = connections;
    if (connection === undefined || connections.size > 1) {
      throw failure('VIEWER_REMOTE_INVALID_REQUEST', 'Calculate the size on one server at a time.');
    }
    const running = [...this.measuring.values()].filter((item) => item.connection === connection);
    const same = running.find(
      (item) => item.owner === owner && item.task.paths.join('\0') === paths.join('\0'),
    );
    if (same) return { ...same.task };
    if (running.length >= this.bounds.running) {
      throw new Error('Finish or cancel an existing size calculation first.');
    }
    // held as a request holds it, for as long as the measurement runs
    const release = this.options.remote.retain(connection);
    const measuring: Measuring = {
      owner,
      connection,
      task: {
        id: crypto.randomUUID(),
        paths,
        status: 'running',
        bytes: 0,
        files: 0,
        folders: 0,
        skipped: 0,
      },
      controller: new AbortController(),
      done: Promise.resolve(),
    };
    const { task } = measuring;
    this.measuring.set(task.id, measuring);
    const timer = setTimeout(() => this.bound(measuring), this.bounds.timeMs);
    timer.unref?.();
    measuring.done = this.measure(measuring).finally(() => {
      clearTimeout(timer);
      release();
      this.measuring.delete(task.id);
      this.finished.set(task.id, { owner, task });
      if (this.finished.size > 64) this.finished.delete(this.finished.keys().next().value!);
      if (!this.closed) this.options.send(owner, { ...task });
    });
    void measuring.done.catch(() => {});
    return { ...task };
  }

  get(owner: number, id: string): FolderSizeTask {
    const found = this.measuring.get(id) ?? this.finished.get(id);
    if (!found || found.owner !== owner) {
      throw new Error('This size calculation is no longer available.');
    }
    return { ...found.task };
  }

  /** Stops a measurement of the window's own; another window's is left alone. */
  cancel(owner: number, id: string): void {
    const found = this.measuring.get(id);
    if (found?.owner === owner) found.controller.abort();
  }

  /** A window closed or reloaded: its measurements stop. */
  stopOwner(owner: number): void {
    for (const item of this.measuring.values()) {
      if (item.owner === owner) item.controller.abort();
    }
    for (const [id, item] of this.finished) {
      if (item.owner === owner) this.finished.delete(id);
    }
  }

  /** Before a connection closes: its measurements stop, and their folders' handles are closed. */
  async quiesce(connection: string): Promise<void> {
    const ending = [...this.measuring.values()].filter((item) => item.connection === connection);
    for (const item of ending) {
      item.lost = true;
      item.controller.abort();
    }
    await Promise.allSettled(ending.map((item) => item.done));
  }

  async close(): Promise<void> {
    this.closed = true;
    const ending = [...this.measuring.values()];
    for (const item of ending) item.controller.abort();
    await Promise.allSettled(ending.map((item) => item.done));
  }

  /** The measurements running now, for tests and diagnostics. */
  get running(): string[] {
    return [...this.measuring.keys()];
  }

  private bound(measuring: Measuring): void {
    measuring.bounded = true;
    measuring.controller.abort();
  }

  private async measure(measuring: Measuring): Promise<void> {
    const { task, connection, owner, controller } = measuring;
    const signal = controller.signal;
    const bounds = this.bounds;
    const perform = (request: RemotePrimitive) =>
      this.options.remote.perform(connection, 'walk', request, signal);
    // a folder inside another that was chosen is counted once, with it
    const roots = task.paths.filter(
      (location) =>
        !task.paths.some((other) => other !== location && remoteContains(other, location)),
    );
    const items = roots.map((path): Item => ({ path, bytes: 0, files: 0, folders: 0, skipped: 0 }));
    const queue: (Folder | undefined)[] = [];
    let counted = 0;
    let listed = 0;
    let more = false;
    let reported = Date.now();
    const skip = (item: Item) => {
      task.skipped++;
      item.skipped++;
    };
    const count = (file: string, attributes: SFTPAttributes, item: Item, depth: number) => {
      const kind =
        attributes.permissions === undefined ? 'other' : identityKind(attributes.permissions);
      if (kind === 'directory') {
        task.folders++;
        item.folders++;
        if (depth > bounds.depth) more = true;
        else queue.push({ path: file, item, depth });
      } else if (kind === 'file' || kind === 'symlink') {
        // a link counts what it takes itself, never what it leads to
        const bytes = Number(attributes.size ?? 0n);
        task.files++;
        item.files++;
        task.bytes += bytes;
        item.bytes += bytes;
      } else {
        skip(item);
      }
    };
    const visit = async ({ path, item, depth }: Folder) => {
      try {
        const listing = replyOf(await perform({ type: 'list', path }), 'list');
        if (listing.truncated) more = true;
        for (const entry of listing.entries) {
          if (signal.aborted) return;
          if (entry.kind !== 'entry') {
            if (entry.kind === 'error') skip(item);
            continue;
          }
          if (counted >= bounds.items) {
            this.bound(measuring);
            return;
          }
          counted++;
          count(join(path, entry.name), entry.attrs, item, depth + 1);
        }
      } catch (error) {
        if (signal.aborted) return;
        if (!unreadable(error)) throw error;
        skip(item);
      }
    };
    let fatal: unknown;
    const running = new Set<Promise<void>>();
    const start = (work: Promise<void>) => {
      const tracked: Promise<void> = work
        .catch((error: unknown) => {
          if (signal.aborted) return;
          fatal ??= error;
          controller.abort();
        })
        .finally(() => running.delete(tracked));
      running.add(tracked);
    };
    try {
      for (const item of items) {
        const { path } = parseRemoteLocation(item.path);
        try {
          const { attributes } = replyOf(await perform({ type: 'stat', path }), 'stat');
          count(path, attributes, item, 0);
        } catch (error) {
          if (signal.aborted) break;
          if (!unreadable(error)) throw error;
          skip(item);
        }
      }
      let cursor = 0;
      while (!signal.aborted) {
        while (cursor < queue.length && running.size < bounds.foldersAtOnce && !signal.aborted) {
          if (listed >= bounds.folders) {
            this.bound(measuring);
            break;
          }
          const folder = queue[cursor]!;
          queue[cursor++] = undefined;
          listed++;
          start(visit(folder));
        }
        if (!running.size) break;
        await Promise.race(running);
        if (!signal.aborted && Date.now() - reported >= remoteLimits.searchReportMs) {
          reported = Date.now();
          this.options.send(owner, { ...task });
        }
      }
    } catch (error) {
      if (!signal.aborted) fatal = error;
    }
    // what was in flight ends first, so every folder it opened is closed
    await Promise.allSettled([...running]);
    if (fatal !== undefined) {
      task.status = 'failed';
      task.error = errorMessage(fatal);
    } else if (measuring.lost) {
      task.status = 'failed';
      task.error = 'Connect to this server first.';
    } else if (signal.aborted && !measuring.bounded) {
      task.status = 'cancelled';
    } else {
      task.status = 'completed';
      task.measuredAt = Date.now();
      // several folders share the bounds: which of them holds more is not known
      if (measuring.bounded || more) task.more = true;
      else task.items = items;
    }
  }
}

import path from 'node:path';
import { createHash } from 'node:crypto';
import { lookup } from 'mime-types';
import type { DesktopEvent, FileEntry, FolderListing } from '../../domain/contracts';
import { identityKind } from '../../domain/files/item-identity';
import type { IdentityKind } from '../../domain/files/item-identity';
import type { Digest } from '../../domain/previews/digest';
import type { RemoteConnectionSnapshot, RemoteInformation } from '../../domain/remote/contracts';
import { remoteIdentity, remoteTimestamps } from '../../domain/remote/identity';
import { remoteLimits } from '../../domain/remote/limits';
import {
  parseRemoteLocation,
  remoteBaseName,
  remoteJoin,
  remoteParent,
} from '../../domain/remote/location';
import type { RemoteConnectionState } from '../../domain/remote/status';
import type { RemoteConnections } from './connections';
import type { SFTPAttributes, SFTPListingName } from './sftp/codec';

const digest: Digest = (algorithm, bytes) => createHash(algorithm).update(bytes).digest('hex');

/** States in which a folder can be listed. */
const usable: readonly RemoteConnectionState[] = ['ready', 'slow'];

const unexpectedReply = () =>
  Object.assign(new Error('The server request failed. Reconnect and try again.'), {
    code: 'VIEWER_REMOTE_REQUEST_FAILED',
  });

/**
 * A server item as the file views read it. A server reports no creation time, and its identity is
 * the item's place and kind on that connection, not an inode.
 */
export function remoteEntry(location: string, attributes: SFTPAttributes): FileEntry {
  const name = remoteBaseName(location);
  const kind: IdentityKind =
    attributes.permissions === undefined ? 'other' : identityKind(attributes.permissions);
  const size = attributes.size ?? 0n;
  const directory = kind === 'directory';
  return {
    path: location,
    name,
    parent: remoteParent(location),
    // a folder there is a folder whatever its name ends in: a server has no bundles
    extension: directory ? '' : path.posix.extname(name).slice(1).toLowerCase(),
    kind,
    directory,
    size: size > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(size),
    modified: attributes.mtime === undefined ? 0 : remoteTimestamps(attributes.mtime).modified,
    created: 0,
    hidden: name.startsWith('.'),
    mime: lookup(name) || 'application/octet-stream',
    identity: remoteIdentity(location, kind, digest),
  };
}

/**
 * What a listing looked like, whatever order the server gave its names in: two listings with the
 * same signature show the same rows.
 */
export function listingSignature(entries: readonly SFTPListingName[], truncated: boolean): string {
  const lines: string[] = [];
  for (const entry of entries) {
    if (entry.kind === 'entry') {
      const { permissions, size, mtime, uid, gid } = entry.attrs;
      lines.push(['n', entry.name, permissions, size, mtime, uid, gid].join('\0'));
    } else if (entry.kind === 'error') {
      lines.push(['x', entry.rawName.toString('hex')].join('\0'));
    }
  }
  lines.sort();
  const hash = createHash('sha256');
  hash.update(truncated ? 't' : 'f');
  for (const line of lines) {
    hash.update('\n');
    hash.update(line);
  }
  return hash.digest('hex');
}

interface Watch {
  location: string;
  connectionID: string;
  /** Each subscriber with the window it belongs to. */
  subscribers: Map<string, number | undefined>;
  /** The listing the windows last learned of, or the failure in its place. */
  signature?: string;
  /** How long an unchanged folder has waited between looks. */
  backoff: number;
  /** The wait before the next look. */
  delay: number;
  /** Later subscriptions are polled first when a connection has more folders than it polls. */
  order: number;
  timer?: ReturnType<typeof setTimeout>;
  running?: AbortController;
}

export interface RemoteFoldersOptions {
  remote: Pick<RemoteConnections, 'perform' | 'snapshot'>;
  emit(event: DesktopEvent): void;
}

/**
 * Server folders for the file views: listings and single items as file entries, and the watch a
 * visible folder keeps. A server sends no change events, so a watched folder is listed again every
 * few seconds, less often while nothing changes or the listing is slow, and at once after Viewer
 * changes it.
 */
export class RemoteFolders {
  private watches = new Map<string, Watch>();
  private connected = new Map<string, boolean>();
  private order = 0;
  private closed = false;

  constructor(private options: RemoteFoldersOptions) {}

  async list(location: string, signal?: AbortSignal): Promise<FolderListing> {
    const { connectionID } = parseRemoteLocation(location);
    let listed: Awaited<ReturnType<RemoteFolders['read']>>;
    try {
      listed = await this.read(location, signal);
    } catch (error) {
      this.learned(location, failureSignature(error));
      throw error;
    }
    this.learned(location, listingSignature(listed.entries, listed.truncated));
    const entries: FileEntry[] = [];
    const links: FileEntry[] = [];
    let unreadable = 0;
    for (const item of listed.entries) {
      if (item.kind !== 'entry') {
        // A name that is not valid UTF-8 can't be part of a location, so it is only counted.
        unreadable += item.kind === 'error' ? 1 : 0;
        continue;
      }
      let child: string;
      try {
        child = remoteJoin(location, item.name);
      } catch {
        unreadable++;
        continue;
      }
      const entry = remoteEntry(child, item.attrs);
      entries.push(entry);
      if (entry.kind === 'symlink' && links.length < remoteLimits.symlinkStatsPerListing) {
        links.push(entry);
      }
    }
    await this.resolveLinks(connectionID, links, signal);
    const listing: FolderListing = { path: location, parent: remoteParent(location), entries };
    if (listed.truncated) {
      listing.truncated = true;
    }
    if (unreadable) {
      listing.unreadable = unreadable;
    }
    return listing;
  }

  async entry(location: string, signal?: AbortSignal): Promise<FileEntry> {
    const { connectionID, path: file } = parseRemoteLocation(location);
    const reply = await this.options.remote.perform(
      connectionID,
      'browse',
      { type: 'stat', path: file },
      signal,
    );
    if (reply.type !== 'stat') {
      throw unexpectedReply();
    }
    const entry = remoteEntry(location, reply.attributes);
    if (entry.kind === 'symlink') {
      await this.resolveLinks(connectionID, [entry], signal);
    }
    return entry;
  }

  /** What Get Info says of one item: more than a listing needs, so it is asked for by itself. */
  async information(location: string, signal?: AbortSignal): Promise<RemoteInformation> {
    const { connectionID, path: file } = parseRemoteLocation(location);
    const reply = await this.options.remote.perform(
      connectionID,
      'browse',
      { type: 'stat', path: file },
      signal,
    );
    if (reply.type !== 'stat') {
      throw unexpectedReply();
    }
    const { permissions, uid, gid } = reply.attributes;
    const entry = remoteEntry(location, reply.attributes);
    let target: string | undefined;
    if (entry.kind === 'symlink') {
      await this.resolveLinks(connectionID, [entry], signal);
      const link = await this.options.remote.perform(
        connectionID,
        'browse',
        { type: 'readlink', path: file },
        signal,
      );
      target = link.type === 'link' ? link.target : undefined;
    }
    return {
      entry,
      ...(permissions === undefined ? {} : { permissions: permissions & 0o7777 }),
      ...(uid === undefined ? {} : { owner: uid }),
      ...(gid === undefined ? {} : { group: gid }),
      ...(target === undefined ? {} : { target }),
    };
  }

  private async read(location: string, signal?: AbortSignal) {
    const { connectionID, path: folder } = parseRemoteLocation(location);
    const reply = await this.options.remote.perform(
      connectionID,
      'browse',
      { type: 'list', path: folder },
      signal,
    );
    if (reply.type !== 'list') {
      throw unexpectedReply();
    }
    return reply;
  }

  /** Whether each link leads to a folder, a few at a time; a link that leads nowhere says so. */
  private async resolveLinks(
    connectionID: string,
    links: FileEntry[],
    signal?: AbortSignal,
  ): Promise<void> {
    let cursor = 0;
    const next = async (): Promise<void> => {
      while (cursor < links.length) {
        const link = links[cursor++]!;
        try {
          const reply = await this.options.remote.perform(
            connectionID,
            'browse',
            { type: 'stat', path: parseRemoteLocation(link.path).path, follow: true },
            signal,
          );
          if (reply.type === 'stat' && reply.attributes.permissions !== undefined) {
            link.directory = identityKind(reply.attributes.permissions) === 'directory';
            if (link.directory) link.extension = '';
          }
        } catch (error) {
          const code = (error as { code?: string }).code;
          if (code === 'ABORT_ERR' || signal?.aborted) {
            throw error;
          }
          link.error =
            code === 'ENOENT'
              ? 'The item this link points to is not there.'
              : String((error as Error).message || 'The link could not be followed.');
        }
      }
    };
    const workers = Math.min(remoteLimits.symlinkStatsConcurrent, links.length);
    await Promise.all(Array.from({ length: workers }, next));
  }

  /** What the windows have now seen of a watched folder, so the next look compares with it. */
  private learned(location: string, signature: string | undefined): boolean {
    const watch = this.watches.get(location);
    if (!watch || signature === undefined) {
      return false;
    }
    const changed = watch.signature !== undefined && watch.signature !== signature;
    watch.signature = signature;
    return changed;
  }

  private usable(connectionID: string): boolean {
    let known = this.connected.get(connectionID);
    if (known === undefined) {
      known = this.options.remote
        .snapshot()
        .some((item) => item.connection.id === connectionID && usable.includes(item.state));
      this.connected.set(connectionID, known);
    }
    return known;
  }

  /** The folders a connection polls: the few subscribed to last. The others wait their turn. */
  private schedule(connectionID: string): void {
    const watches = [...this.watches.values()]
      .filter((watch) => watch.connectionID === connectionID)
      .sort((a, b) => b.order - a.order);
    const live = !this.closed && this.usable(connectionID);
    watches.forEach((watch, index) => {
      if (live && index < remoteLimits.pollFoldersPerConnection) {
        this.arm(watch);
      } else {
        this.pause(watch);
      }
    });
  }

  private arm(watch: Watch): void {
    if (watch.timer !== undefined || watch.running) {
      return;
    }
    watch.timer = setTimeout(() => {
      watch.timer = undefined;
      void this.look(watch);
    }, watch.delay);
    watch.timer.unref?.();
  }

  private pause(watch: Watch): void {
    clearTimeout(watch.timer);
    watch.timer = undefined;
    watch.running?.abort();
  }

  private async look(watch: Watch): Promise<void> {
    const controller = new AbortController();
    watch.running = controller;
    const started = Date.now();
    let changed = false;
    try {
      const listed = await this.read(watch.location, controller.signal);
      if (this.watches.get(watch.location) === watch && !controller.signal.aborted) {
        changed = this.learned(watch.location, listingSignature(listed.entries, listed.truncated));
      }
    } catch (error) {
      if (this.watches.get(watch.location) === watch && !controller.signal.aborted) {
        changed = this.learned(watch.location, failureSignature(error));
      }
    } finally {
      if (watch.running === controller) {
        watch.running = undefined;
      }
    }
    if (this.watches.get(watch.location) !== watch || controller.signal.aborted) {
      return;
    }
    const took = Date.now() - started;
    watch.backoff = changed
      ? remoteLimits.pollBaseMs
      : Math.min(remoteLimits.pollMaximumMs, watch.backoff * 2);
    // A slow listing is asked for less often, however often the folder changes.
    watch.delay = Math.max(watch.backoff, took * remoteLimits.pollListingTimeMultiplier);
    if (changed) {
      this.options.emit({ type: 'folder-changed', path: watch.location });
    }
    this.schedule(watch.connectionID);
  }

  watch(location: string, subscriber: string, owner?: number): void {
    const { connectionID } = parseRemoteLocation(location);
    if (this.closed) {
      return;
    }
    this.unwatch(subscriber, owner);
    let watch = this.watches.get(location);
    if (!watch) {
      watch = {
        location,
        connectionID,
        subscribers: new Map(),
        backoff: remoteLimits.pollBaseMs,
        delay: remoteLimits.pollBaseMs,
        order: 0,
      };
      this.watches.set(location, watch);
    }
    watch.subscribers.set(subscriber, owner);
    watch.order = ++this.order;
    this.schedule(connectionID);
  }

  unwatch(subscriber: string, owner?: number): void {
    for (const watch of this.watches.values()) {
      if (watch.subscribers.has(subscriber) && watch.subscribers.get(subscriber) === owner) {
        watch.subscribers.delete(subscriber);
        this.dropIfUnused(watch);
        return;
      }
    }
  }

  stopOwner(owner: number): void {
    for (const watch of [...this.watches.values()]) {
      for (const [subscriber, holder] of watch.subscribers) {
        if (holder === owner) {
          watch.subscribers.delete(subscriber);
        }
      }
      this.dropIfUnused(watch);
    }
  }

  private dropIfUnused(watch: Watch): void {
    if (watch.subscribers.size) {
      return;
    }
    this.pause(watch);
    this.watches.delete(watch.location);
    this.schedule(watch.connectionID);
  }

  /**
   * Viewer changed these folders: their views list again now, and the polls start over from the
   * shortest wait.
   */
  refresh(locations: readonly string[]): void {
    const connections = new Set<string>();
    for (const location of new Set(locations)) {
      const watch = this.watches.get(location);
      if (!watch) {
        continue;
      }
      this.restart(watch);
      connections.add(watch.connectionID);
      this.options.emit({ type: 'folder-changed', path: location });
    }
    for (const id of connections) {
      this.schedule(id);
    }
  }

  private restart(watch: Watch): void {
    clearTimeout(watch.timer);
    watch.timer = undefined;
    watch.backoff = remoteLimits.pollBaseMs;
    watch.delay = remoteLimits.pollBaseMs;
  }

  /** Follows the connections: a server that is back has its visible folders listed again. */
  connectionsChanged(snapshots: readonly RemoteConnectionSnapshot[]): void {
    const now = new Map(
      snapshots.map((item) => [item.connection.id, usable.includes(item.state)] as const),
    );
    const ids = new Set([...this.connected.keys(), ...now.keys()]);
    for (const id of ids) {
      const before = this.connected.get(id) ?? false;
      const after = now.get(id) ?? false;
      this.connected.set(id, after);
      if (before === after) {
        continue;
      }
      for (const watch of this.watches.values()) {
        if (watch.connectionID !== id) {
          continue;
        }
        if (after) {
          this.restart(watch);
          this.options.emit({ type: 'folder-changed', path: watch.location });
        }
      }
      this.schedule(id);
    }
  }

  /** Before a connection closes: its polls stop; the subscriptions wait for it to return. */
  quiesce(connectionID: string): void {
    this.connected.set(connectionID, false);
    this.schedule(connectionID);
  }

  /** The folders being polled now, for tests and diagnostics. */
  get polled(): string[] {
    return [...this.watches.values()]
      .filter((watch) => watch.timer !== undefined || watch.running)
      .map((watch) => watch.location);
  }

  close(): void {
    this.closed = true;
    for (const watch of this.watches.values()) {
      this.pause(watch);
    }
    this.watches.clear();
  }
}

/** A folder that can't be listed is a state too: the views hear once when it starts or ends. */
function failureSignature(error: unknown): string | undefined {
  const code = (error as { code?: string }).code;
  if (code === 'ABORT_ERR') {
    return;
  }
  return 'error:' + (code ?? 'unknown');
}

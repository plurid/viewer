import path from 'node:path';
import { lookup } from 'mime-types';
import type { FileEntry } from '../../domain/contracts';
import { identityKind } from '../../domain/files/item-identity';
import type { IdentityKind } from '../../domain/files/item-identity';
import type { RemoteSearchStart } from '../../domain/remote/contracts';
import { remoteTimestamps } from '../../domain/remote/identity';
import { remoteLimits } from '../../domain/remote/limits';
import { parseRemoteLocation, remoteScheme, remoteUTF8Bytes } from '../../domain/remote/location';
import { remoteSearchQuery } from '../../domain/remote/search';
import type { RemoteSearchBatch, RemoteSearchBound } from '../../domain/remote/search';
import { serverTrashPlaces } from '../../domain/remote/trash';
import { matchesQuery, QueryError } from '../../domain/search/query';
import type { FileQuery, QueryEntry } from '../../domain/search/query';
import type { RemoteConnections } from './connections';
import { remoteEntry } from './folders';
import { codeOf, failure, join } from './server';
import type { RemotePrimitive, RemotePrimitiveReply } from './session';
import type { SFTPAttributes } from './sftp/codec';

/** How far one search on a server may go. A window's searches use `remoteSearchBounds`. */
export interface RemoteSearchBounds {
  /** Names looked at. */
  items: number;
  /** Folders listed. */
  folders: number;
  /** Matches kept. */
  results: number;
  /** Levels below the searched folder. */
  depth: number;
  timeMs: number;
  /** Folders listed at once. */
  foldersAtOnce: number;
  /** Matched links asked where they lead. */
  links: number;
}

export const remoteSearchBounds: Readonly<RemoteSearchBounds> = Object.freeze({
  items: remoteLimits.searchVisited,
  folders: remoteLimits.searchFolders,
  results: remoteLimits.searchResults,
  depth: remoteLimits.searchDepth,
  timeMs: remoteLimits.searchTimeoutMs,
  foldersAtOnce: remoteLimits.searchFoldersAtOnce,
  links: remoteLimits.symlinkStatsPerListing,
});

export interface RemoteSearchOptions {
  remote: Pick<RemoteConnections, 'perform' | 'retain'>;
  /** Hears a search's reports, for the window that asked for it and no other. */
  send(owner: number, batch: RemoteSearchBatch): void;
  /** Whether the window that asked is still a file window of the person's. */
  allowed(owner: number): boolean;
  /**
   * The names the person leaves out of folder searches (Settings → Search). A path there is a
   * place on this Mac and names nothing on a server.
   */
  exclusions?(): readonly string[];
  /** Smaller bounds, for tests. */
  bounds?: Partial<RemoteSearchBounds>;
}

/** Why a search ended before it had read every folder it found. */
type EndReason = 'stopped' | 'connection' | 'time' | 'closed';

interface Running {
  id: string;
  owner: number;
  /** The window and plane that asked: their next search ends this one. */
  plane: string;
  connection: string;
  controller: AbortController;
  reason?: EndReason;
  done: Promise<void>;
}

/** A folder to list: its path under the searched folder, and as the server resolves it. */
interface Folder {
  path: string;
  resolved: string;
  depth: number;
  hidden: boolean;
}

/** A folder that can not be read, or an item that is gone: the walk leaves it out and goes on. */
const skippable = (error: unknown) =>
  [
    'ENOENT',
    'ENOTSUP',
    'VIEWER_REMOTE_DENIED',
    'VIEWER_REMOTE_FAILURE',
    'VIEWER_REMOTE_INVALID_LOCATION',
  ].includes(String(codeOf(error)));

const unavailable = () =>
  failure('VIEWER_REMOTE_DISABLED', 'Server connections are not available in this build.');

function answer<Type extends RemotePrimitiveReply['type']>(
  reply: RemotePrimitiveReply,
  type: Type,
): Extract<RemotePrimitiveReply, { type: Type }> {
  if (reply.type !== type) {
    throw failure('VIEWER_REMOTE_PROTOCOL', 'The server answered with something else.');
  }
  return reply as Extract<RemotePrimitiveReply, { type: Type }>;
}

/** What a query looks at in a listed name, as `remoteEntry` would make it, without its identity. */
function queryEntry(
  file: string,
  name: string,
  kind: IdentityKind,
  attributes: SFTPAttributes,
  hidden: boolean,
): QueryEntry {
  const size = attributes.size ?? 0n;
  return {
    name,
    // the path as the server names it: `path:` looks there, not at Viewer's location
    path: file,
    extension: path.posix.extname(name).slice(1).toLowerCase(),
    directory: kind === 'directory',
    hidden,
    kind,
    size: size > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(size),
    modified: attributes.mtime === undefined ? 0 : remoteTimestamps(attributes.mtime).modified,
    created: 0,
    mime: lookup(name) || 'application/octet-stream',
  };
}

/**
 * Searches for names under a server folder, for the person's file windows: a walk over SFTP on
 * the connection's walk lane, so a search never delays a folder's listing. It reads each folder's
 * names and what they say of themselves, matches them as a folder search on this Mac does, and
 * reports what it finds to the window that asked as it goes.
 *
 * A link is a match like any item, and is never walked into. A folder that can not be read is
 * counted and left out; the Trash of the account is left out. The walk stops at the bounds in
 * `remoteLimits` and says which one. It keeps nothing: no index, on the server or on this Mac.
 */
export class RemoteSearch {
  private searches = new Map<string, Running>();
  private bounds: RemoteSearchBounds;
  private closed = false;

  constructor(private options: RemoteSearchOptions) {
    this.bounds = { ...remoteSearchBounds, ...options.bounds };
  }

  /**
   * Starts a search for the window `owner`; the plane's search before it ends. Answers once it
   * runs: a query that does not read, or a server that is not connected, is refused here.
   */
  start(owner: number, request: RemoteSearchStart): void {
    if (this.closed) throw unavailable();
    let query: FileQuery;
    try {
      query = remoteSearchQuery(request.query);
    } catch (error) {
      throw error instanceof QueryError
        ? failure('VIEWER_REMOTE_INVALID_REQUEST', error.message)
        : error;
    }
    const { connectionID, path: root } = parseRemoteLocation(request.root);
    for (const search of this.searches.values()) {
      if ((search.owner === owner && search.plane === request.plane) || search.id === request.id) {
        this.end(search, 'stopped');
      }
    }
    // held as a request holds it, for as long as the search runs
    const release = this.options.remote.retain(connectionID);
    const search: Running = {
      id: request.id,
      owner,
      plane: request.plane,
      connection: connectionID,
      controller: new AbortController(),
      done: Promise.resolve(),
    };
    const timer = setTimeout(() => this.end(search, 'time'), this.bounds.timeMs);
    timer.unref?.();
    this.searches.set(request.id, search);
    let finish: (() => void) | undefined;
    search.done = this.walk(search, root, query, request.showHidden)
      .then((last) => {
        finish = last;
      })
      .finally(() => {
        clearTimeout(timer);
        release();
        if (this.searches.get(search.id) === search) this.searches.delete(search.id);
        // the last report once the search holds nothing: whoever hears it may start another
        finish?.();
      });
    void search.done.catch(() => {});
  }

  /** Stops a search of the window's own; another window's is left alone. */
  stop(owner: number, id: string): void {
    const search = this.searches.get(id);
    if (search?.owner === owner) this.end(search, 'stopped');
  }

  /** A window closed or reloaded: its searches stop, unheard. */
  stopOwner(owner: number): void {
    for (const search of this.searches.values()) {
      if (search.owner === owner) this.end(search, 'stopped');
    }
  }

  /** Before a connection closes: its searches stop, and their folders' handles are closed. */
  async quiesce(connection: string): Promise<void> {
    const ending = [...this.searches.values()].filter((item) => item.connection === connection);
    for (const search of ending) this.end(search, 'connection');
    await Promise.allSettled(ending.map((search) => search.done));
  }

  async close(): Promise<void> {
    this.closed = true;
    const ending = [...this.searches.values()];
    for (const search of ending) this.end(search, 'closed');
    await Promise.allSettled(ending.map((search) => search.done));
  }

  /** The searches running now, for tests and diagnostics. */
  get running(): string[] {
    return [...this.searches.keys()];
  }

  private end(search: Running, reason: EndReason): void {
    search.reason ??= reason;
    search.controller.abort();
  }

  /** Walks until done or stopped, and answers the last report to send, if any is to be sent. */
  private async walk(
    search: Running,
    root: string,
    query: FileQuery,
    showHidden: boolean,
  ): Promise<(() => void) | undefined> {
    const bounds = this.bounds;
    const signal = search.controller.signal;
    const excluded = new Set(
      (this.options.exclusions?.() ?? []).filter((rule) => rule && !rule.startsWith('/')),
    );
    const perform = (request: RemotePrimitive) =>
      this.options.remote.perform(search.connection, 'walk', request, signal);
    let visited = 0;
    let folders = 0;
    let skipped = 0;
    let unreadable = 0;
    let cut = 0;
    let results = 0;
    let links = 0;
    let deeper = false;
    let trash = false;
    let stopped: RemoteSearchBatch['stopped'];
    let error: string | undefined;
    let entries: FileEntry[] = [];
    let reported = Date.now();
    const report = (done: boolean) => {
      if (!this.options.allowed(search.owner)) {
        // the window is no longer one of the person's: it hears nothing more
        this.end(search, 'stopped');
        return;
      }
      const batch: RemoteSearchBatch = {
        id: search.id,
        entries,
        done,
        visited,
        folders,
        skipped,
        unreadable,
        cut,
      };
      if (stopped) batch.stopped = stopped;
      if (deeper) batch.deeper = bounds.depth;
      if (trash) batch.trash = true;
      if (error) batch.error = error;
      entries = [];
      reported = Date.now();
      this.options.send(search.owner, batch);
    };
    const stop = (bound: RemoteSearchBound, value: number) => {
      stopped ??= { bound, value };
      search.controller.abort();
    };
    /**
     * Where a link leads, asked of the server and never walked: a link to a folder matches and
     * opens as a folder, as on this Mac. A link that leads nowhere says so.
     */
    const lead = async (file: string): Promise<{ directory: boolean; error?: string }> => {
      try {
        const reply = answer(await perform({ type: 'stat', path: file, follow: true }), 'stat');
        const { permissions } = reply.attributes;
        return {
          directory: permissions !== undefined && identityKind(permissions) === 'directory',
        };
      } catch (caught) {
        if (signal.aborted || !skippable(caught)) throw caught;
        return {
          directory: false,
          error:
            codeOf(caught) === 'ENOENT'
              ? 'The item this link points to is not there.'
              : String((caught as Error).message || 'The link could not be followed.'),
        };
      }
    };
    // a listed folder's place is emptied: the queue keeps only the folders still to come
    const queue: (Folder | undefined)[] = [];
    let trashRoots = new Set<string>();
    const visit = async (folder: Folder) => {
      let listing: Extract<RemotePrimitiveReply, { type: 'list' }>;
      try {
        listing = answer(await perform({ type: 'list', path: folder.path }), 'list');
      } catch (caught) {
        if (signal.aborted) return;
        if (!skippable(caught)) throw caught;
        skipped++;
        return;
      }
      if (listing.truncated) cut++;
      for (const item of listing.entries) {
        if (signal.aborted) return;
        if (item.kind !== 'entry') {
          if (item.kind === 'error') unreadable++;
          continue;
        }
        const name = item.name;
        const hidden = folder.hidden || name.startsWith('.');
        // a hidden item is not looked at while the plane hides them, nor anything inside it
        if (!showHidden && hidden) continue;
        if (visited >= bounds.items) {
          stop('items', bounds.items);
          return;
        }
        visited++;
        if (excluded.has(name)) continue;
        const file = join(folder.path, name);
        // a name Viewer could not ask the server about again is counted, as a listing counts it
        if (remoteUTF8Bytes(file) > remoteLimits.serverPathBytes) {
          unreadable++;
          continue;
        }
        const kind =
          item.attrs.permissions === undefined ? 'other' : identityKind(item.attrs.permissions);
        const light = queryEntry(file, name, kind, item.attrs, hidden);
        let matched = matchesQuery(query, light);
        // only a link the query could match is asked about: one request each, up to the bound
        let target: Awaited<ReturnType<typeof lead>> | undefined;
        if (
          kind === 'symlink' &&
          links < bounds.links &&
          (matched || matchesQuery(query, { ...light, directory: true }))
        ) {
          links++;
          target = await lead(file);
          if (signal.aborted) return;
          matched = matchesQuery(query, { ...light, directory: target.directory });
        }
        if (matched) {
          if (results >= bounds.results) {
            stop('results', bounds.results);
            return;
          }
          let entry: FileEntry;
          try {
            entry = remoteEntry(remoteScheme + search.connection + file, item.attrs);
          } catch {
            unreadable++;
            continue;
          }
          entry.hidden = hidden;
          if (target) {
            entry.directory = target.directory;
            if (target.error) entry.error = target.error;
          }
          results++;
          entries.push(entry);
        }
        // a link, to a folder or not, is never walked into
        if (kind !== 'directory') continue;
        const resolved = join(folder.resolved, name);
        if (trashRoots.has(resolved)) {
          trash = true;
        } else if (folder.depth >= bounds.depth) {
          deeper = true;
        } else {
          queue.push({ path: file, resolved, depth: folder.depth + 1, hidden });
        }
      }
    };
    let fatal: unknown;
    const running = new Set<Promise<void>>();
    try {
      const home = answer(await perform({ type: 'home' }), 'path').path;
      trashRoots = new Set(serverTrashPlaces(home).map((place) => place.root));
      let resolved: string | undefined;
      try {
        resolved = answer(await perform({ type: 'realpath', path: root }), 'path').path;
      } catch (caught) {
        if (signal.aborted || !skippable(caught)) throw caught;
        folders++;
        skipped++;
      }
      // a folder of a Trash is not searched either, whichever way the plane came to it
      const inTrash = (folder: string) =>
        [...trashRoots].some((place) => folder === place || folder.startsWith(place + '/'));
      if (resolved !== undefined && inTrash(resolved)) trash = true;
      else if (resolved !== undefined)
        queue.push({ path: root, resolved, depth: 0, hidden: false });
      let cursor = 0;
      while (!signal.aborted) {
        while (cursor < queue.length && running.size < bounds.foldersAtOnce && !signal.aborted) {
          if (folders >= bounds.folders) {
            stop('folders', bounds.folders);
            break;
          }
          const folder = queue[cursor]!;
          queue[cursor++] = undefined;
          folders++;
          const work: Promise<void> = visit(folder)
            .catch((caught: unknown) => {
              if (!signal.aborted) {
                fatal ??= caught;
                search.controller.abort();
              }
            })
            .finally(() => running.delete(work));
          running.add(work);
        }
        if (!running.size) break;
        await Promise.race(running);
        if (entries.length >= 64 || Date.now() - reported >= remoteLimits.searchReportMs) {
          if (!signal.aborted) report(false);
        }
      }
    } catch (caught) {
      if (!signal.aborted) fatal = caught;
    }
    // what was in flight ends before the last report, so every folder it opened is closed
    await Promise.allSettled([...running]);
    if (search.reason === 'time') stopped ??= { bound: 'time', value: bounds.timeMs };
    if (search.reason === 'connection') error = 'Connect to this server first.';
    else if (fatal !== undefined && !stopped) {
      error =
        fatal instanceof Error && fatal.message
          ? fatal.message
          : 'The server request failed. Reconnect and try again.';
    }
    return search.reason === 'closed' ? undefined : () => report(true);
  }
}

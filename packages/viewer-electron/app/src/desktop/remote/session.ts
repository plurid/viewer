import type { PauseSwitch } from '@/domain/operations/pause';
import type { RemoteConnection } from '@/domain/remote/connections';
import type { SFTPAttributes, SFTPListingName, SFTPStatVFS } from './sftp/codec';
import { UtilityClient } from '@/desktop/workers/utility-client';
import type { WorkerBackend } from '@/desktop/workers/utility-client';
import type { RemoteLane } from './lanes';

export type { RemoteLane } from './lanes';

export type RemotePrimitive =
  | { type: 'home' }
  | { type: 'list'; path: string }
  | { type: 'stat'; path: string; follow?: boolean }
  | { type: 'realpath'; path: string }
  /**
   * With `version`, the read is refused (`VIEWER_REMOTE_CHANGED`) when the open file's size or
   * time differs from it, before or after its bytes are read: a reader never gets two versions.
   */
  | { type: 'read'; path: string; offset: bigint; length: number; version?: RemoteFileVersion }
  /** Exclusive creation. `sync` asks the server to flush the file before it is closed. */
  | { type: 'write'; path: string; bytes: Uint8Array; permissions?: number; sync?: boolean }
  | { type: 'statvfs'; path: string }
  | { type: 'mkdir'; path: string; permissions: number }
  /** A plain rename that replaces nothing: the only way an item changes place on a server. */
  | { type: 'rename'; path: string; to: string }
  | { type: 'readlink'; path: string }
  /**
   * The bytes of one regular file into a new file at `to`, made by exclusive creation: copied by
   * the server itself where it offers that, otherwise read and written back over the channel. The
   * new file is flushed and takes the permissions and times of the original before it is closed.
   */
  | { type: 'copy'; path: string; to: string }
  /** A new link at `path`. A name that is taken stays as it is. */
  | { type: 'symlink'; path: string; target: string }
  /**
   * A folder's permissions and, when given, its times. Anything but a folder is refused: SETSTAT
   * follows a link, and a file's are set on its handle as it is written.
   */
  | {
      type: 'setstat';
      path: string;
      permissions: number;
      times?: { atime: number; mtime: number };
    }
  /**
   * The bytes of a regular file of this Mac, `from`, into a new file at `path`, made by exclusive
   * creation with permissions 0600, flushed, and given the file's read, write and run permissions
   * and its times before it is closed. `expect` is the file as the main process saw it: another
   * file there now is refused unread, and a file that changes while it is sent fails the request.
   */
  | { type: 'upload'; from: string; path: string; expect: LocalFileVersion }
  /**
   * The bytes of one regular file of the server into a new file `to` on this Mac, made by exclusive
   * creation with permissions 0600 in a folder only this Mac's account can open. `sync` flushes it
   * to the disk before it is closed. A file that changes while it is read fails the request.
   */
  | { type: 'download'; path: string; to: string; sync: boolean }
  /**
   * The bytes of one regular file of another server, `connection`'s `path`, into a new file at `to`
   * on this one, as `copy` writes it: read from one channel and written to the other through this
   * Mac's memory, never its disk.
   */
  | { type: 'relay'; connection: string; path: string; to: string };

/** A regular file of this Mac as the main process saw it before asking for its bytes to be sent. */
export interface LocalFileVersion {
  /** Its device and inode exactly (`itemIdentity`), as an inode number may not fit a number. */
  identity: string;
  size: number;
  /** Milliseconds, as `lstat` gives them. */
  modified: number;
  changed: number;
}

export type RemotePrimitiveReply =
  | { type: 'path'; path: string }
  | { type: 'list'; entries: SFTPListingName[]; truncated: boolean }
  | { type: 'stat'; attributes: SFTPAttributes }
  | { type: 'read'; bytes: Uint8Array }
  | { type: 'write'; bytes: bigint }
  | { type: 'statvfs'; filesystem: SFTPStatVFS }
  | { type: 'done' }
  /** Where a link points; absent when the server's bytes for it are not UTF-8 text. */
  | { type: 'link'; target?: string }
  /** `server` when the server copied the bytes itself and none crossed the connection. */
  | { type: 'copy'; bytes: bigint; server: boolean }
  /** The bytes sent, and for a download what the server said of its file as it was read. */
  | { type: 'upload'; bytes: bigint }
  | { type: 'relay'; bytes: bigint }
  | { type: 'download'; bytes: bigint; attributes: SFTPAttributes };

/** What a server says of a file's version: its size, and the second it last changed. */
export interface RemoteFileVersion {
  size: bigint;
  mtime?: number;
}

/** The bytes a transfer has moved so far, heard while its request is still running. */
export type RemoteProgress = (bytes: number) => void;

export interface RemoteSessionConfiguration {
  connection: RemoteConnection;
  controlPath: string;
  sshExecutable?: string;
}

export type RemoteMethods = {
  configure: { args: [configuration: RemoteSessionConfiguration]; reply: void };
  request: {
    args: [id: string, lane: RemoteLane, request: RemotePrimitive, thumbnail?: boolean];
    reply: RemotePrimitiveReply;
  };
  /** Closes the connection's channels but keeps it configured: the next request reopens them. */
  release: { args: [id: string]; reply: void };
  disconnect: { args: [id: string]; reply: void };
};

export interface RemoteSessionPort {
  configure(configuration: RemoteSessionConfiguration): Promise<void>;
  request(
    id: string,
    lane: RemoteLane,
    request: RemotePrimitive,
    signal?: AbortSignal,
    thumbnail?: boolean,
    progress?: RemoteProgress,
    pause?: PauseSwitch,
  ): Promise<RemotePrimitiveReply>;
  release(id: string): Promise<void>;
  disconnect(id: string): Promise<void>;
  close(): Promise<void>;
}

/** One worker for all connections; idle construction launches no utility process. */
export class RemoteSessions implements RemoteSessionPort {
  private client: UtilityClient<RemoteMethods>;
  private configurations = new Map<string, RemoteSessionConfiguration>();

  /** `lost` hears of a channel that ended on its own, or of the worker itself ending. */
  constructor(worker: string, options: { backend?: WorkerBackend; lost(id: string): void }) {
    this.client = new UtilityClient(worker, {
      name: 'Viewer servers',
      backend: options.backend,
      initialize: async (client) => {
        for (const configuration of this.configurations.values()) {
          await client.post('configure', [configuration]);
        }
      },
      event: (event) => {
        if (
          event.event === 'remote-channel-lost' &&
          typeof event.value === 'string' &&
          this.configurations.has(event.value)
        ) {
          options.lost(event.value);
        }
      },
      stopped: () => {
        for (const id of this.configurations.keys()) {
          options.lost(id);
        }
      },
    });
  }

  async configure(configuration: RemoteSessionConfiguration): Promise<void> {
    this.configurations.set(configuration.connection.id, configuration);
    await this.client.call('configure', [configuration]);
  }

  request(
    id: string,
    lane: RemoteLane,
    request: RemotePrimitive,
    signal?: AbortSignal,
    thumbnail = false,
    progress?: RemoteProgress,
    pause?: PauseSwitch,
  ): Promise<RemotePrimitiveReply> {
    // a transfer has no deadline of its own: it ends once it stops reporting bytes
    const heard = progress
      ? (value: unknown) => {
          if (typeof value === 'number') progress(value);
        }
      : undefined;
    return this.client.call('request', [id, lane, request, thumbnail], signal, heard, pause);
  }

  async release(id: string): Promise<void> {
    if (this.configurations.has(id)) {
      await this.client.call('release', [id]);
    }
  }

  async disconnect(id: string): Promise<void> {
    if (!this.configurations.delete(id)) {
      return;
    }
    await this.client.call('disconnect', [id]);
  }

  async close(): Promise<void> {
    this.configurations.clear();
    await this.client.close();
  }
}

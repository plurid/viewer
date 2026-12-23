import path from 'node:path';
import { clipboard } from 'electron';
import type { DesktopEvent } from '@/domain/contracts';
import { macFiles } from '@/desktop/native/macos-files';
import type { Pasteboard } from '@/desktop/native/pasteboard';
import type { Operations } from '@/desktop/operations/operations';
import { RemoteExecutor } from '@/desktop/operations/remote-executor';
import type { Thumbnails } from '@/desktop/previews/thumbnails';
import type { Terminals } from '@/desktop/terminals/terminals';
import type { WorkerBackend } from '@/desktop/workers/utility-client';
import { cacheFolderName, RemoteCache } from './cache';
import type { RemoteConnectionsOptions } from './connections';
import { remoteConnectionRoot, RemoteConnections } from './connections';
import { RemoteFiles } from './files';
import { RemoteFolderSizes } from './folder-sizes';
import { RemoteFolders } from './folders';
import { RemoteSearch } from './search';
import { ServerClipboard } from './server-clipboard';
import { ServerDrags } from './server-drags';
import { ServerTrash } from './server-trash';
import { RemoteTerminals } from './terminals';
import { RemoteThumbnails } from './thumbnails';
import { helperMounter, WebDAVMounts } from './webdav';

interface ServerPorts {
  dataPath: string;
  worker: string;
  /** Answers ssh's questions through Viewer's own prompt. */
  askpass: string;
  webdavMount: string;
  backend?: WorkerBackend;
  /** A stand-in for `/usr/bin/ssh`, in a test run. */
  sshExecutable?: string;
  prompt: RemoteConnectionsOptions['prompt'];
  operations: Operations;
  terminals: Terminals;
  thumbnails: Thumbnails;
  pasteboard: Pick<Pasteboard, 'writeText'>;
  exclusions(): readonly string[];
  /** Whether a window still takes what it asked of a server: open, answering and the person's. */
  allowed(owner: number): boolean;
  send(owner: number, event: DesktopEvent): void;
  emit(event: DesktopEvent): void;
}

/**
 * Everything Viewer does on servers, over one set of connections. Disconnect quiesces the services
 * in the order they are added here: a server's terminals end before its master connection.
 */
export class ServerServices {
  readonly connections: RemoteConnections;
  /** Server folders for the file views. */
  readonly folders: RemoteFolders;
  readonly files: RemoteFiles;
  /** Copies of server files on this Mac, for the readers that need a file. */
  readonly cache: RemoteCache;
  /** Thumbnails of server pictures. */
  readonly thumbnails: RemoteThumbnails;
  readonly trash: ServerTrash;
  /** Searches for names under server folders, for the person's windows. */
  readonly search: RemoteSearch;
  readonly folderSizes: RemoteFolderSizes;
  /** Terminals on servers, which the desktop's terminals run. */
  readonly terminals: RemoteTerminals;
  /** WebDAV mounts for Connect to Server, for the person's windows. */
  readonly mounts: WebDAVMounts;
  /** Items the person copied on a server, for a paste in any window of theirs. */
  readonly clipboard: ServerClipboard;
  /** The drag of server items going on, held under its token. */
  readonly drags = new ServerDrags();

  constructor(ports: ServerPorts) {
    const remote = new RemoteConnections({
      dataPath: ports.dataPath,
      worker: ports.worker,
      helper: ports.askpass,
      backend: ports.backend,
      sshExecutable: ports.sshExecutable,
      prompt: ports.prompt,
      event: (connections) => {
        this.folders?.connectionsChanged(connections);
        ports.emit({ type: 'remote', connections });
      },
      quiesce: (id) => ports.operations.quiesce(remoteConnectionRoot(id)),
    });
    this.connections = remote;
    this.folders = new RemoteFolders({ remote, emit: ports.emit });
    remote.addQuiescer(async (id) => this.folders.quiesce(id));
    // copies of server files for the readers that need one, in a private folder of Viewer's
    this.cache = new RemoteCache({
      folder: path.join(ports.dataPath, cacheFolderName),
      remote,
      quarantine: (file) => {
        if (process.platform === 'darwin') macFiles().quarantineAttachment(file);
      },
    });
    void this.cache.sweep();
    this.files = new RemoteFiles({ remote, cache: this.cache });
    remote.addQuiescer(async (id) => this.files.quiesce(id));
    remote.addQuiescer((id) => this.cache.quiesce(id));
    this.thumbnails = new RemoteThumbnails({ remote, thumbnails: ports.thumbnails });
    this.trash = new ServerTrash({ remote });
    // what a window asked of a server goes to that window alone, while it is still the person's
    this.search = new RemoteSearch({
      remote,
      send: (owner, batch) => ports.send(owner, { type: 'remote-search', batch }),
      allowed: ports.allowed,
      exclusions: ports.exclusions,
    });
    remote.addQuiescer((id) => this.search.quiesce(id));
    this.folderSizes = new RemoteFolderSizes({
      remote,
      send: (owner, task) => {
        if (ports.allowed(owner)) ports.send(owner, { type: 'folder-size', task });
      },
    });
    remote.addQuiescer((id) => this.folderSizes.quiesce(id));
    this.terminals = new RemoteTerminals({
      remote,
      terminals: ports.terminals,
      sshExecutable: ports.sshExecutable,
    });
    // Disconnect and Quit end a server's terminals before its master
    remote.addQuiescer((id) => this.terminals.quiesce(id));
    this.mounts = new WebDAVMounts({ mounter: helperMounter(ports.webdavMount) });
    ports.operations.useRemote(
      new RemoteExecutor({
        remote,
        trash: this.trash,
        changed: (changed) => this.folders.refresh(changed),
      }),
    );
    this.clipboard = new ServerClipboard({
      writeText: (text) => ports.pasteboard.writeText(text),
      version: () => (process.platform === 'darwin' ? macFiles().clipboardVersion() : undefined),
      readText: async () => clipboard.readText(),
      connection: (id) =>
        remote.snapshot().find((snapshot) => snapshot.connection.id === id)?.connection,
    });
  }

  /** Ends what a window waits for on a server. */
  stopOwner(owner: number): void {
    this.connections.ownerClosed(owner);
    this.folders.stopOwner(owner);
    this.search.stopOwner(owner);
    this.folderSizes.stopOwner(owner);
    this.mounts.stopOwner(owner);
  }
}

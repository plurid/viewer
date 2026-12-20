import {
  parseRemoteLocation,
  remoteLocation,
  remoteName,
  remoteParent,
  remoteScheme,
} from '../../domain/remote/location';
import { isProtectedRemotePath } from '../../domain/remote/protected';
import { holdsServerTrash, serverItemKind, serverTrashProblems } from '../../domain/remote/trash';
import type { ServerTrashReceipt } from '../../domain/remote/trash';
import type { RemoteConnections } from '../remote/connections';
import { Server, codeOf, failure, join, nameOf, parentOf } from '../remote/server';
import type { ServerTrash } from '../remote/server-trash';
import type { SFTPAttributes } from '../remote/sftp/codec';
import type { RemoteRenameStep, RemoteTrashStep, RemoteUndoStep } from './operation-journal';

export interface RemoteExecutorOptions {
  remote: Pick<RemoteConnections, 'perform'>;
  /** The Trash of the account on each server: the one way a job takes an item away. */
  trash: Pick<ServerTrash, 'trash' | 'checkUndo' | 'undo'>;
  /** Folders of a server that a job changed: their views list again at once. */
  changed(folders: readonly string[]): void;
}

/** What one step on a server did, for the job's record and its Undo. */
export interface RemoteChange {
  source: string;
  destination: string;
  step: RemoteUndoStep;
}

/**
 * All a server says of an item over SFTP: its type and permissions, its owner, its size and the
 * second it last changed. A server gives no identity that survives a rename.
 */
type Version = Pick<RemoteRenameStep, 'mode' | 'size' | 'modified' | 'owner' | 'group'>;

function versionOf(attributes: SFTPAttributes): Version {
  return {
    mode: attributes.permissions ?? 0,
    size: Number(attributes.size ?? 0n),
    modified: attributes.mtime ?? 0,
    ...(attributes.uid === undefined ? {} : { owner: attributes.uid }),
    ...(attributes.gid === undefined ? {} : { group: attributes.gid }),
  };
}

/**
 * Whether an item is still the one a job left. A folder's size and time change as items come and
 * go inside it, which does not make it another folder, so only a file's or a link's are compared.
 */
function sameVersion(expected: Version, attributes: SFTPAttributes): boolean {
  const found = versionOf(attributes);
  if (found.mode !== expected.mode) return false;
  if (found.owner !== expected.owner || found.group !== expected.group) return false;
  if (serverItemKind(found.mode) === 'directory') return true;
  return found.size === expected.size && found.modified === expected.modified;
}

const changed = (message: string) => failure('VIEWER_REMOTE_CHANGED', message);

const isTrashStep = (step: RemoteUndoStep): step is RemoteTrashStep => 'trash' in step;

/** A Trash step as the server's Trash reads it: paths on its server, and the item's own name. */
function receiptOf(step: RemoteTrashStep): ServerTrashReceipt {
  const from = parseRemoteLocation(step.from);
  const to = parseRemoteLocation(step.to);
  if (from.connectionID !== to.connectionID)
    throw failure('VIEWER_REMOTE_UNDO', 'This operation cannot be undone.');
  return {
    connection: from.connectionID,
    name: nameOf(to.path),
    source: to.path,
    destination: from.path,
    info: step.trash.info,
    proof: step.trash.proof,
    trashed: step.trash.trashed,
  };
}

/**
 * The steps of a job on a server, for the one operations queue. Each change is a plain rename onto
 * a free name, into the account's Trash when the item is taken away: nothing on a server is
 * replaced or removed here.
 */
export class RemoteExecutor {
  constructor(private options: RemoteExecutorOptions) {}

  /**
   * Gives one item of a server folder another name in that folder. The item is named by its own
   * place: a link is renamed, not what it points to. `intent` hears where the item is going before
   * the server is asked, and answers once that is recorded.
   */
  async rename(
    location: string,
    name: string,
    signal: AbortSignal,
    intent: (destination: string) => Promise<void>,
  ): Promise<RemoteChange> {
    const parsed = parseRemoteLocation(location);
    const server = new Server(this.options.remote, parsed.connectionID, signal);
    const current = nameOf(parsed.path);
    const refuse = (reason: string) =>
      failure('VIEWER_REMOTE_RENAME_REFUSED', `“${current || '/'}” keeps its name. ${reason}`);
    if (!current) throw refuse(serverTrashProblems.protected);
    if (!remoteName.safeParse(name).success)
      throw failure(
        'VIEWER_REMOTE_NAME',
        'Enter a name the server can use: without “/”, and not “.” or “..”.',
      );
    if (name === current) throw failure('VIEWER_REMOTE_NAME', 'Enter a different name.');
    const home = await server.home();
    const folder = await server.realpath(parentOf(parsed.path));
    const source = join(folder, current);
    const target = join(folder, name);
    const at = (file: string) => remoteScheme + parsed.connectionID + file;
    if (!remoteLocation.safeParse(at(target)).success)
      throw refuse('The new name makes its path longer than the server allows.');
    // the home, a system folder, a Trash, or a folder that holds or would hold one
    if (isProtectedRemotePath(source, home) || isProtectedRemotePath(target, home))
      throw refuse(serverTrashProblems.protected);
    if (holdsServerTrash(source, home)) throw refuse(serverTrashProblems.holdsTrash);
    if (holdsServerTrash(target, home)) throw refuse(serverTrashProblems.protected);
    const own = await server.lstat(source);
    if (!own) throw failure('ENOENT', `“${current}” is no longer in its folder on the server.`);
    if (await server.lstat(target))
      throw failure('EEXIST', `Another item is already named “${name}” in this folder.`);
    signal.throwIfAborted();
    await intent(at(target));
    await server.rename(source, target);
    // a rename leaves an item's own size, time and permissions as they were
    const now = (await server.lstat(target).catch(() => undefined)) ?? own;
    this.options.changed([at(folder), remoteParent(location)]);
    return {
      source: at(source),
      destination: at(target),
      step: { from: at(target), to: at(source), ...versionOf(now) },
    };
  }

  /**
   * Moves one item of a server folder to the Trash of the account there. `intent` hears where the
   * item is going before the server is asked to change anything, and answers once that is recorded.
   */
  async trash(
    location: string,
    signal: AbortSignal,
    intent: (destination: string) => Promise<void>,
  ): Promise<RemoteChange> {
    const { connectionID } = parseRemoteLocation(location);
    const at = (file: string) => remoteScheme + connectionID + file;
    const receipt = await this.options.trash.trash(location, signal, (destination) =>
      intent(at(destination)),
    );
    this.options.changed([at(parentOf(receipt.source)), remoteParent(location)]);
    return {
      source: at(receipt.source),
      destination: at(receipt.destination),
      step: {
        from: at(receipt.destination),
        to: at(receipt.source),
        trash: { info: receipt.info, trashed: receipt.trashed, proof: receipt.proof },
      },
    };
  }

  /**
   * What an Undo step finds before it changes anything: `ready` to rename the item back, or `done`
   * when the item is already back under its earlier name, as after an Undo whose answer was lost
   * with the connection. Anything else stands in the way and is said.
   */
  async checkUndo(step: RemoteUndoStep, signal?: AbortSignal): Promise<'ready' | 'done'> {
    if (isTrashStep(step)) return this.options.trash.checkUndo(receiptOf(step), signal);
    const from = parseRemoteLocation(step.from);
    const to = parseRemoteLocation(step.to);
    if (from.connectionID !== to.connectionID)
      throw failure('VIEWER_REMOTE_UNDO', 'This operation cannot be undone.');
    const server = new Server(this.options.remote, from.connectionID, signal);
    const name = nameOf(from.path);
    const earlier = nameOf(to.path);
    const own = await server.lstat(from.path);
    const back = await server.lstat(to.path);
    if (!own && back && sameVersion(step, back)) return 'done';
    if (!own) throw changed(`“${name}” is no longer in its folder on the server.`);
    if (!sameVersion(step, own))
      throw changed(`“${name}” changed on the server after it was renamed, so it keeps this name.`);
    // exact: the folder was resolved when the item was renamed, and must still be that folder
    let folder: string | undefined;
    try {
      folder = await server.realpath(parentOf(to.path));
    } catch (error) {
      if (codeOf(error) !== 'ENOENT') throw error;
    }
    const parent = folder === undefined ? undefined : await server.lstat(folder);
    if (folder !== parentOf(to.path) || serverItemKind(parent?.permissions) !== 'directory')
      throw changed(`The folder “${name}” was renamed in is no longer on the server.`);
    if (isProtectedRemotePath(to.path, await server.home()))
      throw changed(`“${earlier}” is a name Viewer does not give an item there.`);
    if (back)
      throw changed(
        `Another item is now named “${earlier}” in that folder. Rename it, then undo this.`,
      );
    return 'ready';
  }

  /** Renames an item back, after the same checks again. */
  async undo(step: RemoteUndoStep, signal?: AbortSignal): Promise<void> {
    if (isTrashStep(step)) {
      await this.options.trash.undo(receiptOf(step), signal);
      this.options.changed([remoteParent(step.to)]);
      return;
    }
    if ((await this.checkUndo(step, signal)) === 'done') return;
    const from = parseRemoteLocation(step.from);
    const server = new Server(this.options.remote, from.connectionID, signal);
    await server.rename(from.path, parseRemoteLocation(step.to).path);
    this.options.changed([remoteParent(step.from), remoteParent(step.to)]);
  }
}

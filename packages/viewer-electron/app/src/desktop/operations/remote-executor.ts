import { randomBytes } from 'node:crypto';
import { copyName } from '../../domain/files/copy-name';
import { formatBytes } from '../../domain/files/entries';
import { suffixedName } from '../../domain/files/name-length';
import { serverDuplicateProblems, serverDuplicateRefusal } from '../../domain/remote/duplicate';
import { remoteLimits } from '../../domain/remote/limits';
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
import {
  Server,
  codeOf,
  failure,
  join,
  nameOf,
  parentOf,
  readOnlyFlag,
  reasonOf,
} from '../remote/server';
import type { ServerTrash } from '../remote/server-trash';
import type { SFTPAttributes } from '../remote/sftp/codec';
import type {
  RemoteMadeStep,
  RemoteRenameStep,
  RemoteTrashStep,
  RemoteUndoStep,
} from './operation-journal';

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
const isMadeStep = (step: RemoteUndoStep): step is RemoteMadeStep => 'made' in step;

/** A server counts the bytes of a name, as every system but Windows does. */
const serverPlatform = 'linux';

/**
 * The hidden name a copy's bytes are written under until all of them are there. It carries the
 * copy's own name, so a part of a copy that ends in the server's Trash says what it was.
 */
function stagingName(name: string): string {
  const ending = '.viewer-copy-' + randomBytes(6).toString('hex');
  return suffixedName('.' + name, ending, serverPlatform);
}

/**
 * A copy that did not finish, with what became of the part of it the server already held: nothing
 * on a server is removed, so that part is in the Trash of the account there, or still in its folder.
 */
export class RemoteCopyFailure extends Error {
  readonly code: unknown;

  constructor(
    cause: unknown,
    /** Where the part already copied is, when the server holds one. */
    readonly note?: string,
    /** Whether that part is, or may be, still in the folder the copy was made in. */
    readonly kept = false,
  ) {
    super(note ? `${reasonOf(cause)} ${note}` : reasonOf(cause));
    this.code = codeOf(cause);
  }
}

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
 * The steps of a job on a server, for the one operations queue. An item changes place by a plain
 * rename onto a free name, into the account's Trash when it is taken away, and a new item is made
 * under a name nothing has: nothing on a server is replaced or removed here.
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
   * Makes a copy of one file or link of a server folder beside it, named as a copy on this Mac is:
   * "name copy", then "name copy 2". A file's bytes are written under a hidden name, which becomes
   * the copy's name once every byte is on the server and flushed, so no name in the folder is ever
   * part of a file. A link is made again with the place it points to. `intent` hears the copy's
   * name, and the hidden one, before the server is asked to make anything; `progress` hears the
   * bytes copied so far of the file's size.
   */
  async duplicate(
    location: string,
    signal: AbortSignal,
    intent: (destination: string, staging?: string) => Promise<void>,
    progress: (bytes: number, total: number) => void,
  ): Promise<RemoteChange> {
    const parsed = parseRemoteLocation(location);
    const server = new Server(this.options.remote, parsed.connectionID, signal);
    const current = nameOf(parsed.path);
    const refuse = (reason: string) =>
      failure('VIEWER_REMOTE_COPY_REFUSED', serverDuplicateRefusal(current || '/', reason));
    if (!current) throw refuse(serverTrashProblems.protected);
    const home = await server.home();
    const folder = await server.realpath(parentOf(parsed.path));
    const source = join(folder, current);
    const at = (file: string) => remoteScheme + parsed.connectionID + file;
    const own = await server.lstat(source);
    if (!own) throw failure('ENOENT', `“${current}” is no longer in its folder on the server.`);
    const kind = serverItemKind(own.permissions);
    if (kind === 'directory') throw refuse(serverDuplicateProblems.folder);
    if (kind !== 'file' && kind !== 'link') throw refuse(serverDuplicateProblems.other);
    /** The first copy name nothing in the folder has. */
    const free = async (): Promise<string> => {
      for (let index = 1; index <= remoteLimits.copyNameAttempts; index++) {
        const candidate = join(folder, copyName(current, index, false, serverPlatform));
        if (!remoteLocation.safeParse(at(candidate)).success)
          throw refuse(serverDuplicateProblems.path);
        // a Trash, or a name the server or the account keeps for itself
        if (isProtectedRemotePath(candidate, home) || holdsServerTrash(candidate, home))
          throw refuse(serverTrashProblems.protected);
        if (!(await server.lstat(candidate))) return candidate;
      }
      throw refuse(serverDuplicateProblems.names);
    };
    let target = await free();
    const done = (attributes: SFTPAttributes): RemoteChange => {
      this.options.changed([at(folder), remoteParent(location)]);
      return {
        source: at(source),
        destination: at(target),
        step: { made: at(target), ...versionOf(attributes) },
      };
    };
    if (kind === 'link') {
      const points = await server.target(source);
      if (points === undefined) throw refuse(serverDuplicateProblems.linkBytes);
      signal.throwIfAborted();
      await intent(at(target));
      try {
        await server.link(target, points);
      } catch (error) {
        if (codeOf(error) !== 'ENOTSUP') throw error;
        throw refuse(serverDuplicateProblems.links);
      }
      const made = await server.lstat(target);
      if (!made) throw failure('ENOENT', `The server did not keep the copy of “${current}”.`);
      return done(made);
    }
    const size = own.size ?? 0n;
    const disk = await server.filesystem(folder).catch(() => undefined);
    if (disk && (disk.flags & readOnlyFlag) !== 0n) throw refuse(serverTrashProblems.readOnly);
    const room = disk ? disk.availableBlocks * disk.fragmentSize : size;
    if (room < size) {
      const needed = formatBytes(Number(size));
      throw refuse(`It is ${needed} and the server’s disk has ${formatBytes(Number(room))} free.`);
    }
    const staging = join(folder, stagingName(nameOf(target)));
    signal.throwIfAborted();
    await intent(at(target), at(staging));
    /** A step on the hidden file: when it fails, the part of the copy the server holds is put away. */
    const held = async <Result>(step: () => Promise<Result>): Promise<Result> => {
      try {
        return await step();
      } catch (error) {
        throw await this.unfinished(parsed.connectionID, staging, error);
      }
    };
    const staged = await held(async () => {
      await server.copy(source, staging, (bytes) => progress(bytes, Number(size)));
      const written = await server.lstat(staging);
      if (!written || written.size !== size)
        throw failure('VIEWER_REMOTE_FAILURE', 'The server did not keep every byte of the copy.');
      return written;
    });
    // a long copy leaves time for another item to take the name: the copy takes the next one
    for (let attempt = 1; ; attempt++) {
      const named = await held(async () => {
        try {
          await server.rename(staging, target);
          return true;
        } catch (error) {
          const there = await server.lstat(target).catch(() => undefined);
          if (!there) throw error;
          // the server gave the copy its name and the answer never came: it is done
          const left = await server.lstat(staging).catch(() => staged);
          if (!left && sameVersion(versionOf(staged), there)) return true;
          if (attempt >= 3) throw error;
          target = await free();
          return false;
        }
      });
      if (named) break;
      await intent(at(target), at(staging));
    }
    progress(Number(size), Number(size));
    return done(staged);
  }

  /**
   * What becomes of a copy that did not finish. The part of it the server holds is moved to the
   * Trash of the account there, whatever stopped the copy; when it cannot be moved, it stays in
   * its folder and the failure names it.
   */
  private async unfinished(
    connection: string,
    staging: string,
    cause: unknown,
  ): Promise<RemoteCopyFailure> {
    // without the job's signal: a cancelled job still puts its part of a copy away
    const server = new Server(this.options.remote, connection);
    const name = nameOf(staging);
    let held: boolean;
    try {
      held = !!(await server.lstat(staging));
    } catch {
      return new RemoteCopyFailure(
        cause,
        `A part of the copy may be in the folder, named “${name}”.`,
        true,
      );
    }
    if (!held) return new RemoteCopyFailure(cause);
    const location = remoteScheme + connection + staging;
    try {
      await this.options.trash.trash(location);
    } catch (error) {
      return new RemoteCopyFailure(
        cause,
        `The part already copied stays in the folder, named “${name}”. ${reasonOf(error)}`,
        true,
      );
    }
    this.options.changed([remoteParent(location)]);
    return new RemoteCopyFailure(
      cause,
      'The part already copied is in the Trash of your account on the server.',
    );
  }

  /**
   * What undoing a made item finds: `ready` to move it to the Trash, or `done` when it is already
   * where an earlier Undo was putting it there.
   */
  private async checkMade(step: RemoteMadeStep, signal?: AbortSignal): Promise<'ready' | 'done'> {
    const made = parseRemoteLocation(step.made);
    const server = new Server(this.options.remote, made.connectionID, signal);
    const name = nameOf(made.path);
    const own = await server.lstat(made.path);
    if (!own) {
      const earlier = step.undoing ? parseRemoteLocation(step.undoing) : undefined;
      const moved =
        earlier?.connectionID === made.connectionID ? await server.lstat(earlier.path) : undefined;
      if (moved && sameVersion(step, moved)) return 'done';
      throw changed(`“${name}” is no longer in its folder on the server.`);
    }
    if (!sameVersion(step, own))
      throw changed(`“${name}” changed on the server after it was made, so it stays there.`);
    return 'ready';
  }

  /**
   * What an Undo step finds before it changes anything: `ready` to rename the item back, or `done`
   * when the item is already back under its earlier name, as after an Undo whose answer was lost
   * with the connection. Anything else stands in the way and is said.
   */
  async checkUndo(step: RemoteUndoStep, signal?: AbortSignal): Promise<'ready' | 'done'> {
    if (isTrashStep(step)) return this.options.trash.checkUndo(receiptOf(step), signal);
    if (isMadeStep(step)) return this.checkMade(step, signal);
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

  /**
   * Renames an item back, after the same checks again. An item the job made goes to the Trash of
   * the account instead: `intent` hears where in that Trash before the server is asked.
   */
  async undo(
    step: RemoteUndoStep,
    signal?: AbortSignal,
    intent: (destination: string) => Promise<void> = async () => {},
  ): Promise<void> {
    if (isTrashStep(step)) {
      await this.options.trash.undo(receiptOf(step), signal);
      this.options.changed([remoteParent(step.to)]);
      return;
    }
    if (isMadeStep(step)) {
      if ((await this.checkMade(step, signal)) === 'done') return;
      const { connectionID } = parseRemoteLocation(step.made);
      await this.options.trash.trash(step.made, signal, (destination) =>
        intent(remoteScheme + connectionID + destination),
      );
      this.options.changed([remoteParent(step.made)]);
      return;
    }
    if ((await this.checkUndo(step, signal)) === 'done') return;
    const from = parseRemoteLocation(step.from);
    const server = new Server(this.options.remote, from.connectionID, signal);
    await server.rename(from.path, parseRemoteLocation(step.to).path);
    this.options.changed([remoteParent(step.from), remoteParent(step.to)]);
  }
}

import type { PauseSwitch } from '@/domain/operations/pause';
import { randomBytes } from 'node:crypto';
import { copyName } from '@/domain/files/copy-name';
import { formatBytes } from '@/domain/files/entries';
import { suffixedName } from '@/domain/files/name-length';
import {
  serverDuplicateChanged,
  serverDuplicateProblems,
  serverDuplicateRefusal,
} from '@/domain/remote/duplicate';
import { remoteLimits } from '@/domain/remote/limits';
import {
  parseRemoteLocation,
  remoteLocation,
  remoteName,
  remoteParent,
  remoteScheme,
} from '@/domain/remote/location';
import { isProtectedRemotePath } from '@/domain/remote/protected';
import {
  holdsServerTrash,
  proofMatches,
  serverItemKind,
  serverTrashProblems,
} from '@/domain/remote/trash';
import type { ServerTrashReceipt, TrashProof } from '@/domain/remote/trash';
import type { RemoteConnections } from '@/desktop/remote/connections';
import {
  Server,
  codeOf,
  failure,
  join,
  nameOf,
  parentOf,
  readOnlyFlag,
  reasonOf,
} from '@/desktop/remote/server';
import type { ServerTrash } from '@/desktop/remote/server-trash';
import type { SFTPAttributes } from '@/desktop/remote/sftp/codec';
import type {
  RemoteMadeStep,
  RemoteRenameStep,
  RemoteTrashStep,
  RemoteUndoStep,
} from './operation-journal';
import {
  FolderWalkRefusal,
  makeFolderCopy,
  sameItems,
  walkFolder,
  walkMade,
  walkProof,
} from './remote-folder-copy';
import type { FolderWalk } from './remote-folder-copy';
import { previousName, vacatedBefore } from './remote-replace';
import type { RemoteCollision, RemoteSteps } from './remote-replace';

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
  /** Said of a Replace whose Trash could not take the item that had the name: where it stays. */
  kept?: { path: string; message: string };
}

/** Records where an item is going, `from` its place when that is not the job's item. */
type RemoteIntent = (destination: string, staging?: string, from?: string) => Promise<void>;

/**
 * Whether two names may name one item on a disk that does not tell case or Unicode forms apart.
 * The item at such a name may be the item itself, so it is never offered for Replace.
 */
const sameSpelling = (one: string, other: string) =>
  one.normalize('NFC').toLocaleLowerCase('en-US') ===
  other.normalize('NFC').toLocaleLowerCase('en-US');

/**
 * All a server says of an item over SFTP: its type and permissions, its owner, its size and the
 * second it last changed. A server gives no identity that survives a rename.
 */
export type Version = Pick<RemoteRenameStep, 'mode' | 'size' | 'modified' | 'owner' | 'group'>;

export function versionOf(attributes: SFTPAttributes): Version {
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
export function sameVersion(expected: Version, attributes: SFTPAttributes): boolean {
  const found = versionOf(attributes);
  if (found.mode !== expected.mode) return false;
  if (found.owner !== expected.owner || found.group !== expected.group) return false;
  if (serverItemKind(found.mode) === 'directory') return true;
  return found.size === expected.size && found.modified === expected.modified;
}

const changed = (message: string) => failure('VIEWER_REMOTE_CHANGED', message);

/** A copy whose bytes or items are all there under its hidden name, ready to take its own. */
export interface Staged {
  attributes: SFTPAttributes;
  /** What a folder's copy holds, as its Undo checks it. */
  proof?: TrashProof;
}

const isTrashStep = (step: RemoteUndoStep): step is RemoteTrashStep => 'trash' in step;
const isMadeStep = (step: RemoteUndoStep): step is RemoteMadeStep => 'made' in step;

/** A server counts the bytes of a name, as every system but Windows does. */
export const serverPlatform = 'linux';

/**
 * The hidden name a copy's bytes are written under until all of them are there. It carries the
 * copy's own name, so a part of a copy that ends in the server's Trash says what it was.
 */
export function stagingName(name: string): string {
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
  constructor(readonly options: RemoteExecutorOptions) {}

  /**
   * Gives one item of a server folder another name in that folder. The item is named by its own
   * place: a link is renamed, not what it points to. `intent` hears where the item is going before
   * the server is asked, and answers once that is recorded. When another item has the name,
   * `collide` asks the person what to do, as a job of this Mac asks: Skip answers nothing, Keep
   * Both gives the item a free name beside the other one, and Replace puts the other one aside
   * first (`replace`), each step in `steps` as it is taken. Without them a taken name fails.
   */
  async rename(
    location: string,
    name: string,
    signal: AbortSignal,
    intent: RemoteIntent,
    collide?: RemoteCollision,
    steps?: RemoteSteps,
  ): Promise<RemoteChange | undefined> {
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
    let target = join(folder, name);
    const at = (file: string) => remoteScheme + parsed.connectionID + file;
    const tooLong = 'The new name makes its path longer than the server allows.';
    if (!remoteLocation.safeParse(at(target)).success) throw refuse(tooLong);
    // the home, a system folder, a Trash, or a folder that holds or would hold one
    if (isProtectedRemotePath(source, home) || isProtectedRemotePath(target, home))
      throw refuse(serverTrashProblems.protected);
    if (holdsServerTrash(source, home)) throw refuse(serverTrashProblems.holdsTrash);
    if (holdsServerTrash(target, home)) throw refuse(serverTrashProblems.protected);
    const own = await server.lstat(source);
    if (!own) throw failure('ENOENT', `“${current}” is no longer in its folder on the server.`);
    const there = await server.lstat(target);
    let replacing: SFTPAttributes | undefined;
    if (there) {
      // another spelling of the item's own name may be the item itself, on a disk that does not
      // tell them apart: it is never offered for Replace
      if (!collide || !steps || sameSpelling(name, current))
        throw failure('EEXIST', `Another item is already named “${name}” in this folder.`);
      const decision = await collide(at(target), true);
      if (decision === 'skip') return undefined;
      if (decision === 'replace') replacing = there;
      else {
        const directory = serverItemKind(own.permissions) === 'directory';
        target = await this.beside(server, folder, name, directory, home, at, refuse, tooLong);
      }
    }
    signal.throwIfAborted();
    await intent(at(target));
    let kept: RemoteChange['kept'];
    if (replacing) {
      kept = await this.replace(
        parsed.connectionID,
        source,
        own,
        target,
        replacing,
        signal,
        steps!,
        intent,
      );
    } else await server.rename(source, target);
    // a rename leaves an item's own size, time and permissions as they were
    const now = (await server.lstat(target).catch(() => undefined)) ?? own;
    this.options.changed([at(folder), remoteParent(location)]);
    return {
      source: at(source),
      destination: at(target),
      step: { from: at(target), to: at(source), ...versionOf(now) },
      ...(kept ? { kept } : {}),
    };
  }

  /** Keep Both: the first name beside `name` that nothing in the folder has, "notes copy.txt". */
  private async beside(
    server: Server,
    folder: string,
    name: string,
    directory: boolean,
    home: string,
    at: (file: string) => string,
    refuse: (reason: string) => Error,
    tooLong: string,
  ): Promise<string> {
    for (let index = 1; index <= remoteLimits.copyNameAttempts; index++) {
      const candidate = join(folder, copyName(name, index, directory, serverPlatform));
      if (!remoteLocation.safeParse(at(candidate)).success) throw refuse(tooLong);
      if (isProtectedRemotePath(candidate, home) || holdsServerTrash(candidate, home))
        throw refuse(serverTrashProblems.protected);
      if (!(await server.lstat(candidate))) return candidate;
    }
    throw refuse(`Every name Viewer would give it beside “${name}” is taken.`);
  }

  /**
   * Gives `source` the name of `target` for a person's Replace. The item there, still as it was
   * when the person chose (`pinned`), goes to the Trash of the account on the server; when that
   * Trash cannot take it, it stays beside its name under a previous one ("notes (previous).txt")
   * and the answer says so. Only then does `source` take the name, by the guarded rename. The step
   * that puts the item back is in `steps` before the rename is asked, so Undo puts everything back
   * in order: the item that took the name first, then the one it replaced. When `source` cannot
   * take the name, the item that had it goes back at once where it can, and the failure says where
   * it is when it cannot. Anything that publishes an item under a taken name on a server can use
   * it: a staged copy as much as a renamed item.
   */
  async replace(
    connection: string,
    source: string,
    own: SFTPAttributes,
    target: string,
    pinned: SFTPAttributes,
    signal: AbortSignal,
    steps: RemoteSteps,
    intent: RemoteIntent,
  ): Promise<RemoteChange['kept']> {
    const server = new Server(this.options.remote, connection, signal);
    // the item that had the name is set aside whole, also when the job is cancelled meanwhile:
    // cancel then stops at the rename, which puts it back
    const calm = new Server(this.options.remote, connection);
    const at = (file: string) => remoteScheme + connection + file;
    const name = nameOf(target);
    const kept = (reason: string) =>
      failure('VIEWER_REMOTE_REPLACE_REFUSED', `“${name}” was not replaced. ${reason}`);
    const home = await server.home();
    if (isProtectedRemotePath(target, home) || holdsServerTrash(target, home))
      throw kept(serverTrashProblems.protected);
    const now = await server.lstat(target);
    if (now && !sameVersion(versionOf(pinned), now))
      throw changed(`“${name}” changed on the server after Replace was chosen, so it was kept.`);
    signal.throwIfAborted();
    let step: RemoteUndoStep | undefined;
    let previous: RemoteChange['kept'];
    if (now) {
      try {
        const receipt = await this.options.trash.trash(at(target), undefined, (place) =>
          intent(at(place), undefined, at(target)),
        );
        step = {
          from: at(receipt.destination),
          to: at(receipt.source),
          trash: { info: receipt.info, trashed: receipt.trashed, proof: receipt.proof },
        };
      } catch (error) {
        // the Trash there cannot take it: it is kept beside its name, under a previous one
        if (codeOf(error) !== 'VIEWER_REMOTE_TRASH_REFUSED') throw error;
        const directory = serverItemKind(now.permissions) === 'directory';
        const aside = await this.previous(calm, target, directory, home, at, kept);
        await intent(at(aside), undefined, at(target));
        await calm.rename(target, aside);
        const moved = (await calm.lstat(aside).catch(() => undefined)) ?? now;
        step = { from: at(aside), to: at(target), ...versionOf(moved) };
        previous = {
          path: at(aside),
          message: `${reasonOf(error)} “${name}” was kept beside it as “${nameOf(aside)}”.`,
        };
      }
      await steps.add(step);
      this.options.changed([at(parentOf(target))]);
      await intent(at(target));
    }
    try {
      await server.rename(source, target);
    } catch (error) {
      const there = await calm.lstat(target).catch(() => undefined);
      const left = await calm.lstat(source).catch(() => own);
      // the server renamed the item and the answer never came
      if (there && !left && sameVersion(versionOf(own), there)) return previous;
      if (!step) throw error;
      // the name is free again: the item that had it goes back under it
      if (!there && (await this.putBack(step))) {
        await steps.drop(step);
        throw error;
      }
      throw failure(
        String(codeOf(error) ?? 'VIEWER_REMOTE_FAILURE'),
        previous
          ? `${reasonOf(error)} “${name}” stays beside it as “${nameOf(parseRemoteLocation(previous.path).path)}”.`
          : `${reasonOf(error)} “${name}” is in the Trash of your account on the server; Undo puts it back.`,
      );
    }
    return previous;
  }

  /** Where an item a Replace puts aside stays when the Trash cannot take it: a free previous name. */
  private async previous(
    server: Server,
    target: string,
    directory: boolean,
    home: string,
    at: (file: string) => string,
    kept: (reason: string) => Error,
  ): Promise<string> {
    const folder = parentOf(target);
    for (let index = 1; index <= remoteLimits.copyNameAttempts; index++) {
      const candidate = join(folder, previousName(nameOf(target), index, directory));
      if (
        !remoteLocation.safeParse(at(candidate)).success ||
        isProtectedRemotePath(candidate, home)
      )
        break;
      if (!(await server.lstat(candidate))) return candidate;
    }
    throw kept(
      'The Trash of your account on the server cannot take it, and no name beside it is free.',
    );
  }

  /** Puts an item a Replace set aside back under its name, when it can: answers whether it did. */
  private async putBack(step: RemoteUndoStep): Promise<boolean> {
    try {
      await this.undo(step);
      return true;
    } catch {
      return false;
    }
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
   * Makes an empty folder in the server folder at `location`, with the permissions the server gives
   * a new folder. When an item has the name, `collide` asks the person, who can skip it or keep both;
   * nothing is replaced by an empty folder. Its Undo moves it to the Trash while it is still empty.
   */
  async createFolder(
    location: string,
    name: string,
    signal: AbortSignal,
    intent: RemoteIntent,
    collide: RemoteCollision,
  ): Promise<RemoteChange | undefined> {
    const parsed = parseRemoteLocation(location);
    const server = new Server(this.options.remote, parsed.connectionID, signal);
    const refuse = (reason: string) =>
      failure('VIEWER_REMOTE_FOLDER_REFUSED', `“${name}” was not made. ${reason}`);
    const home = await server.home();
    const folder = await server.realpath(parsed.path);
    const at = (file: string) => remoteScheme + parsed.connectionID + file;
    const tooLong = 'Its name makes its path longer than the server allows.';
    let target = join(folder, remoteName.parse(name));
    if (!remoteLocation.safeParse(at(target)).success) throw refuse(tooLong);
    if (isProtectedRemotePath(target, home) || holdsServerTrash(target, home))
      throw refuse(serverTrashProblems.protected);
    if (await server.lstat(target)) {
      if ((await collide(at(target), false)) === 'skip') return undefined;
      target = await this.beside(server, folder, name, true, home, at, refuse, tooLong);
    }
    signal.throwIfAborted();
    await intent(at(target));
    await server.mkdir(target, 0o777);
    const made = await server.lstat(target);
    if (!made) throw failure('ENOENT', `The server did not keep the folder “${nameOf(target)}”.`);
    const proof = walkProof(await walkMade(server, target, made));
    this.options.changed([at(folder), location]);
    return {
      source: at(target),
      destination: at(target),
      step: { made: at(target), ...versionOf(made), proof },
    };
  }

  /**
   * Makes a copy of one item of a server folder beside it, named as a copy on this Mac is: "name
   * copy", then "name copy 2". A file's bytes, or a folder and all it holds, are written under a
   * hidden name, which becomes the copy's name once the copy is whole and flushed, so no name in
   * the folder is ever part of a copy. A link is made again with the place it points to. A folder
   * is walked first, within the limits of a copy on a server, and again once it is copied: a change
   * meanwhile ends the copy. `intent` hears the copy's name, and the hidden one, before the server
   * is asked to make anything; `progress` hears the bytes copied so far of the files' sizes, and
   * for a folder how much of the copy is made.
   */
  async duplicate(
    location: string,
    signal: AbortSignal,
    intent: (destination: string, staging?: string) => Promise<void>,
    progress: (bytes: number, total: number, fraction?: number) => void,
    pause?: PauseSwitch,
  ): Promise<RemoteChange> {
    const parsed = parseRemoteLocation(location);
    const server = new Server(this.options.remote, parsed.connectionID, signal, pause);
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
    if (kind !== 'file' && kind !== 'link' && kind !== 'directory')
      throw refuse(serverDuplicateProblems.other);
    const directory = kind === 'directory';
    // its copy would hold the Trash's items too: the home is such a folder
    if (directory && holdsServerTrash(source, home)) throw refuse(serverTrashProblems.holdsTrash);
    /** The first copy name nothing in the folder has. */
    const free = async (): Promise<string> => {
      for (let index = 1; index <= remoteLimits.copyNameAttempts; index++) {
        const candidate = join(folder, copyName(current, index, directory, serverPlatform));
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
    const done = (attributes: SFTPAttributes, proof?: TrashProof): RemoteChange => {
      this.options.changed([at(folder), remoteParent(location)]);
      return {
        source: at(source),
        destination: at(target),
        step: { made: at(target), ...versionOf(attributes), ...(proof ? { proof } : {}) },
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
    let walk: FolderWalk | undefined;
    if (directory) {
      try {
        walk = await walkFolder(server, source, own);
      } catch (error) {
        if (error instanceof FolderWalkRefusal) throw refuse(error.message);
        throw error;
      }
    }
    const size = walk ? walk.bytes : (own.size ?? 0n);
    const total = Number(size);
    const disk = await server.filesystem(folder).catch(() => undefined);
    if (disk && (disk.flags & readOnlyFlag) !== 0n) throw refuse(serverTrashProblems.readOnly);
    const room = disk ? disk.availableBlocks * disk.fragmentSize : size;
    if (room < size) {
      const needed = formatBytes(total);
      const free = formatBytes(Number(room));
      throw refuse(
        walk
          ? `Its files are ${needed} and the server’s disk has ${free} free.`
          : `It is ${needed} and the server’s disk has ${free} free.`,
      );
    }
    const staging = join(folder, stagingName(nameOf(target)));
    signal.throwIfAborted();
    await intent(at(target), at(staging));
    /** A step on the hidden item: when it fails, the part of the copy the server holds is put away. */
    const held = async <Result>(step: () => Promise<Result>): Promise<Result> => {
      try {
        return await step();
      } catch (error) {
        throw await this.unfinished(parsed.connectionID, staging, error);
      }
    };
    const staged = await held(async (): Promise<Staged> => {
      if (walk)
        return this.copyFolder(server, signal, current, source, own, staging, walk, progress);
      await server.copy(source, staging, (bytes) => progress(bytes, total));
      const written = await server.lstat(staging);
      if (!written || written.size !== size)
        throw failure('VIEWER_REMOTE_FAILURE', 'The server did not keep every byte of the copy.');
      return { attributes: written };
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
          const left = await server.lstat(staging).catch(() => staged.attributes);
          if (!left && (await this.holds(server, target, there, staged))) return true;
          if (attempt >= 3) throw error;
          target = await free();
          return false;
        }
      });
      if (named) break;
      await intent(at(target), at(staging));
    }
    progress(total, total, 1);
    return done(staged.attributes, staged.proof);
  }

  /**
   * A folder's copy in `staging`, checked twice: the original must hold what it held when it was
   * walked, and the copy what the original holds. Answers what the copy is, for its Undo.
   */
  private async copyFolder(
    server: Server,
    signal: AbortSignal,
    name: string,
    source: string,
    own: SFTPAttributes,
    staging: string,
    walk: FolderWalk,
    progress: (bytes: number, total: number, fraction?: number) => void,
  ): Promise<Staged> {
    const total = Number(walk.bytes);
    const items = walk.items.length;
    const originalChanged = () => failure('VIEWER_REMOTE_CHANGED', serverDuplicateChanged(name));
    await makeFolderCopy(server, source, staging, walk, signal, originalChanged, (bytes, made) =>
      progress(Number(bytes), total, total > 0 ? Number(bytes) / total : made / items),
    );
    // what the original holds now: a change while it was copied is a copy of neither version
    const now = await server.lstat(source);
    if (!now || !sameVersion(versionOf(own), now)) throw originalChanged();
    let again: FolderWalk;
    try {
      again = await walkFolder(server, source, now);
    } catch (error) {
      if (error instanceof FolderWalkRefusal) throw originalChanged();
      throw error;
    }
    const original = walkProof(walk);
    if (!proofMatches(original, walkProof(again))) throw originalChanged();
    const written = await server.lstat(staging);
    const kept = written && walkProof(await walkMade(server, staging, written));
    if (!written || !kept || !sameItems(original, kept))
      throw failure('VIEWER_REMOTE_FAILURE', 'The server did not keep every item of the copy.');
    return { attributes: written, proof: kept };
  }

  /**
   * Whether the item at `file` is the one a job made: the same type, owner and permissions, and
   * for a folder everything it held, as `made.proof` lists it.
   */
  async holds(
    server: Server,
    file: string,
    attributes: SFTPAttributes,
    made: Staged | RemoteMadeStep,
  ): Promise<boolean> {
    const version = 'attributes' in made ? versionOf(made.attributes) : made;
    if (!sameVersion(version, attributes)) return false;
    if (!made.proof) return true;
    try {
      return proofMatches(made.proof, walkProof(await walkFolder(server, file, attributes)));
    } catch (error) {
      // more than a copy holds, or an item no copy makes: not what the job made
      if (error instanceof FolderWalkRefusal) return false;
      throw error;
    }
  }

  /**
   * What becomes of a copy that did not finish. The part of it the server holds is moved to the
   * Trash of the account there, whatever stopped the copy; when it cannot be moved, it stays in
   * its folder and the failure names it.
   */
  async unfinished(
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
      if (moved && (await this.holds(server, earlier!.path, moved, step))) return 'done';
      throw changed(`“${name}” is no longer in its folder on the server.`);
    }
    if (!(await this.holds(server, made.path, own, step)))
      throw changed(`“${name}” changed on the server after it was made, so it stays there.`);
    return 'ready';
  }

  /**
   * What an Undo step finds before it changes anything: `ready` to rename the item back, or `done`
   * when the item is already back under its earlier name, as after an Undo whose answer was lost
   * with the connection. Anything else stands in the way and is said.
   */
  async checkUndo(
    step: RemoteUndoStep,
    signal?: AbortSignal,
    /** Set when an earlier step of the same Undo frees the name, as after a Replace. */
    vacated = false,
  ): Promise<'ready' | 'done'> {
    if (isTrashStep(step)) return this.options.trash.checkUndo(receiptOf(step), signal, vacated);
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
    if (back && !vacated)
      throw changed(
        `Another item is now named “${earlier}” in that folder. Rename it, then undo this.`,
      );
    return 'ready';
  }

  /**
   * Checks every step of a job's Undo before any is taken, in the order they are undone: the last
   * first. A name a later step frees, as the item that took it after a Replace goes back, counts
   * as free.
   */
  async checkAll(steps: readonly RemoteUndoStep[], signal?: AbortSignal): Promise<void> {
    for (const [index, step] of steps.entries())
      await this.checkUndo(step, signal, vacatedBefore(steps, index));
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

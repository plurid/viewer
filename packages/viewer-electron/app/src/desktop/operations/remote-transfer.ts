import type { PauseSwitch } from '@/domain/operations/pause';
import { chmod, lutimes, mkdir, symlink, utimes } from 'node:fs/promises';
import path from 'node:path';
import { copyName } from '@/domain/files/copy-name';
import { formatBytes } from '@/domain/files/entries';
import { serverDuplicateProblems } from '@/domain/remote/duplicate';
import { remoteLimits } from '@/domain/remote/limits';
import { parseRemoteLocation, remoteLocation, remoteScheme } from '@/domain/remote/location';
import { isProtectedRemotePath } from '@/domain/remote/protected';
import {
  holdsServerTrash,
  proofMatches,
  serverItemKind,
  serverTrashProblems,
} from '@/domain/remote/trash';
import {
  macNameClash,
  transferChanged,
  transferProblems,
  transferRefusal,
} from '@/domain/remote/transfer';
import type { MacOnlyData } from '@/domain/remote/transfer';
import { fileCoordination } from '@/desktop/files/file-coordination';
import type { FileStats } from '@/desktop/files/stats';
import { itemIdentity } from '@/domain/files/item-identity';
import {
  Server,
  codeOf,
  failure,
  join,
  nameOf,
  parentOf,
  readOnlyFlag,
} from '@/desktop/remote/server';
import type { RemoteProgress } from '@/desktop/remote/session';
import type { SFTPAttributes } from '@/desktop/remote/sftp/codec';
import {
  caseInsensitive,
  decomposed,
  macMode,
  macOnlyData,
  macProof,
  quarantineDownload,
  sameMacWalk,
  walkMac,
} from './mac-items';
import type { MacWalk } from './mac-items';
import { sameVersion, serverPlatform, stagingName, versionOf } from './remote-executor';
import type { RemoteChange, RemoteExecutor, Staged } from './remote-executor';
import {
  FolderWalkRefusal,
  makeFolderCopy,
  sameItems,
  walkFolder,
  walkMade,
  walkProof,
} from './remote-folder-copy';
import type { FolderWalk } from './remote-folder-copy';
import type { RemoteDecision, RemoteSteps } from './remote-replace';

/** What a job tells a transfer, and hears from it, as one item is copied or moved. */
export interface TransferHooks {
  signal: AbortSignal;
  /** Holds the copy where it is while the job is paused. */
  pause?: PauseSwitch;
  /**
   * Records where an item is going, and the hidden name it is made under, before anything is made
   * for it; `from` names another item than the job's, as one a Replace puts aside.
   */
  intent(destination: string, staging?: string, from?: string): Promise<void>;
  /** Asks the person what to do about a name another item has in the folder it goes to. */
  collide(destination: string, replaceable: boolean): Promise<RemoteDecision>;
  /** A job's steps as they are taken, before it ends: a Replace's first one. */
  steps: RemoteSteps;
  /** The bytes this item copies, once they are known. */
  sized(bytes: number): void;
  /** The bytes of this item copied so far. */
  copied(bytes: number): void;
}

/** An item of this Mac as a transfer read it before copying it. */
export interface MacSource {
  path: string;
  name: string;
  walk: MacWalk;
  directory: boolean;
  /** What of it a server does not keep. */
  lost?: MacOnlyData;
}

/** An item of a server as a transfer read it before copying it. */
export interface ServerSource {
  connection: string;
  /** Its path, its folder resolved. */
  path: string;
  location: string;
  name: string;
  own: SFTPAttributes;
  kind: 'file' | 'link' | 'directory';
  /** What a folder holds. */
  walk?: FolderWalk;
  /** Where a link points. */
  target?: string;
  /** The sizes of its files. */
  bytes: bigint;
  server: Server;
}

/** What an item to be made on a server is, for the checks before anything is made. */
interface Placing {
  /** Where it is now, as the job names it. */
  source: string;
  name: string;
  move: boolean;
  directory: boolean;
  bytes: bigint;
  /** The paths of what a folder holds, below it. */
  inside: readonly string[];
  /** The item itself, when it is on the server it goes to: never put inside itself or replaced. */
  own?: { connection: string; path: string };
}

export interface RemoteTransfersOptions {
  /** Checks a place of this Mac may be used. */
  access(files: readonly string[]): Promise<void>;
  /** Marks a file this Mac received as downloaded; by default `com.apple.quarantine`. */
  quarantine?: (file: string) => void;
}

const bytesOf = (text: string) => Buffer.byteLength(text);
const nameIn = (relative: string) => relative.slice(relative.lastIndexOf('/') + 1);

/** SFTP v3 carries whole seconds in 32 bits: a time outside them is left for the server to set. */
function seconds(milliseconds: number): number | undefined {
  const value = Math.floor(milliseconds / 1000);
  return Number.isInteger(value) && value >= 0 && value <= 0xffffffff ? value : undefined;
}

/** A Mac item's permissions, size and times, as a walk of a server folder lists an item. */
function serverAttributes(info: FileStats): SFTPAttributes {
  const atime = seconds(info.atimeMs);
  const mtime = seconds(info.mtimeMs);
  return {
    permissions: info.mode,
    size: BigInt(info.size),
    ...(atime === undefined || mtime === undefined ? {} : { atime, mtime }),
  };
}

/** A server item's times on the item of this Mac made from it; a link's on the link itself. */
async function giveTimes(file: string, attributes: SFTPAttributes, link: boolean): Promise<void> {
  const { atime, mtime } = attributes;
  if (atime === undefined || mtime === undefined) return;
  await (link ? lutimes : utimes)(file, atime, mtime);
}

/**
 * Copies and moves between this Mac and a server, and between servers, for the one operations
 * queue. On a server every copy is made under a hidden name and takes its own once all of it is
 * there and checked, as Duplicate makes one (`RemoteExecutor`); on this Mac the job makes it in a
 * private folder and publishes it. A move puts its original in the Trash of its own side only once
 * its copy is whole. Nothing here removes, replaces or truncates anything on a server.
 */
export class RemoteTransfers {
  private readonly quarantine: (file: string) => void;

  constructor(
    private readonly executor: RemoteExecutor,
    private readonly options: RemoteTransfersOptions,
  ) {
    this.quarantine = options.quarantine ?? quarantineDownload;
  }

  private get remote() {
    return this.executor.options.remote;
  }

  /**
   * An item of this Mac and what it holds, walked within the limits of a copy, and what of it a
   * server would not keep.
   */
  async readMac(file: string, move: boolean): Promise<MacSource> {
    const name = path.basename(file);
    let walk: MacWalk;
    try {
      walk = await walkMac(file);
    } catch (error) {
      if (!(error instanceof FolderWalkRefusal)) throw error;
      throw failure('VIEWER_REMOTE_TRANSFER_REFUSED', transferRefusal(name, move, error.message));
    }
    const lost = await macOnlyData(file, walk);
    const directory = walk.items[0]!.kind === 'directory';
    return { path: file, name, walk, directory, ...(lost ? { lost } : {}) };
  }

  /**
   * An item of a server and what it holds, walked within the limits of a copy. A move's original
   * is refused here when its Trash would refuse it: the home, a system folder, a Trash.
   */
  async readServer(
    location: string,
    move: boolean,
    signal: AbortSignal,
    pause?: PauseSwitch,
  ): Promise<ServerSource> {
    const parsed = parseRemoteLocation(location);
    const server = new Server(this.remote, parsed.connectionID, signal, pause);
    const name = nameOf(parsed.path);
    const refuse = (reason: string) =>
      failure('VIEWER_REMOTE_TRANSFER_REFUSED', transferRefusal(name || '/', move, reason));
    if (!name) throw refuse(serverTrashProblems.protected);
    const home = await server.home();
    const folder = await server.realpath(parentOf(parsed.path));
    const source = join(folder, name);
    const own = await server.lstat(source);
    if (!own) throw failure('ENOENT', `“${name}” is no longer in its folder on the server.`);
    const kind = serverItemKind(own.permissions);
    if (kind !== 'file' && kind !== 'link' && kind !== 'directory')
      throw refuse(transferProblems.other);
    // a copy of it would hold the Trash's items too: the home is such a folder
    if (kind === 'directory' && holdsServerTrash(source, home))
      throw refuse(serverTrashProblems.holdsTrash);
    if (move && isProtectedRemotePath(source, home)) throw refuse(serverTrashProblems.protected);
    const found: ServerSource = {
      connection: parsed.connectionID,
      path: source,
      location: remoteScheme + parsed.connectionID + source,
      name,
      own,
      kind,
      bytes: kind === 'file' ? (own.size ?? 0n) : 0n,
      server,
    };
    if (kind === 'link') {
      found.target = await server.target(source);
      if (found.target === undefined) throw refuse(transferProblems.linkBytes);
    } else if (kind === 'directory') {
      try {
        found.walk = await walkFolder(server, source, own);
      } catch (error) {
        if (error instanceof FolderWalkRefusal) throw refuse(error.message);
        throw error;
      }
      found.bytes = found.walk.bytes;
    }
    return found;
  }

  /**
   * Makes the copy of an item of this Mac in a folder of a server. Its files are read under a
   * read claim, so a file a provider keeps elsewhere is there to read, and sent as they were seen:
   * a file that changes meanwhile ends the copy.
   */
  upload(
    source: MacSource,
    folder: string,
    move: boolean,
    hooks: TransferHooks,
  ): Promise<RemoteChange | undefined> {
    const root = source.walk.items[0]!;
    const changed = () => failure('VIEWER_REMOTE_CHANGED', transferChanged(source.name));
    const placing: Placing = {
      source: source.path,
      name: source.name,
      move,
      directory: source.directory,
      bytes: BigInt(source.walk.bytes),
      inside: source.walk.items.map((item) => item.relative).filter(Boolean),
    };
    return this.place(folder, placing, hooks, async (server, staging) => {
      if (root.kind === 'link') {
        await server.link(staging, root.target!, 'transfer');
        return this.staged(server, staging);
      }
      if (root.kind === 'file') {
        await this.uploadFile(server, source.path, root.info, staging, hooks, changed, (bytes) =>
          hooks.copied(bytes),
        );
        const made = await this.staged(server, staging);
        if (made.attributes.size !== BigInt(root.info.size)) throw changed();
        return made;
      }
      const seen = new Map(
        source.walk.items.map((item) => [path.join(source.path, item.relative), item.info]),
      );
      const walk: FolderWalk = {
        items: source.walk.items.map((item) => ({
          relative: item.relative,
          kind: item.kind,
          attributes: serverAttributes(item.info),
          ...(item.target === undefined ? {} : { target: item.target }),
        })),
        bytes: BigInt(source.walk.bytes),
      };
      await makeFolderCopy(
        server,
        source.path,
        staging,
        walk,
        hooks.signal,
        changed,
        (bytes) => hooks.copied(Number(bytes)),
        (from, to, progress) =>
          this.uploadFile(server, from, seen.get(from)!, to, hooks, changed, progress),
      );
      // what the original holds now: a change while it was copied is a copy of neither version
      const again = await walkMac(source.path).catch(() => undefined);
      if (!again || !sameMacWalk(source.walk, again)) throw changed();
      const written = await server.lstat(staging, 'transfer');
      const kept = written && walkProof(await walkMade(server, staging, written));
      if (!written || !kept || !sameItems(macProof(source.walk), decomposed(kept)))
        throw failure('VIEWER_REMOTE_FAILURE', 'The server did not keep every item of the copy.');
      return { attributes: written, proof: kept };
    });
  }

  /**
   * One file of this Mac to the server, under a read claim, as it was seen in the walk: a file
   * that changed since is the item's change, which `changed` says.
   */
  private uploadFile(
    server: Server,
    file: string,
    info: FileStats,
    to: string,
    hooks: TransferHooks,
    changed: () => Error,
    progress: RemoteProgress,
  ): Promise<bigint> {
    return fileCoordination.run(
      [{ path: file, mode: 'read' }],
      async (signal) => {
        signal?.throwIfAborted();
        const actual = fileCoordination.path(file);
        await this.options.access([actual]);
        const letGo = fileCoordination.letGo();
        if (hooks.pause?.paused) await letGo();
        const unheard = hooks.pause?.listen((paused) => {
          if (paused) void letGo().catch(() => undefined);
        });
        // as the worker reads its own stat of the file: exactly, whatever the disk
        const expect = {
          identity: itemIdentity(info),
          size: info.size,
          modified: info.mtimeMs,
          changed: info.ctimeMs,
        };
        try {
          return await server.upload(actual, to, expect, progress);
        } catch (error) {
          if (codeOf(error) === 'VIEWER_REMOTE_CHANGED') throw changed();
          throw error;
        } finally {
          unheard?.();
        }
      },
      hooks.signal,
    );
  }

  /** What the server says of an item it made under its hidden name. */
  private async staged(server: Server, staging: string): Promise<Staged> {
    const made = await server.lstat(staging, 'transfer');
    if (!made) throw failure('ENOENT', 'The server did not keep the copy.');
    return { attributes: made };
  }

  /**
   * Makes the copy of an item of one server in a folder of another, through this Mac's memory:
   * each file is read from one connection and written to the other, never to this Mac's disk.
   */
  relay(
    source: ServerSource,
    folder: string,
    move: boolean,
    hooks: TransferHooks,
  ): Promise<RemoteChange | undefined> {
    return this.copyServerItem(
      source,
      folder,
      move,
      hooks,
      (server) => (from, to, progress) => server.relay(source.connection, from, to, progress),
    );
  }

  /** Makes the copy of an item of a server in another of its folders, by the server itself. */
  copyWithin(
    source: ServerSource,
    folder: string,
    move: boolean,
    hooks: TransferHooks,
  ): Promise<RemoteChange | undefined> {
    return this.copyServerItem(
      source,
      folder,
      move,
      hooks,
      (server) => (from, to, progress) => server.copy(from, to, progress),
    );
  }

  private copyServerItem(
    source: ServerSource,
    folder: string,
    move: boolean,
    hooks: TransferHooks,
    copier: (
      server: Server,
    ) => (from: string, to: string, progress: RemoteProgress) => Promise<bigint>,
  ): Promise<RemoteChange | undefined> {
    const changed = () => failure('VIEWER_REMOTE_CHANGED', transferChanged(source.name));
    const placing: Placing = {
      source: source.location,
      name: source.name,
      move,
      directory: source.kind === 'directory',
      bytes: source.bytes,
      inside: source.walk?.items.map((item) => item.relative).filter(Boolean) ?? [],
      own: { connection: source.connection, path: source.path },
    };
    return this.place(folder, placing, hooks, async (server, staging) => {
      const copyBytes = copier(server);
      // a file that is gone, is no longer a file, or changed while it was read is the item's change
      const copy = async (from: string, to: string, progress: RemoteProgress) => {
        try {
          return await copyBytes(from, to, progress);
        } catch (error) {
          const code = codeOf(error);
          if (code === 'VIEWER_REMOTE_NOT_FILE' || code === 'VIEWER_REMOTE_CHANGED')
            throw changed();
          throw error;
        }
      };
      if (source.kind === 'link') {
        await server.link(staging, source.target!, 'transfer');
        return this.staged(server, staging);
      }
      if (source.kind === 'file') {
        const bytes = await copy(source.path, staging, (done) => hooks.copied(done));
        const made = await this.staged(server, staging);
        if (bytes !== source.bytes || made.attributes.size !== bytes) throw changed();
        return made;
      }
      await makeFolderCopy(
        server,
        source.path,
        staging,
        source.walk!,
        hooks.signal,
        changed,
        (bytes) => hooks.copied(Number(bytes)),
        copy,
      );
      return this.checkServerFolder(source, server, staging, changed);
    });
  }

  /**
   * A server folder's copy, checked twice: the original must hold what it held when it was walked,
   * and the copy what the original holds. Answers what the copy is, for its Undo.
   */
  private async checkServerFolder(
    source: ServerSource,
    server: Server,
    staging: string,
    changed: () => Error,
  ): Promise<Staged> {
    const now = await source.server.lstat(source.path);
    if (!now || !sameVersion(versionOf(source.own), now)) throw changed();
    let again: FolderWalk;
    try {
      again = await walkFolder(source.server, source.path, now);
    } catch (error) {
      if (error instanceof FolderWalkRefusal) throw changed();
      throw error;
    }
    const original = walkProof(source.walk!);
    if (!proofMatches(original, walkProof(again))) throw changed();
    const written = await server.lstat(staging, 'transfer');
    const kept = written && walkProof(await walkMade(server, staging, written));
    if (!written || !kept || !sameItems(original, kept))
      throw failure('VIEWER_REMOTE_FAILURE', 'The server did not keep every item of the copy.');
    return { attributes: written, proof: kept };
  }

  /**
   * Places an item on a server: in `folder`, under its own name or the one the person chose when
   * another item has it. Everything a server would refuse is refused first, before anything is
   * made: a name or a path longer than it takes, a read-only disk, too little room. The item is
   * made under a hidden name by `make` and takes its own by a guarded rename, or by `replace` for a
   * person's Replace. A copy that does not finish goes to the Trash of the account there, or stays
   * and is named. Answers nothing when the person skips it.
   */
  private async place(
    folderLocation: string,
    placing: Placing,
    hooks: TransferHooks,
    make: (server: Server, staging: string) => Promise<Staged>,
  ): Promise<RemoteChange | undefined> {
    const parsed = parseRemoteLocation(folderLocation);
    const connection = parsed.connectionID;
    const { signal } = hooks;
    const server = new Server(this.remote, connection, signal, hooks.pause);
    const at = (file: string) => remoteScheme + connection + file;
    const refuse = (reason: string) =>
      failure(
        'VIEWER_REMOTE_TRANSFER_REFUSED',
        transferRefusal(placing.name, placing.move, reason),
      );
    const home = await server.home();
    const folder = await server.realpath(parsed.path);
    if (serverItemKind((await server.lstat(folder))?.permissions) !== 'directory')
      throw failure('ENOENT', 'The folder it goes to is no longer on the server.');
    const disk = await server.filesystem(folder).catch(() => undefined);
    if (disk && (disk.flags & readOnlyFlag) !== 0n) throw refuse(transferProblems.readOnly);
    const nameMax = Math.min(
      disk?.nameMax ? Number(disk.nameMax) : 255,
      remoteLimits.serverNameBytes,
    );
    if (bytesOf(placing.name) > nameMax) throw refuse(transferProblems.serverName(nameMax));
    let longest = 0;
    for (const relative of placing.inside) {
      if (bytesOf(nameIn(relative)) > nameMax)
        throw refuse(transferProblems.serverNameInside(relative));
      longest = Math.max(longest, bytesOf(relative));
    }
    /** Whether an item at `file` fits the server's paths with everything it holds. */
    const fits = (file: string) =>
      bytesOf(nameOf(file)) <= nameMax &&
      bytesOf(file) + (longest ? longest + 1 : 0) <= remoteLimits.serverPathBytes &&
      remoteLocation.safeParse(at(file)).success;
    let target = join(folder, placing.name);
    // under its own name, and under the hidden one it is made under
    if (!fits(target) || !fits(join(folder, stagingName(placing.name))))
      throw refuse(transferProblems.serverPath);
    if (isProtectedRemotePath(target, home) || holdsServerTrash(target, home))
      throw refuse(serverTrashProblems.protected);
    const own = placing.own?.connection === connection ? placing.own.path : undefined;
    if (own && (folder === own || folder.startsWith(own + '/')))
      throw refuse(transferProblems.into);
    const free = async (): Promise<string> => {
      for (let index = 1; index <= remoteLimits.copyNameAttempts; index++) {
        const candidate = join(
          folder,
          copyName(placing.name, index, placing.directory, serverPlatform),
        );
        if (!fits(candidate)) throw refuse(transferProblems.serverPath);
        if (isProtectedRemotePath(candidate, home) || holdsServerTrash(candidate, home))
          throw refuse(serverTrashProblems.protected);
        if (!(await server.lstat(candidate))) return candidate;
      }
      throw refuse(serverDuplicateProblems.names);
    };
    let pinned: SFTPAttributes | undefined;
    /** What the person chose about the item at `target`: answers whether to skip this one. */
    const decide = async (existing: SFTPAttributes): Promise<boolean> => {
      // a copy into its own folder is made beside it, as on this Mac
      if (own === target) {
        target = await free();
        return false;
      }
      // a folder that holds the item stays where it is
      const replaceable = !(own && own.startsWith(target + '/'));
      const decision = await hooks.collide(at(target), replaceable);
      if (decision === 'skip') return true;
      if (decision === 'keep-both') target = await free();
      else pinned = existing;
      return false;
    };
    const existing = await server.lstat(target);
    if (existing && (await decide(existing))) return undefined;
    if (disk) {
      const room = disk.availableBlocks * disk.fragmentSize;
      if (room < placing.bytes)
        throw refuse(
          transferProblems.room(formatBytes(Number(placing.bytes)), formatBytes(Number(room))),
        );
    }
    const staging = join(folder, stagingName(nameOf(target)));
    signal.throwIfAborted();
    await hooks.intent(at(target), at(staging));
    /** A step on the hidden item: when it fails, the part of the copy the server holds is put away. */
    const held = async <Result>(step: () => Promise<Result>): Promise<Result> => {
      try {
        return await step();
      } catch (error) {
        throw await this.executor.unfinished(connection, staging, error);
      }
    };
    const staged = await held(() => make(server, staging));
    let kept: RemoteChange['kept'];
    for (let attempt = 1; ; attempt++) {
      if (pinned) {
        const replacing = pinned;
        kept = await held(() =>
          this.executor.replace(
            connection,
            staging,
            staged.attributes,
            target,
            replacing,
            signal,
            hooks.steps,
            hooks.intent,
          ),
        );
        break;
      }
      const taken = await held(async (): Promise<SFTPAttributes | undefined> => {
        try {
          await server.rename(staging, target);
          return undefined;
        } catch (error) {
          const there = await server.lstat(target).catch(() => undefined);
          if (!there) throw error;
          // the server gave the copy its name and the answer never came: it is done
          const left = await server.lstat(staging).catch(() => staged.attributes);
          if (!left && (await this.executor.holds(server, target, there, staged))) return undefined;
          if (attempt >= 3) throw error;
          return there;
        }
      });
      if (!taken) break;
      // another item took the name while the copy was made: the person is asked about it
      if (await held(() => decide(taken))) {
        const away = await this.executor.unfinished(
          connection,
          staging,
          failure('VIEWER_REMOTE_SKIPPED', 'It was skipped once it was copied.'),
        );
        if (away.kept) throw away;
        return undefined;
      }
      await hooks.intent(at(target), at(staging));
    }
    this.executor.options.changed([at(folder)]);
    return {
      source: placing.source,
      destination: at(target),
      step: {
        made: at(target),
        ...versionOf(staged.attributes),
        ...(staged.proof ? { proof: staged.proof } : {}),
      },
      ...(kept ? { kept } : {}),
    };
  }

  /**
   * Refuses, before anything is made, a server item this Mac's disk could not hold as it is: a name
   * longer than it takes, a path longer than macOS allows, or two names in one folder that the
   * disk would give one item, by case on a disk that does not tell case apart, or by Unicode form.
   */
  async checkMacNames(source: ServerSource, destination: string, move: boolean): Promise<void> {
    const refuse = (reason: string) =>
      failure('VIEWER_REMOTE_TRANSFER_REFUSED', transferRefusal(source.name, move, reason));
    // APFS and HFS+ count a name's UTF-16 code units, where a server counts its bytes
    if (path.basename(destination).length > remoteLimits.macNameUnits)
      throw refuse(transferProblems.macName);
    const inside = source.walk?.items.map((item) => item.relative).filter(Boolean) ?? [];
    let longest = 0;
    for (const relative of inside) {
      if (nameIn(relative).length > remoteLimits.macNameUnits)
        throw refuse(transferProblems.macNameInside(relative));
      longest = Math.max(longest, bytesOf(relative));
    }
    // under its own name, and in the private folder it is made in: `privateStage`'s names
    const staged = path.join(path.dirname(destination), '.viewer-transfer-XXXXXX', 'item');
    for (const base of [destination, staged])
      if (bytesOf(base) + (longest ? longest + 1 : 0) > remoteLimits.macPathBytes)
        throw refuse(transferProblems.macPath);
    if (!inside.length) return;
    const clash = macNameClash(inside, await caseInsensitive(path.dirname(destination)));
    if (clash) throw refuse(transferProblems.sameName(...clash));
  }

  /**
   * Makes the copy of a server item at `staging`, a new place of this Mac in a folder only its
   * account can open. Each file is written by exclusive creation, flushed when `sync`, marked as
   * downloaded, then given the server file's times and its read, write and run permissions as far
   * as this Mac's account gives them. Links are made as links, pointing where they point, wherever
   * that is. A folder's items take their final names inside it at once; its folders get their
   * permissions and times once what they hold is there, the folder's own once it has its name
   * (`finishFolder`). A folder is walked again once it is copied: a change meanwhile ends the copy.
   */
  async download(
    source: ServerSource,
    staging: string,
    sync: boolean,
    hooks: TransferHooks,
  ): Promise<void> {
    const changed = () => failure('VIEWER_REMOTE_CHANGED', transferChanged(source.name));
    if (source.kind === 'link') {
      await symlink(source.target!, staging);
      await giveTimes(staging, source.own, true);
      return;
    }
    if (source.kind === 'file') {
      await this.downloadFile(
        source.server,
        source.path,
        staging,
        source.own,
        sync,
        0n,
        hooks,
        source.name,
      );
      return;
    }
    const walk = source.walk!;
    await mkdir(staging, { mode: 0o700 });
    let done = 0n;
    for (const item of walk.items) {
      if (!item.relative) continue;
      hooks.signal.throwIfAborted();
      const place = path.join(staging, item.relative);
      if (item.kind === 'directory') {
        await mkdir(place, { mode: 0o700 });
      } else if (item.kind === 'link') {
        await symlink(item.target!, place);
        await giveTimes(place, item.attributes, true);
      } else {
        const from = join(source.path, item.relative);
        done += await this.downloadFile(
          source.server,
          from,
          place,
          item.attributes,
          sync,
          done,
          hooks,
          source.name,
        );
      }
    }
    // backwards, so every folder comes after all it holds
    for (const item of walk.items.toReversed()) {
      if (item.kind !== 'directory' || !item.relative) continue;
      hooks.signal.throwIfAborted();
      const place = path.join(staging, item.relative);
      await chmod(place, macMode(item.attributes.permissions, 0o755));
      await giveTimes(place, item.attributes, false);
    }
    const now = await source.server.lstat(source.path);
    if (!now || !sameVersion(versionOf(source.own), now)) throw changed();
    let again: FolderWalk;
    try {
      again = await walkFolder(source.server, source.path, now);
    } catch (error) {
      if (error instanceof FolderWalkRefusal) throw changed();
      throw error;
    }
    const original = walkProof(walk);
    if (!proofMatches(original, walkProof(again))) throw changed();
    let made: MacWalk | undefined;
    try {
      made = await walkMac(staging);
    } catch (error) {
      if (!(error instanceof FolderWalkRefusal)) throw error;
    }
    if (!made || !sameItems(decomposed(original), macProof(made)))
      throw failure('VIEWER_REMOTE_FAILURE', 'This Mac did not keep every item of the copy.');
  }

  /** One server file into a new file of this Mac: answers its bytes. */
  private async downloadFile(
    server: Server,
    from: string,
    to: string,
    expected: SFTPAttributes,
    sync: boolean,
    before: bigint,
    hooks: TransferHooks,
    /** The name of the item the job copies, which a change inside it is said of. */
    item: string,
  ): Promise<bigint> {
    const name = nameOf(from);
    let reply: Awaited<ReturnType<Server['download']>>;
    try {
      reply = await server.download(from, to, sync, (bytes) =>
        hooks.copied(Number(before) + bytes),
      );
    } catch (error) {
      const code = codeOf(error);
      if (code === 'VIEWER_REMOTE_NOT_FILE' || code === 'VIEWER_REMOTE_CHANGED')
        throw failure('VIEWER_REMOTE_CHANGED', transferChanged(item));
      throw error;
    }
    const { bytes, attributes } = reply;
    if (bytes !== (expected.size ?? 0n) || attributes.mtime !== expected.mtime)
      throw failure('VIEWER_REMOTE_CHANGED', transferChanged(item));
    try {
      this.quarantine(to);
    } catch {
      throw failure(
        'VIEWER_REMOTE_QUARANTINE',
        `“${name}” could not be marked as downloaded, so its copy was not kept.`,
      );
    }
    await chmod(to, macMode(attributes.permissions, 0o644));
    await giveTimes(to, attributes, false);
    return bytes;
  }

  /** A downloaded folder's own permissions and times, given once it has its name. */
  async finishFolder(source: ServerSource, destination: string): Promise<void> {
    if (source.kind !== 'directory') return;
    await chmod(destination, macMode(source.own.permissions, 0o755));
    await giveTimes(destination, source.own, false);
  }

  /**
   * Moves an item to another folder of its server. On one disk of the server it is renamed there,
   * by the guarded rename; between disks, where a rename cannot take it, answers `copy`, and the
   * job copies it and puts the original in the Trash. A server that does not say which disk a
   * folder is on is taken to have two.
   */
  async moveWithin(
    location: string,
    folderLocation: string,
    hooks: TransferHooks,
  ): Promise<RemoteChange | 'copy' | undefined> {
    const parsed = parseRemoteLocation(location);
    const connection = parsed.connectionID;
    const { signal } = hooks;
    const server = new Server(this.remote, connection, signal);
    const at = (file: string) => remoteScheme + connection + file;
    const name = nameOf(parsed.path);
    const refuse = (reason: string) =>
      failure('VIEWER_REMOTE_TRANSFER_REFUSED', transferRefusal(name || '/', true, reason));
    if (!name) throw refuse(serverTrashProblems.protected);
    const home = await server.home();
    const from = join(await server.realpath(parentOf(parsed.path)), name);
    const own = await server.lstat(from);
    if (!own) throw failure('ENOENT', `“${name}” is no longer in its folder on the server.`);
    if (isProtectedRemotePath(from, home)) throw refuse(serverTrashProblems.protected);
    if (holdsServerTrash(from, home)) throw refuse(serverTrashProblems.holdsTrash);
    const folder = await server.realpath(parseRemoteLocation(folderLocation).path);
    if (folder === parentOf(from)) throw refuse(transferProblems.here);
    if (folder === from || folder.startsWith(from + '/')) throw refuse(transferProblems.into);
    const [here, there] = await Promise.all(
      [parentOf(from), folder].map((file) => server.filesystem(file).catch(() => undefined)),
    );
    if (!here || !there || !here.filesystemID || here.filesystemID !== there.filesystemID)
      return 'copy';
    if ((there.flags & readOnlyFlag) !== 0n) throw refuse(transferProblems.readOnly);
    const directory = serverItemKind(own.permissions) === 'directory';
    let target = join(folder, name);
    const fits = (file: string) => remoteLocation.safeParse(at(file)).success;
    if (!fits(target)) throw refuse(transferProblems.serverPath);
    if (isProtectedRemotePath(target, home) || holdsServerTrash(target, home))
      throw refuse(serverTrashProblems.protected);
    let replacing: SFTPAttributes | undefined;
    const existing = await server.lstat(target);
    if (existing) {
      // a folder that holds the item stays where it is
      const decision = await hooks.collide(at(target), !from.startsWith(target + '/'));
      if (decision === 'skip') return undefined;
      if (decision === 'replace') replacing = existing;
      else {
        let found: string | undefined;
        for (let index = 1; !found && index <= remoteLimits.copyNameAttempts; index++) {
          const candidate = join(folder, copyName(name, index, directory, serverPlatform));
          if (!fits(candidate)) throw refuse(transferProblems.serverPath);
          if (!(await server.lstat(candidate))) found = candidate;
        }
        if (!found) throw refuse(serverDuplicateProblems.names);
        target = found;
      }
    }
    signal.throwIfAborted();
    await hooks.intent(at(target));
    let kept: RemoteChange['kept'];
    if (replacing) {
      kept = await this.executor.replace(
        connection,
        from,
        own,
        target,
        replacing,
        signal,
        hooks.steps,
        hooks.intent,
      );
    } else await server.rename(from, target);
    // a rename leaves an item's own size, time and permissions as they were
    const now = (await server.lstat(target).catch(() => undefined)) ?? own;
    this.executor.options.changed([at(folder), at(parentOf(from))]);
    return {
      source: at(from),
      destination: at(target),
      step: { from: at(target), to: at(from), ...versionOf(now) },
      ...(kept ? { kept } : {}),
    };
  }

  /**
   * A move's original, once its copy is whole, to the Trash of the account on its server: still
   * the item that was copied, or it stays.
   */
  async trashOriginal(source: ServerSource, hooks: TransferHooks): Promise<RemoteChange> {
    const now = await source.server.lstat(source.path);
    if (!now || !sameVersion(versionOf(source.own), now))
      throw failure(
        'VIEWER_REMOTE_CHANGED',
        `“${source.name}” changed on the server after it was copied.`,
      );
    return this.executor.trash(source.location, hooks.signal, (destination) =>
      hooks.intent(destination, undefined, source.location),
    );
  }

  /** A move's original of this Mac is still what was copied: the same items, unchanged. */
  async checkMac(source: MacSource): Promise<void> {
    const again = await walkMac(source.path).catch(() => undefined);
    if (!again || !sameMacWalk(source.walk, again))
      throw failure('VIEWER_REMOTE_CHANGED', `“${source.name}” changed after it was copied.`);
  }
}

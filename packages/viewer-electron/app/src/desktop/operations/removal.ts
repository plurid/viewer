import { lstat } from '@/desktop/files/stats';
import type { FileStats } from '@/desktop/files/stats';
import { itemIdentity, nativeItemIdentity, sameDevice } from '@/domain/files/item-identity';
import type { MomentIdentity } from '@/domain/files/item-identity';
import { agentOperation, requirePersonForRemoval } from './actor';
import { lstat as itemStat, readdir, realpath, rm, rmdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import type {
  NativeRenameContainer,
  NativeRenameRecovery,
  NativeRenameReservation,
  TrashReceipt,
} from '@/desktop/native/macos-files';
import { errorMessage } from '@/domain/errors';
import { isCopyName } from '@/domain/remote/copies';
import { containsPath } from '@/desktop/files/containment';

type ReservationTrash = (file: string) => Promise<TrashReceipt>;

const identity = itemIdentity;

async function ownedContainer(container: NativeRenameContainer): Promise<boolean> {
  if (!/^\.viewer-rename-[a-f0-9]{32}$/.test(path.basename(container.path))) return false;
  const info = await lstat(container.path);
  return (
    info.isDirectory() &&
    !info.isSymbolicLink() &&
    identity(info) === nativeItemIdentity(container.identity)
  );
}

async function ownedReservation(
  entry: NativeRenameReservation,
  containers: readonly NativeRenameContainer[],
): Promise<boolean> {
  const container = containers.find((item) => item.path === path.dirname(entry.path));
  if (!container || !(await ownedContainer(container))) return false;
  const info = await lstat(entry.path);
  if (identity(info) !== nativeItemIdentity(entry.identity) || info.isSymbolicLink()) return false;
  return entry.directory
    ? info.isDirectory() && (await readdir(entry.path)).length === 0
    : info.isFile() && info.size === 0 && info.nlink === 1;
}

/** Recovery paths are private claims, never final names. Foreign or changed entries stay out of
 * the Trash; permanent-removal helpers below are deliberately unavailable to this path. */
export async function disposeRenameRecovery(
  recovery: NativeRenameRecovery,
  trash: ReservationTrash,
): Promise<string[]> {
  const notes: string[] = [];
  const dispose = async (file: string): Promise<void> => {
    if (
      agentOperation() ||
      process.env.VIEWER_TEST_NO_REMOVAL === '1' ||
      process.env.VIEWER_TEST_PRESERVE === '1'
    ) {
      notes.push(`An empty Viewer reservation was kept at ${file}.`);
      return;
    }
    try {
      const receipt = await trash(file);
      const remaining = await lstat(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return undefined;
      });
      notes.push(
        remaining
          ? `An empty Viewer reservation was kept at ${file}.`
          : `An empty Viewer reservation was moved to the Trash at ${receipt.path}.`,
      );
    } catch (error) {
      notes.push(`An empty Viewer reservation was kept at ${file}: ${errorMessage(error)}`);
    }
  };
  for (const entry of recovery.entries) {
    if (entry.kind === 'restored') {
      notes.push(`The other item was restored at ${entry.path}.`);
      continue;
    }
    if (entry.kind === 'kept') {
      notes.push(`An item was kept at ${entry.path}.`);
      continue;
    }
    try {
      if (await ownedReservation(entry, recovery.containers)) await dispose(entry.path);
      else notes.push(`The recovery item changed and was kept at ${entry.path}.`);
    } catch (error) {
      notes.push(`The recovery item was kept at ${entry.path}: ${errorMessage(error)}`);
    }
  }
  for (const container of recovery.containers) {
    try {
      if (!(await ownedContainer(container))) {
        notes.push(`The recovery folder changed and was kept at ${container.path}.`);
      } else if ((await readdir(container.path)).length === 0) {
        await dispose(container.path);
      } else if (!recovery.entries.some((entry) => path.dirname(entry.path) === container.path)) {
        notes.push(`Recovery content was kept at ${container.path}.`);
      }
    } catch (error) {
      notes.push(`The recovery folder was kept at ${container.path}: ${errorMessage(error)}`);
    }
  }
  return notes;
}

function ignoreMissing(error: NodeJS.ErrnoException): void {
  if (error.code !== 'ENOENT') throw error;
}

/** These helpers are for private housekeeping and the person's own file transactions.
 * Agents can remove items only through a separately reviewed native Trash request. */
export function assertDirectRemovalAllowed(file: string): void {
  requirePersonForRemoval();
  if (process.env.VIEWER_TEST_NO_REMOVAL !== '1') return;
  throw Object.assign(new Error('Validation must preserve this filesystem entry: ' + file), {
    code: 'TEST_REMOVAL_BLOCKED',
  });
}

/** A temporary file this process created exclusively and has finished with, such
 * as an atomic-write source after a failed rename. Directories are refused. */
export async function discardOwnTemporaryFile(file: string): Promise<void> {
  // Atomic publication usually consumed this path already. Retaining a leftover temporary
  // file must not turn an otherwise successful write into a validation failure.
  if (
    agentOperation() ||
    process.env.VIEWER_TEST_NO_REMOVAL === '1' ||
    process.env.VIEWER_TEST_PRESERVE === '1'
  )
    return;
  await unlink(file).catch(ignoreMissing);
}

/** An empty directory. Fails instead of removing any contents. */
export async function removeEmptyDirectory(directory: string): Promise<void> {
  assertDirectRemovalAllowed(directory);
  await rmdir(directory);
}

/** A file whose identity the caller has just verified: an output this process
 * created exclusively, or a fully copied and re-verified move source. */
export async function unlinkVerified(file: string): Promise<void> {
  assertDirectRemovalAllowed(file);
  await unlink(file);
}

function assertPrivateData(privateRoot: string, entry: string): void {
  const relative = path.relative(path.resolve(privateRoot), path.resolve(entry));
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative))
    throw new Error(outsidePrivateData);
}
const outsidePrivateData = 'Only private application data can be removed without the Trash.';

/** Whether `entry` is really there: a link among its parent folders could lead out. */
async function privateParent(privateRoot: string, entry: string): Promise<boolean> {
  try {
    const [root, parent] = await Promise.all([
      realpath(privateRoot),
      realpath(path.dirname(entry)),
    ]);
    if (!containsPath(root, parent)) throw new Error(outsidePrivateData);
    return true;
  } catch (error) {
    ignoreMissing(error as NodeJS.ErrnoException);
    return false;
  }
}

/** Refuses a folder with another disk mounted anywhere inside it. */
async function assertOneDisk(folder: string, root: FileStats): Promise<void> {
  for (const item of await readdir(folder, { withFileTypes: true })) {
    if (!item.isDirectory()) continue;
    const inside = path.join(folder, item.name);
    if (!sameDevice(await lstat(inside), root))
      throw new Error('Another disk is mounted in Viewer’s private data. It was left alone.');
    await assertOneDisk(inside, root);
  }
}

/** An entry inside the application's private data directory, such as a removed
 * checkpoint copy or workflow receipt. Paths outside that directory are refused, also when a
 * linked folder leads there; a link itself is removed, never what it points to. */
export async function removePrivateData(privateRoot: string, entry: string): Promise<void> {
  assertPrivateData(privateRoot, entry);
  assertDirectRemovalAllowed(entry);
  if (!(await privateParent(privateRoot, entry))) return;
  const info = await lstat(entry).catch(ignoreMissing);
  if (!info) return;
  if (!info.isDirectory()) {
    await unlink(entry).catch(ignoreMissing);
    return;
  }
  await assertOneDisk(entry, info);
  await rm(entry, { recursive: true, force: true });
}

/** The folder Viewer made for one of its sockets. It can only go empty, so a preserved test run
 * lets it go too: there is nothing in it to preserve. */
export async function removeSocketDirectory(directory: string): Promise<void> {
  requirePersonForRemoval();
  await rmdir(directory);
}

/** One file inside the application's private data directory, such as a terminal
 * launcher that never ran. A folder or a path outside that directory is refused. */
export async function removePrivateFile(privateRoot: string, file: string): Promise<void> {
  assertPrivateData(privateRoot, file);
  assertDirectRemovalAllowed(file);
  if (await privateParent(privateRoot, file)) await unlink(file);
}

/** Why a copy of a server file was left where it is. */
const copyKept = (reason: string) =>
  Object.assign(new Error(reason), { code: 'VIEWER_REMOTE_CACHE_KEPT' });

/**
 * A copy of a server file in Viewer's private preview cache (AGENTS.md, 2026-12-21), and nothing
 * else: `RemoteCache` calls it through `unlinkCopy` in `src/desktop/remote/cache.ts` only. Before
 * the one unlink it looks again, without following a link: `folder` is a real folder of this
 * account's with mode 0700; `name` is a copy's name, directly in it; the item is a regular file,
 * not a link, this account's, and, for a copy of this session, the very file the cache created
 * (`recorded`, its device and inode). Anything else is left where it is. No folder, no link, no
 * other name, no recursion, no shell.
 */
export async function unlinkCacheCopy(
  folder: string,
  name: string,
  recorded?: MomentIdentity,
): Promise<void> {
  if (path.basename(name) !== name || !isCopyName(name)) throw copyKept('Not a copy’s name.');
  const uid = BigInt(process.getuid?.() ?? -1);
  const directory = await itemStat(folder, { bigint: true });
  if (
    directory.isSymbolicLink() ||
    !directory.isDirectory() ||
    directory.uid !== uid ||
    (directory.mode & 0o777n) !== 0o700n
  )
    throw copyKept('Not the cache folder.');
  const file = path.join(folder, name);
  if (path.dirname(file) !== folder) throw copyKept('Not directly in the cache folder.');
  const info = await itemStat(file, { bigint: true });
  if (info.isSymbolicLink() || !info.isFile()) throw copyKept('Not a regular file.');
  if (info.uid !== uid) throw copyKept('Another account’s file.');
  if (recorded && itemIdentity(info) !== recorded)
    throw copyKept('Not the file the cache created.');
  assertDirectRemovalAllowed(file);
  await unlink(file);
}

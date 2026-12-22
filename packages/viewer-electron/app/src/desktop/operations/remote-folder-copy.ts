import { serverDuplicateProblems } from '@/domain/remote/duplicate';
import { remoteLimits } from '@/domain/remote/limits';
import { serverItemKind } from '@/domain/remote/trash';
import type { TrashProof, TrashProofEntry } from '@/domain/remote/trash';
import type { Server } from '@/desktop/remote/server';
import { codeOf, failure } from '@/desktop/remote/server';
import type { SFTPAttributes } from '@/desktop/remote/sftp/codec';

/** One item of a folder on a server, as a walk of the folder found it. */
export interface WalkedItem {
  /** Its path below the folder, names joined by `/`; empty for the folder itself. */
  relative: string;
  kind: 'directory' | 'file' | 'link';
  attributes: SFTPAttributes;
  /** Where a link points. */
  target?: string;
}

/** A folder and everything in it, each item after the folder that holds it. */
export interface FolderWalk {
  items: WalkedItem[];
  /** The sizes of its files, added up. */
  bytes: bigint;
}

/** Why a folder is not copied: what it holds is more, or other, than a copy on a server takes. */
export class FolderWalkRefusal extends Error {}

const below = (folder: string, relative: string) => (relative ? `${folder}/${relative}` : folder);

/**
 * Everything a folder of a server holds, on the walk lane, within the limits of a copy: at most
 * `copyFolderItems` items, the folder included, and folders at most `copyFolderDepth` deep. Links
 * are read, never followed. An item that is neither a file, a link nor a folder, or a name that is
 * not text, ends the walk, since a copy without it would not be the folder.
 */
export async function walkFolder(
  server: Server,
  root: string,
  own: SFTPAttributes,
): Promise<FolderWalk> {
  const items: WalkedItem[] = [{ relative: '', kind: 'directory', attributes: own }];
  let bytes = 0n;
  // a folder at a time, in the order they were found, so every item comes after its folder and a
  // folder's items are in name order
  const folders: { relative: string; depth: number }[] = [{ relative: '', depth: 0 }];
  for (let next = 0; next < folders.length; next++) {
    const { relative, depth } = folders[next]!;
    const listing = await server.list(below(root, relative), 'walk');
    if (listing.truncated) throw new FolderWalkRefusal(serverDuplicateProblems.items);
    const named = [];
    for (const entry of listing.entries) {
      if (entry.kind === 'error') throw new FolderWalkRefusal(serverDuplicateProblems.unreadable);
      if (entry.kind === 'entry') named.push(entry);
    }
    named.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of named) {
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      const kind = serverItemKind(entry.attrs.permissions);
      if (items.length >= remoteLimits.copyFolderItems)
        throw new FolderWalkRefusal(serverDuplicateProblems.items);
      if (kind === 'directory') {
        if (depth + 1 > remoteLimits.copyFolderDepth)
          throw new FolderWalkRefusal(serverDuplicateProblems.depth);
        folders.push({ relative: path, depth: depth + 1 });
        items.push({ relative: path, kind, attributes: entry.attrs });
      } else if (kind === 'file') {
        bytes += entry.attrs.size ?? 0n;
        items.push({ relative: path, kind, attributes: entry.attrs });
      } else if (kind === 'link') {
        const target = await server.target(below(root, path));
        if (target === undefined)
          throw new FolderWalkRefusal(serverDuplicateProblems.linkInside(path));
        items.push({ relative: path, kind, attributes: entry.attrs, target });
      } else {
        throw new FolderWalkRefusal(serverDuplicateProblems.otherInside(path));
      }
    }
  }
  return { items, bytes };
}

/** What a walk found, as a proof of the server's Trash keeps it: the form Undo compares. */
export function walkProof(walk: FolderWalk): TrashProof {
  const entries = walk.items.map((item): TrashProofEntry => {
    const { permissions, mtime, size } = item.attributes;
    return {
      path: item.relative,
      kind: item.kind,
      ...(permissions === undefined ? {} : { permissions }),
      ...(mtime === undefined ? {} : { mtime }),
      ...(item.kind === 'file' && size !== undefined ? { size: String(size) } : {}),
      ...(item.target === undefined ? {} : { target: item.target }),
    };
  });
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { entries, complete: true };
}

/**
 * Whether a copy holds what its original held: the same names, kinds, file sizes and link targets.
 * Permissions and times are left out: a copy has the original's read, write and run permissions
 * and no others, and a link takes the time it was made.
 */
export function sameItems(original: TrashProof, copy: TrashProof): boolean {
  if (original.entries.length !== copy.entries.length) return false;
  return original.entries.every((entry, index) => {
    const other = copy.entries[index]!;
    return (
      other.path === entry.path &&
      other.kind === entry.kind &&
      other.size === entry.size &&
      other.target === entry.target
    );
  });
}

/**
 * A file's bytes from `from`, a place of the folder copied, into the new file `to` on the server,
 * with the original's permissions and times. Answers the bytes copied.
 */
export type FileCopy = (
  from: string,
  to: string,
  progress: (bytes: number) => void,
) => Promise<bigint>;

/**
 * Makes the items of a walked folder in `staging`, a new folder only the account can open, made
 * here with permissions 0700. Inside it every item takes its final name at once: folders, files by
 * the worker's `copy` and links made again with the same target. Each folder is given its
 * permissions and times once what it holds is there, since adding an item changes a folder's time;
 * `staging` is last, so it stays the account's alone until the copy is whole. On the transfer lane,
 * so a listing never waits behind a copy. `progress` hears the bytes copied so far and the items
 * made. A file that changed or went since the walk ends the copy.
 */
export async function makeFolderCopy(
  server: Server,
  source: string,
  staging: string,
  walk: FolderWalk,
  signal: AbortSignal,
  changed: () => Error,
  progress: (bytes: bigint, items: number) => void,
  /** How a file's bytes get to its place: by default the server copies them itself. */
  copy: FileCopy = (from, to, done) => server.copy(from, to, done),
): Promise<void> {
  await server.mkdir(staging, 0o700, 'transfer');
  let copied = 0n;
  let made = 1;
  progress(copied, made);
  for (const item of walk.items) {
    if (!item.relative) continue;
    signal.throwIfAborted();
    const place = below(staging, item.relative);
    if (item.kind === 'directory') {
      await server.mkdir(place, 0o700, 'transfer');
    } else if (item.kind === 'link') {
      await server.link(place, item.target!, 'transfer');
    } else {
      const before = copied;
      let bytes: bigint;
      try {
        bytes = await copy(below(source, item.relative), place, (done) =>
          progress(before + BigInt(done), made),
        );
      } catch (error) {
        // gone, or no longer a regular file
        if (codeOf(error) === 'ENOENT' || codeOf(error) === 'VIEWER_REMOTE_NOT_FILE')
          throw changed();
        throw error;
      }
      if (bytes !== (item.attributes.size ?? 0n)) throw changed();
      copied += bytes;
    }
    made++;
    progress(copied, made);
  }
  // backwards, so every folder comes after all it holds and `staging` itself is last
  for (const item of walk.items.toReversed()) {
    if (item.kind !== 'directory') continue;
    signal.throwIfAborted();
    const { permissions, atime, mtime } = item.attributes;
    const times = atime === undefined || mtime === undefined ? undefined : { atime, mtime };
    // the read, write and run permissions, as a file's copy has: not setuid, setgid or sticky
    await server.setFolder(
      below(staging, item.relative),
      (permissions ?? 0o700) & 0o777,
      times,
      'transfer',
    );
  }
}

/** A walk of a copy that should hold what was made: one that cannot be walked is not whole. */
export async function walkMade(
  server: Server,
  root: string,
  own: SFTPAttributes,
): Promise<FolderWalk> {
  try {
    return await walkFolder(server, root, own);
  } catch (error) {
    if (!(error instanceof FolderWalkRefusal)) throw error;
    throw failure('VIEWER_REMOTE_FAILURE', 'The server did not keep every item of the copy.');
  }
}

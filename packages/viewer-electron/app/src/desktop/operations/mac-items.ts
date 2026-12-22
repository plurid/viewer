import { readdir, readlink } from 'node:fs/promises';
import path from 'node:path';
import { remoteLimits } from '@/domain/remote/limits';
import { transferProblems } from '@/domain/remote/transfer';
import type { MacOnlyData } from '@/domain/remote/transfer';
import type { TrashProof, TrashProofEntry } from '@/domain/remote/trash';
import { sameDevice } from '@/domain/files/item-identity';
import { sameItem } from '@/desktop/files/item-identity';
import { lstat } from '@/desktop/files/stats';
import type { FileStats } from '@/desktop/files/stats';
import { macFiles } from '@/desktop/native/macos-files';
import { FolderWalkRefusal } from './remote-folder-copy';

/** One item of a folder of this Mac, as a walk of it found it. */
export interface MacItem {
  /** Its path below the folder, names joined by `/`; empty for the folder itself. */
  relative: string;
  kind: 'directory' | 'file' | 'link';
  info: FileStats;
  /** Where a link points. */
  target?: string;
}

/** An item of this Mac and, for a folder, everything in it, each item after its folder. */
export interface MacWalk {
  items: MacItem[];
  /** The sizes of its files, added up. */
  bytes: number;
}

const kindOf = (info: FileStats): MacItem['kind'] | undefined =>
  info.isDirectory()
    ? 'directory'
    : info.isFile()
      ? 'file'
      : info.isSymbolicLink()
        ? 'link'
        : undefined;

const below = (root: string, relative: string) => (relative ? path.join(root, relative) : root);

/**
 * An item of this Mac and everything in it, within the limits of a copy to a server: at most
 * `copyFolderItems` items and folders at most `copyFolderDepth` deep. Links are read, never
 * followed. A pipe, a socket or a device ends the walk, since a copy without it would not be the
 * folder, and a server could not hold it.
 */
export async function walkMac(root: string): Promise<MacWalk> {
  const own = await lstat(root);
  const kind = kindOf(own);
  if (!kind) throw new FolderWalkRefusal(transferProblems.other);
  const first: MacItem = { relative: '', kind, info: own };
  if (kind === 'link') first.target = await readlink(root);
  const items: MacItem[] = [first];
  let bytes = kind === 'file' ? own.size : 0;
  if (kind !== 'directory') return { items, bytes };
  const folders: { relative: string; depth: number }[] = [{ relative: '', depth: 0 }];
  for (let next = 0; next < folders.length; next++) {
    const { relative, depth } = folders[next]!;
    const names = (await readdir(below(root, relative))).sort();
    for (const name of names) {
      const inner = relative ? `${relative}/${name}` : name;
      if (items.length >= remoteLimits.copyFolderItems)
        throw new FolderWalkRefusal(transferProblems.items);
      const info = await lstat(below(root, inner));
      const found = kindOf(info);
      if (!found) throw new FolderWalkRefusal(transferProblems.otherInside(inner));
      const item: MacItem = { relative: inner, kind: found, info };
      if (found === 'directory') {
        if (depth + 1 > remoteLimits.copyFolderDepth)
          throw new FolderWalkRefusal(transferProblems.depth);
        folders.push({ relative: inner, depth: depth + 1 });
      } else if (found === 'file') bytes += info.size;
      else item.target = await readlink(below(root, inner));
      items.push(item);
    }
  }
  return { items, bytes };
}

/**
 * Whether a second walk found what the first one did: the same items, each the same one on disk,
 * unchanged since. A copy made while the original changed is a copy of neither version.
 */
export function sameMacWalk(first: MacWalk, again: MacWalk): boolean {
  if (first.items.length !== again.items.length) return false;
  return first.items.every((item, index) => {
    const other = again.items[index]!;
    return (
      other.relative === item.relative &&
      other.kind === item.kind &&
      other.target === item.target &&
      sameItem(other.info, item.info) &&
      other.info.mode === item.info.mode &&
      (item.kind === 'directory' ||
        (other.info.size === item.info.size &&
          other.info.mtimeMs === item.info.mtimeMs &&
          other.info.ctimeMs === item.info.ctimeMs))
    );
  });
}

/**
 * What a walk of this Mac holds, in the form a server copy's walk is compared in: names, kinds,
 * file sizes and link targets. A Mac disk gives a name back in the form it keeps, and HFS+ keeps
 * the decomposed one, so names are compared decomposed.
 */
export function macProof(walk: MacWalk): TrashProof {
  const entries = walk.items.map((item): TrashProofEntry => ({
    path: item.relative.normalize('NFD'),
    kind: item.kind,
    ...(item.kind === 'file' ? { size: String(item.info.size) } : {}),
    ...(item.target === undefined ? {} : { target: item.target }),
  }));
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { entries, complete: true };
}

/** A proof whose names are decomposed, to compare with what a disk of this Mac gives back. */
export function decomposed(proof: TrashProof): TrashProof {
  const entries = proof.entries.map((entry) => ({ ...entry, path: entry.path.normalize('NFD') }));
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { ...proof, entries };
}

/** Whether a file of this Mac has a resource fork with anything in it. */
async function hasFork(file: string): Promise<boolean> {
  try {
    return (await lstat(path.join(file, '..namedfork', 'rsrc'))).size > 0;
  } catch {
    return false;
  }
}

/** The names of a folder's items that have Finder tags; none where the folder cannot say. */
async function tagged(folder: string): Promise<Set<string>> {
  if (process.platform !== 'darwin') return new Set();
  try {
    const items = (await macFiles().folderTags?.(folder)) ?? [];
    return new Set(items.filter((item) => item.length > 1).map((item) => item[0]!));
  } catch {
    return new Set();
  }
}

/**
 * What of an item of this Mac, and of what it holds, a server does not keep: Finder tags and
 * resource forks, which carry what a person put there. Nothing when it has none.
 */
export async function macOnlyData(root: string, walk: MacWalk): Promise<MacOnlyData | undefined> {
  const lost: MacOnlyData = { items: 0, tags: false, forks: false };
  const folders = new Map<string, Set<string>>();
  for (const item of walk.items) {
    const file = below(root, item.relative);
    const folder = path.dirname(file);
    let names = folders.get(folder);
    if (!names) folders.set(folder, (names = await tagged(folder)));
    const tags = names.has(path.basename(file));
    const fork = item.kind === 'file' && (await hasFork(file));
    if (!tags && !fork) continue;
    lost.items++;
    lost.tags ||= tags;
    lost.forks ||= fork;
  }
  return lost.items ? lost : undefined;
}

/**
 * Whether the disk that holds `folder` tells names apart by case, found by asking for a name in it
 * in other case: the same item answers on a disk that does not. Where no name can be asked, it is
 * taken not to, as most Mac disks do not, so two names it would merge are refused, never merged.
 */
export async function caseInsensitive(folder: string): Promise<boolean> {
  const letters = (name: string) =>
    name.toLocaleUpperCase('en-US') !== name.toLocaleLowerCase('en-US');
  const other = (name: string) => {
    const upper = name.toLocaleUpperCase('en-US');
    return upper !== name ? upper : name.toLocaleLowerCase('en-US');
  };
  const own = await lstat(folder);
  let probe = (await readdir(folder)).find(letters);
  let place = folder;
  if (probe === undefined) {
    // the folder's own name, when its parent is on the same disk and answers for it
    const parent = path.dirname(folder);
    if (parent === folder || !letters(path.basename(folder))) return true;
    if (!sameDevice(await lstat(parent), own)) return true;
    probe = path.basename(folder);
    place = parent;
  }
  const item = await lstat(path.join(place, probe));
  const asked = await lstat(path.join(place, other(probe))).catch(() => undefined);
  return !!asked && sameItem(item, asked);
}

let umask: number | undefined;

/**
 * The permissions an item of this Mac gets from a server's: its read, write and run permissions,
 * never setuid, setgid or sticky, and never more than this Mac's account gives what it makes.
 */
export function macMode(permissions: number | undefined, fallback: number): number {
  umask ??= process.umask();
  return (permissions ?? fallback) & 0o777 & ~umask;
}

/**
 * Marks a file this Mac received as downloaded, as a browser or Mail does (`com.apple.quarantine`),
 * so macOS checks it before it first opens. A file that cannot be marked is not kept.
 */
export function quarantineDownload(file: string): void {
  if (process.platform !== 'darwin') return;
  macFiles().quarantineAttachment(file);
}

import { tr } from '@/domain/language/text';
import { z } from 'zod';
import { remoteLimits } from './limits';
import { remoteUTF8Bytes } from './location';

/**
 * A server's Trash: the freedesktop home Trash, a folder with `files` and `info` inside, where a
 * removed item is renamed and a record beside it says where it came from. Viewer has no other way
 * to remove anything on a server.
 */
export interface ServerTrashPlace {
  root: string;
  files: string;
  info: string;
  /** The folder that must already exist for Viewer to make the Trash in it. */
  parent: string;
}

/** Where a server's Trash may be, in the order tried. */
export function serverTrashPlaces(home: string): ServerTrashPlace[] {
  const base = home === '/' ? '' : home;
  const place = (parent: string, name: string): ServerTrashPlace => ({
    root: `${parent}/${name}`,
    files: `${parent}/${name}/files`,
    info: `${parent}/${name}/info`,
    parent: parent || '/',
  });
  return [place(`${base}/.local/share`, 'Trash'), place(base, '.viewer-trash')];
}

/**
 * Whether a folder is, or holds, one of the Trash places of the account: moving it would put the
 * Trash inside itself. `folder` is a resolved server path.
 */
export function holdsServerTrash(folder: string, home: string): boolean {
  const under = folder === '/' ? '/' : folder + '/';
  return serverTrashPlaces(home).some(
    (place) => place.root === folder || place.root.startsWith(under),
  );
}

/** The mode Viewer makes a Trash folder with, and the one a Trash root must have. */
export const serverTrashMode = 0o700;

const kindBits = 0o170000;
export type ServerItemKind = 'directory' | 'file' | 'link' | 'other';
export function serverItemKind(permissions: number | undefined): ServerItemKind | undefined {
  if (permissions === undefined) return undefined;
  const kind = permissions & kindBits;
  if (kind === 0o040000) return 'directory';
  if (kind === 0o100000) return 'file';
  if (kind === 0o120000) return 'link';
  return 'other';
}

/** What LSTAT says of a folder that is, or holds, a server's Trash. */
export interface ServerFolderFacts {
  permissions?: number;
  uid?: number;
}

/**
 * Whether a Trash folder is one only the account can change: a real folder of the account's own,
 * closed to its group and to everyone else for writing, and for a Trash root closed to them
 * altogether.
 */
export function safeTrashFolder(
  facts: ServerFolderFacts,
  account: number | undefined,
  root: boolean,
): boolean {
  if (serverItemKind(facts.permissions) !== 'directory') return false;
  if (account === undefined || facts.uid !== account) return false;
  const mode = facts.permissions! & 0o777;
  return root ? mode === serverTrashMode : (mode & 0o022) === 0;
}

export const serverTrashProblems = {
  protected: 'The server or your account there needs this folder.',
  holdsTrash: 'This folder holds the Trash of your account on the server.',
  unsafe:
    'The Trash folder of your account on the server is a link, belongs to another account or is open to other accounts.',
  otherDisk: 'This item is on another disk of the server than the Trash of your account there.',
  unknownDisk: 'The server does not say which disk its folders are on.',
  readOnly: 'The server’s disk is read-only.',
  full: 'The server’s disk is full.',
  names: 'The server’s Trash holds too many items of this name.',
} as const;
export type ServerTrashProblem = keyof typeof serverTrashProblems;

/** What a person reads when an item stays where it is: there is no other removal on a server. */
export function serverTrashRefusal(name: string, reason: string): string {
  return tr('Viewer can’t move “{name}” to the server’s Trash. {reason} Nothing was removed.', {
    name,
    reason,
  });
}

/** What a person reads when the record was written and the item then did not move. */
export function serverTrashOrphan(name: string, reason: string, info: string): string {
  return tr('{serverTrashRefusal} The Trash record written for it stays at {info}.', {
    serverTrashRefusal: serverTrashRefusal(name, reason),
    info,
  });
}

const unreserved = /[A-Za-z0-9\-._~/]/;
function encodePath(path: string): string {
  let text = '';
  for (const byte of new TextEncoder().encode(path)) {
    const character = String.fromCharCode(byte);
    text +=
      byte < 0x80 && unreserved.test(character)
        ? character
        : '%' + byte.toString(16).toUpperCase().padStart(2, '0');
  }
  return text;
}

const two = (value: number) => String(value).padStart(2, '0');

/**
 * A Trash record in the freedesktop format: the item's absolute path, percent-encoded, and when it
 * was removed. The format has no time zone and means the server's own; SFTP does not say what that
 * is, so the time written is UTC.
 */
export function trashInfo(original: string, deleted: Date): string {
  const date =
    `${deleted.getUTCFullYear()}-${two(deleted.getUTCMonth() + 1)}-${two(deleted.getUTCDate())}` +
    `T${two(deleted.getUTCHours())}:${two(deleted.getUTCMinutes())}:${two(deleted.getUTCSeconds())}`;
  return `[Trash Info]\nPath=${encodePath(original)}\nDeletionDate=${date}\n`;
}

export interface TrashRecord {
  /** The absolute path the item was removed from. */
  path: string;
  /** `YYYY-MM-DDTHH:MM:SS` as the record gives it, in the time zone of whoever wrote it. */
  deleted?: string;
}

/** Reads a Trash record, Viewer's or another program's. A record without an absolute path is none. */
export function parseTrashInfo(text: string): TrashRecord | undefined {
  const lines = text.split(/\r?\n/);
  if (lines.find((line) => line.trim())?.trim() !== '[Trash Info]') return undefined;
  const value = (key: string) =>
    lines.find((line) => line.startsWith(key + '='))?.slice(key.length + 1);
  const encoded = value('Path');
  if (!encoded) return undefined;
  let path: string;
  try {
    path = decodeURIComponent(encoded);
  } catch {
    return undefined;
  }
  if (!path.startsWith('/') || path.includes('\0') || path.endsWith('/')) return undefined;
  if (path.split('/').some((part) => part === '.' || part === '..')) return undefined;
  if (remoteUTF8Bytes(path) > remoteLimits.serverPathBytes) return undefined;
  const deleted = value('DeletionDate')?.trim();
  return {
    path,
    ...(deleted && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(deleted) ? { deleted } : {}),
  };
}

export const trashInfoSuffix = '.trashinfo';
/** The longest name a Trash item is given, so its record's name fits a 255-byte file name. */
const trashNameBytes = 255 - trashInfoSuffix.length - 5;

/**
 * The name an item takes in the Trash: its own, then its own with `.2`, `.3` and so on while a
 * name is taken. A name too long to carry its record's suffix is cut at a whole character.
 */
export function trashName(name: string, attempt: number): string {
  let base = name;
  while (remoteUTF8Bytes(base) > trashNameBytes) base = [...base].slice(0, -1).join('');
  return attempt === 0 ? base : `${base}.${attempt + 1}`;
}

const trashProofEntry = z
  .object({
    /** The item's path below the moved item; empty for the moved item itself. */
    path: z.string().max(32768),
    kind: z.enum(['directory', 'file', 'link', 'other']),
    /** A file's size in bytes, as decimal text. */
    size: z
      .string()
      .regex(/^\d{1,20}$/)
      .optional(),
    /** Seconds since 1970. SFTP gives whole seconds. */
    mtime: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
    permissions: z.number().int().min(0).max(0xffffffff).optional(),
    /** Where a link points. */
    target: z.string().max(32768).optional(),
  })
  .strict();
/** One item of what was moved, as the server described it: the proof Undo checks. */
export type TrashProofEntry = z.infer<typeof trashProofEntry>;

/** A proof as a job's record keeps it. */
export const trashProofSchema = z
  .object({
    entries: z.array(trashProofEntry).max(remoteLimits.proofEntries),
    /** False when the item holds more than the proof may list: the rest is not checked. */
    complete: z.boolean(),
  })
  .strict();
export type TrashProof = z.infer<typeof trashProofSchema>;

/**
 * Whether what is in the Trash is still what was moved there. A folder's own size is the server's
 * bookkeeping and is not compared, and neither is the moved folder's own date, which some servers
 * change when a folder gets a new parent.
 */
export function proofMatches(before: TrashProof, now: TrashProof): boolean {
  if (before.complete !== now.complete || before.entries.length !== now.entries.length)
    return false;
  const found = new Map(now.entries.map((entry) => [entry.path, entry]));
  return before.entries.every((entry) => {
    const other = found.get(entry.path);
    if (!other || other.kind !== entry.kind || other.permissions !== entry.permissions)
      return false;
    if (entry.kind === 'link') return other.target === entry.target;
    if (entry.kind === 'directory') return entry.path === '' || other.mtime === entry.mtime;
    return other.size === entry.size && other.mtime === entry.mtime;
  });
}

/** What Viewer keeps of one move to a server's Trash, to undo it: the job's record holds it. */
export interface ServerTrashReceipt {
  /** The saved server's ID. */
  connection: string;
  /** The item's name, for what a person reads. */
  name: string;
  /** Where the item was. */
  source: string;
  /** Where it is in the Trash. */
  destination: string;
  /** Its Trash record. */
  info: string;
  proof: TrashProof;
  /** Milliseconds since 1970. */
  trashed: number;
}

/** One item of a server's Trash that has a record saying where it came from. */
export interface ServerTrashItem {
  /** Its name in the Trash's `files` folder. */
  name: string;
  /** The Trash it is in. */
  root: string;
  /** Where it was removed from, when its record was read and says so. */
  original?: string;
  /** The removal time as its record states it, in the zone of whichever program wrote it. */
  deleted?: string;
  /** When its record was written by the server's clock, in milliseconds since 1970. */
  removed?: number;
  kind: ServerItemKind;
  /** A file's size in bytes. */
  size?: number;
}

export interface ServerTrashListing {
  items: ServerTrashItem[];
  /** Items in the Trash beyond those listed. */
  more: number;
}

/** How many of a Trash's newest items have their records read for the restore list. */
export const trashListShown = 200;
/** The most a Trash record may hold; a longer one is not read. */
export const trashInfoBytes = 64 * 1024;

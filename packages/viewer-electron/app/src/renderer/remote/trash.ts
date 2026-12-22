import { tr } from '@/domain/language/text';
import type { OperationJob } from '@/domain/contracts';
import { plural } from '@/domain/plural';
import {
  hasRemoteLocationScheme,
  parseRemoteLocation,
  remoteBaseName,
} from '@/domain/remote/location';
import type { ServerTrashListing } from '@/domain/remote/trash';

/** One move to a server's Trash that can be undone: a file operation of this window's history. */
export interface ServerTrashMove {
  /** The job that moved the item, which its Undo names. */
  job: string;
  /** The first item's name. */
  name: string;
  /** How many items it moved. */
  count: number;
}

/** What a move holds, as a line says it: “notes.txt”, or how many items. */
export const movedItems = (move: Pick<ServerTrashMove, 'name' | 'count'>): string =>
  move.count === 1 ? tr('“{name}”', { name: move.name }) : plural(move.count, 'item');

function onServer(job: OperationJob, connection: string): boolean {
  const source = job.sources[0];
  if (!source || !hasRemoteLocationScheme(source)) return false;
  try {
    return parseRemoteLocation(source).connectionID === connection;
  } catch {
    return false;
  }
}

/** The moves to one server's Trash that can still be undone, newest first. */
export function serverMoves(
  jobs: readonly OperationJob[],
  connection: string | undefined,
): ServerTrashMove[] {
  if (!connection) return [];
  return jobs
    .filter((job) => job.kind === 'trash' && job.undoable && onServer(job, connection))
    .toSorted((a, b) => (b.historyOrder ?? 0) - (a.historyOrder ?? 0))
    .map((job) => ({
      job: job.id,
      name: remoteBaseName(job.completed?.[0]?.source || job.sources[0]!),
      count: job.completed?.length || job.sources.length,
    }));
}

export async function listServerTrash(connection: string): Promise<ServerTrashListing> {
  return (await window.viewer.remoteTrash({ type: 'list', connection })).listing;
}

/** Puts one item of a server's Trash back where its record says it was. */
export async function putBackFromServerTrash(
  connection: string,
  root: string,
  name: string,
): Promise<ServerTrashListing> {
  return (await window.viewer.remoteTrash({ type: 'restore', connection, root, name })).listing;
}

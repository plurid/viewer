import type { OperationJob } from '../../domain/contracts';
import {
  hasRemoteLocationScheme,
  parseRemoteLocation,
  remoteBaseName,
} from '../../domain/remote/location';
import type { ServerTrashListing } from '../../domain/remote/trash';

/** One move to a server's Trash that can be undone: a file operation of this window's history. */
export interface ServerTrashMove {
  /** The job that moved the item, which its Undo names. */
  job: string;
  name: string;
}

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
    .map((job) => ({ job: job.id, name: remoteBaseName(job.sources[0]!) }));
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

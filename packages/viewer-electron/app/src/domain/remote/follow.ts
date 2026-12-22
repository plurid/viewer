import type { OperationJob } from '@/domain/contracts';
import type { FileChange } from '@/domain/files/changes';
import { pathMapper } from '@/domain/files/changes';
import { hasRemoteLocationScheme } from './location';

/**
 * What a finished rename on a server moved: each item from its old place to its new one. A server
 * gives no identity that survives a rename, so a job of Viewer's is the only rename that a plane
 * showing a server file can follow; another program's rename looks like the file going.
 */
export function serverRenameChanges(job: OperationJob): FileChange[] {
  if (job.kind !== 'rename' || job.status !== 'completed') return [];
  return job.completed.flatMap(({ source, destination }) =>
    destination && hasRemoteLocationScheme(source) && hasRemoteLocationScheme(destination)
      ? [{ source, destination }]
      : [],
  );
}

/**
 * The moves a server rename made as this window heard of them, from `before` to `job`: the rename
 * once it has finished, and the way back once its Undo has. A job that had already finished when
 * this window first heard of it gives none, as its items may have moved again since.
 */
export function serverRenameMoves(
  before: OperationJob | undefined,
  job: OperationJob,
): FileChange[] {
  const changes = before ? serverRenameChanges(job) : [];
  if (!before || !changes.length) return [];
  if (before.status !== 'completed') return changes;
  // an Undo of a rename on a server is all that makes it stop being undoable
  if (before.undoable && !job.undoable)
    return changes.map(({ source, destination }) => ({ source: destination, destination: source }));
  return [];
}

/** Whether a rename of Viewer's took the item at `from`, or a folder holding it, to `to`. */
export function renamedTo(jobs: readonly OperationJob[], from: string, to: string): boolean {
  return jobs.some((job) => {
    const changes = serverRenameChanges(job);
    if (!changes.length) return false;
    const back = changes.map(({ source, destination }) => ({
      source: destination,
      destination: source,
    }));
    return pathMapper(changes)(from) === to || pathMapper(back)(from) === to;
  });
}

const within = (location: string, item: string) =>
  location === item || location.startsWith(item.endsWith('/') ? item : item + '/');

/**
 * What a job of Viewer's is doing, or did, to the server item at `location`: a rename or a move to
 * the server's Trash that names it or a folder holding it, and that was not yet over when the
 * jobs in `earlier` were. A job that failed or was stopped moved nothing.
 */
export function serverJobOn(
  jobs: readonly OperationJob[],
  location: string,
  earlier: ReadonlySet<string>,
): 'rename' | 'trash' | undefined {
  for (const job of jobs) {
    if (earlier.has(job.id) || job.status === 'failed' || job.status === 'cancelled') continue;
    if (job.kind !== 'rename' && job.kind !== 'trash') continue;
    if (job.sources.some((source) => within(location, source))) return job.kind;
  }
  return undefined;
}

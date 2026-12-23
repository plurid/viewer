import path from 'node:path';
import type { CollisionDecision, OperationJob } from '@/domain/contracts';
import { extractedName } from '@/domain/operations/extract';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import { holds, pinReplacement, sameItem, type Replaced } from '@/desktop/files/item-identity';
import { lstat } from '@/desktop/files/stats';
import { agentOperation } from './actor';
import { keepBothName, numberedName } from './file-transfer';
import type { JobQueue } from './job-queue';
import type { JobRecords } from './job-records';
import { checkCancelled, type Task } from './job-task';
import type { RemoteDecision } from './remote-replace';

/** Where an output goes, and the item it takes the place of, pinned to what the person saw. */
export interface Target {
  path: string;
  replaces?: Replaced;
}

/**
 * What happens when an output's name is another item's: asked at the job's prompt in File
 * Operations, where only the person can answer.
 */
export class Collisions {
  constructor(
    private queue: JobQueue,
    private records: JobRecords,
  ) {}

  /** The person's answer to a job's open prompt. */
  answer(
    task: Task | undefined,
    decision: CollisionDecision,
    applyAll: boolean,
    revision: number,
  ): void {
    if (!task?.decision || task.job.revision !== revision || !task.job.collision)
      throw new Error('This conflict has already been resolved.');
    // Consume the prompt before waking the queue. A second window can answer in the same turn.
    const respond = task.decision;
    task.decision = undefined;
    if (applyAll) task.policy = decision;
    respond(decision);
  }
  /** The person's choice for a name that is taken, or the one they gave for the whole job. Exclusive
   * work over other paths may run while the prompt is open; Cancel ends the job here. */
  private async ask(
    task: Task,
    collision: NonNullable<OperationJob['collision']>,
  ): Promise<Exclude<CollisionDecision, 'cancel'>> {
    let decision = task.policy;
    if (!decision) {
      task.job.status = 'collision';
      task.job.collision = collision;
      const pending = new Promise<CollisionDecision>((resolve) => {
        task.decision = resolve;
      });
      this.records.emit(task);
      // an Undo waiting for the queue may run meanwhile
      this.queue.settle();
      decision = await pending;
      task.decision = undefined;
      task.job.collision = undefined;
      task.job.status = 'running';
      this.records.emit(task);
      while (this.queue.exclusiveRuns) await this.queue.change();
    }
    checkCancelled(task);
    if (decision === 'cancel') {
      task.abort.abort();
      checkCancelled(task);
    }
    return decision as Exclude<CollisionDecision, 'cancel'>;
  }
  /** `directory` says what the source is when it is on a server, which this Mac cannot look at. */
  async target(
    task: Task,
    source: string,
    destination: string,
    directory?: boolean,
  ): Promise<Target | null> {
    const existing = await lstat(destination).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (task.request.kind === 'archive-add') {
      // what it is for: the archive with the files in it takes the place of the one without
      if (!existing?.isFile()) throw new Error('The archive is no longer there.');
      return { path: destination, replaces: pinReplacement(existing) };
    }
    if (!existing) return { path: destination };
    if (task.request.imageBytes !== undefined) return { path: await numberedName(destination) };
    if (task.request.transform) return { path: await keepBothName(destination) };
    // A disk image takes a free name beside what is there and is never offered Replace.
    if (task.request.kind === 'disk-image') return { path: await keepBothName(destination) };
    // so does an administrator's copy: with that right, nothing in place may be touched
    if (task.request.kind === 'admin-copy')
      return { path: await keepBothName(destination, existing.isDirectory()) };
    // Creating something new never replaces what is already there.
    const agent = task.actor === 'agent';
    let replaceable = !agent && !['mkdir', 'mkfile'].includes(task.request.kind);
    if (source && !hasRemoteLocationScheme(source)) {
      // Another spelling of the source itself must never be offered for Replace. A copy, or a
      // conversion to the source's own format, keeps both.
      if (sameItem(await lstat(source), existing)) {
        if (['copy', 'convert'].includes(task.request.kind))
          return { path: await keepBothName(destination, existing.isDirectory()) };
        throw new Error('Source and destination are the same item.');
      }
      if (await holds(existing, source)) replaceable = false;
    }
    const decision = await this.ask(task, {
      source,
      destination,
      ...(replaceable ? {} : { replaceable }),
      ...(agent ? { requiresTrashReview: true } : {}),
    });
    if (decision === 'skip') return null;
    if (decision === 'keep-both') {
      const folder =
        directory ??
        (task.request.kind === 'mkdir' ||
          (task.request.kind === 'extract' && extractedName(path.basename(source)).folder) ||
          (task.request.kind !== 'extract' && !!source && (await lstat(source)).isDirectory()));
      return { path: await keepBothName(destination, folder) };
    }
    if (agent) throw new Error('Agents need a separate Trash review before replacing an item.');
    if (!replaceable)
      throw new Error(
        task.request.kind === 'mkdir' || task.request.kind === 'mkfile'
          ? 'A new item cannot replace an existing one. Choose Keep both.'
          : 'The existing item contains the source, so it cannot be replaced. Choose Keep both or Skip.',
      );
    return { path: destination, replaces: pinReplacement(existing) };
  }
  /**
   * What the person chose for a name another item has on a server, asked as a job of this Mac asks
   * it: at the job's prompt in File Operations, where Skip, Keep Both and Replace are offered and
   * Cancel ends the job. Exclusive work over other paths, an Undo among it, may run meanwhile.
   */
  async onServer(
    task: Task,
    destination: string,
    replaceable: boolean,
    /** The item that would take the name, when it is not the job's first; a new folder has none. */
    source = task.request.sources[0] ?? destination,
  ): Promise<RemoteDecision> {
    // only the person is ever asked, and only the person can answer (`answer`)
    if (task.actor === 'agent' || agentOperation())
      throw new Error('Agents need a separate Trash review before replacing an item.');
    const decision = await this.ask(task, {
      source,
      destination,
      ...(replaceable ? {} : { replaceable }),
    });
    if (decision === 'replace' && !replaceable)
      throw new Error('The existing item has to stay where it is. Choose Keep Both or Skip.');
    return decision;
  }
}

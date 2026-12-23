import { errorMessage } from '@/domain/errors';
import type { Collisions } from './collisions';
import { settleJob, type Failure } from './job-outcome';
import { ReceiptFailure, type JobRecords } from './job-records';
import type { Task } from './job-task';
import { RemoteCopyFailure, type RemoteChange, type RemoteExecutor } from './remote-executor';
import type { ServerServices, ServerTransfers } from './server-transfers';
import { serverSteps } from './undo-steps';

/** Runs the jobs that change items on a server. */
export class ServerJobs {
  constructor(
    private records: JobRecords,
    private collisions: Collisions,
    private transfers: ServerTransfers,
    private servers: ServerServices,
  ) {}

  /**
   * One job on a server: its items in turn, then its outcome, recorded as a local job's is. Where an
   * item is going is on disk before the server is asked, so an interrupted job says what to look for.
   * A job refused before that has changed nothing, and names no places to look at. Nor does a copy
   * that did not finish once the part of it the server held is in the Trash there; a part that
   * stays in its folder is named, also when the person cancelled the copy.
   */
  async run(task: Task): Promise<void> {
    const { job, request } = task;
    if (request.kind === 'copy' || request.kind === 'move') return this.transfers.run(task);
    job.status = 'running';
    this.records.emit(task);
    let failure: Failure | undefined;
    // a new folder has no source: the folder it is made in stands for it
    for (const source of request.sources.length ? request.sources : [request.destination!]) {
      try {
        await task.pause.wait(task.abort.signal);
        if (!this.servers.executor)
          throw new Error('Server connections are not available in this build.');
        job.current = source;
        this.records.progress(task);
        const change = await this.change(task, this.servers.executor, source);
        if (change) {
          task.remoteUndo?.push(change.step);
          // a new folder is its own source, as nothing became it
          const from = request.sources.length ? source : change.source;
          job.completed.push({ source: from, destination: change.destination });
          // a Replace whose Trash could not take the item that had the name says where it stays
          if (change.kept) job.errors.push(change.kept);
        }
        job.itemsDone++;
        task.intent = undefined;
      } catch (error) {
        if (error instanceof ReceiptFailure) throw error;
        const unfinished = error instanceof RemoteCopyFailure ? error : undefined;
        if (unfinished && !unfinished.kept) task.intent = undefined;
        if (task.abort.signal.aborted) {
          if (unfinished?.kept)
            job.errors.push({ path: source, message: unfinished.note!.slice(0, 4000) });
          else if (unfinished?.note) job.detail = unfinished.note;
          break;
        }
        job.errors.push({ path: source, message: errorMessage(error).slice(0, 4000) });
        job.itemsDone++;
        failure = { intent: task.intent ?? failure?.intent };
      }
      this.records.progress(task);
      if (request.sources.length > 1) await this.records.checkpoint(task, false);
    }
    await settleJob(this.records, task, failure);
  }
  /** One item's change on a server, by the job's kind; none when the person skipped the item. */
  private change(
    task: Task,
    remote: RemoteExecutor,
    source: string,
  ): Promise<RemoteChange | undefined> {
    const { job, request } = task;
    const { signal } = task.abort;
    const intent = async (destination: string, staging?: string, from?: string) => {
      task.intent = { source: from ?? source, destination, ...(staging ? { staging } : {}) };
      await this.records.checkpoint(task);
    };
    const steps = serverSteps(this.records, task);
    // the copies made before this one: the job's bytes and progress count them too
    const { bytesDone, itemsDone, itemsTotal } = job;
    switch (request.kind) {
      case 'trash':
        return remote.trash(source, signal, intent);
      case 'mkdir':
        return remote.createFolder(
          source,
          request.name ?? '',
          signal,
          intent,
          (destination, replaceable) => this.collisions.onServer(task, destination, replaceable),
        );
      case 'duplicate':
        return remote.duplicate(
          source,
          signal,
          intent,
          (bytes, total, fraction) => {
            const made = Math.min(1, fraction ?? (total > 0 ? bytes / total : 1));
            job.bytesDone = bytesDone + bytes;
            job.bytesTotal = bytesDone + total;
            job.progress = Math.min(1, (itemsDone + made) / itemsTotal);
            this.records.progress(task);
          },
          task.pause,
        );
      default:
        return remote.rename(
          source,
          request.name ?? '',
          signal,
          intent,
          (destination, replaceable) => this.collisions.onServer(task, destination, replaceable),
          steps,
        );
    }
  }
}

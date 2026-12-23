import type { OperationJob, OperationProgress } from '@/domain/contracts';
import { errorMessage } from '@/domain/errors';
import { isActiveJob } from '@/domain/operations/jobs';
import { absolute } from '@/desktop/files/filesystem';
import { lstat } from '@/desktop/files/stats';
import { journalFile, journalFolder } from '@/desktop/journal/location';
import type { Task } from './job-task';
import { OperationLog, type OperationReceipt } from './operation-journal';

/** A job's record could not be saved. Without it no further file change is safe. */
export class ReceiptFailure extends Error {}

/** The longest a small copy's record waits for its sync, in milliseconds. */
const copySyncInterval = 500;
/** A file this large has its copy's intent synced first: it costs little beside the copy. */
const largeCopyBytes = 16 * 1024 * 1024;

/**
 * What is said and kept of each job: its changes to the windows, and its receipt in the journal,
 * which Undo and recovery read. It owns the journal and which jobs changed since their last record.
 */
export class JobRecords {
  private historyOrder = 0;
  /** Jobs whose state changed since their last durable record. */
  private dirty = new Set<Task>();
  private journal?: OperationLog;
  private readonly eventHistory?: string;

  constructor(
    dataPath: string | undefined,
    private changed: (job: OperationJob) => void,
    private progressed: (progress: OperationProgress) => void,
  ) {
    if (dataPath) {
      this.journal = new OperationLog(dataPath);
      this.eventHistory = absolute(journalFile(journalFolder(dataPath)));
    }
  }
  /** Unreadable records are renamed aside by the log, never deleted or replayed. */
  async load(report: (message: string) => void): Promise<OperationReceipt[]> {
    if (!this.journal) return [];
    const { receipts, notices } = await this.journal.load();
    for (const notice of notices) report(notice);
    return receipts;
  }
  /** A job read from the journal: it keeps its place in the history. */
  restored(task: Task): void {
    const { job } = task;
    // Legacy receipts arrive in journal order.
    this.historyOrder = Math.max(this.historyOrder, job.historyOrder ?? 0);
    this.updateHistory(job);
    // An interrupted job's new status reaches its log with the next checkpoint.
    this.dirty.add(task);
  }
  /** Transient collision prompts never survive a restart, so omit them from journaled receipts. */
  private receiptOf({ job, request, undo, remoteUndo, intent }: Task): OperationReceipt {
    const { collision: _collision, paused: _paused, ...persisted } = job;
    return { job: persisted, request, undo, ...(remoteUndo ? { remoteUndo } : {}), intent };
  }
  /**
   * Records `task` and every job that changed since the last checkpoint, so a job is journaled
   * however many others are queued. Each appends only what changed. An intent is synced before the
   * change it covers. After an item, only what is done is recorded, unsynced: the next intent's
   * sync carries it, and if power fails first the item reads as interrupted, which recovery
   * reports without touching any file.
   */
  checkpoint(task?: Task, durable = true): Promise<void> {
    const journal = this.journal;
    if (task) this.dirty.add(task);
    const changed = [...this.dirty];
    this.dirty.clear();
    if (!journal) return Promise.resolve();
    return Promise.all(changed.map((item) => journal.record(this.receiptOf(item), durable)))
      .then(() => {})
      .catch((error) => {
        throw new ReceiptFailure(errorMessage(error));
      });
  }
  /**
   * Records the intent of a copy that replaces nothing, before it starts. A sync takes about 4 ms
   * (F_FULLFSYNC), half of a small file's copy, so small files share one every `copySyncInterval`.
   * The original stays and nothing is overwritten: if power fails in between, the record can miss
   * the last small copies, and no file is lost. The first copy of a job, a folder and a large
   * file always sync, so partial content worth finding is named in the record. If only Viewer
   * ends, nothing is missed: the system already has the record.
   */
  async checkpointCopy(task: Task, source: string): Promise<void> {
    const now = performance.now();
    const info = await lstat(source);
    const small = !info.isDirectory() && info.size < largeCopyBytes;
    const recent = task.copySynced !== undefined && now - task.copySynced < copySyncInterval;
    const durable = !small || !recent;
    await this.checkpoint(task, durable);
    if (durable) task.copySynced = now;
  }
  /** A finished job's log becomes one line; the uncompacted log stays valid on failure. */
  async compact(task: Task): Promise<void> {
    await this.journal?.compact(this.receiptOf(task)).catch(() => {});
  }
  /** A job that left the history, and its receipt with it. */
  forget(task: Task): void {
    this.dirty.delete(task);
    void this.journal?.forget(task.job.id).catch(() => {});
  }
  /** Records a job cancelled before it started, apart from the records of the job that runs. */
  recordUnstarted(task: Task): void {
    // The running job must keep ownership of its pending receipt and any failure saving it.
    this.dirty.delete(task);
    void this.journal?.record(this.receiptOf(task)).catch((error: unknown) => {
      // This job touched no files; its failed cancellation record cannot fail unrelated work.
      task.job.errors.push({
        path: task.job.destination || '',
        message: 'Viewer couldn’t record the canceled picture. ' + errorMessage(error),
      });
      this.emit(task);
      // Retrying this failed record from another job's checkpoint would fail that job too.
      this.dirty.delete(task);
    });
  }
  async flush(): Promise<void> {
    await this.journal?.flush();
  }
  private updateHistory(job: OperationJob): void {
    // Clearing the Journal immediately creates a new file in the same place. Keep the
    // old file's Trash receipt without offering an Undo that must refuse the new file.
    if (job.kind === 'trash' && job.sources.length === 1 && job.sources[0] === this.eventHistory)
      job.undoable = false;
    if (job.undoable || job.redoable) job.historyOrder ??= ++this.historyOrder;
  }
  emit(task: Task): void {
    this.updateHistory(task.job);
    if (isActiveJob(task.job)) delete task.job.dismissed;
    this.dirty.add(task);
    task.job.revision++;
    task.job.errorCount = task.job.errors.length;
    task.lastProgress = performance.now();
    this.changed(structuredClone(task.job));
  }
  progress(task: Task): void {
    const now = performance.now();
    if (now - task.lastProgress < 80) return;
    task.lastProgress = now;
    const job = task.job;
    job.revision++;
    job.errorCount = job.errors.length;
    this.progressed({
      progress: job.progress,
      detail: job.detail,
      id: job.id,
      revision: job.revision,
      current: job.current,
      bytesDone: job.bytesDone,
      bytesTotal: job.bytesTotal,
      itemsDone: job.itemsDone,
      itemsTotal: job.itemsTotal,
      errorCount: job.errorCount,
    });
  }
}

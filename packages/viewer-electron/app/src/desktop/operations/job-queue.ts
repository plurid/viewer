import { PauseSwitch } from '@/domain/operations/pause';
import { runQueuedOperation } from './actor';
import type { Task } from './job-task';
import { besidePrompts, crossesToServer, learnFootprints, startable } from './lanes';

/** What the queue needs from the service it runs jobs for. */
export interface QueueWork {
  /** Reads the records of earlier jobs, before the first job of this session starts. */
  load(): Promise<void>;
  run(task: Task): Promise<void>;
  /** A job's record could not be saved, or the earlier ones read: no job may go on. */
  stopAll(error: unknown, current?: Task): void;
}

/**
 * When work runs: each queued job in its lanes (`lanes.ts`), and exclusive work alone, or beside
 * jobs that stand still. It owns what is waiting and what is in progress, and nothing of what a job
 * does.
 *
 * A caller that waits for exclusive work asks `exclusiveRuns` again in its own loop, right before
 * it goes on: a method that waited for it would answer a moment later, when more may have begun.
 */
export class JobQueue {
  private queue: Task[] = [];
  /** Whether the loop that starts queued jobs is running. */
  private running = false;
  /** A job came to a stop while that loop ran, so a job it passed over may start now. */
  private rested = false;
  private exclusiveQueue: Promise<void> = Promise.resolve();
  private stopped = false;
  private idle: (() => void)[] = [];
  /**
   * The queued jobs in progress, which quiesce waits for: at most one in each lane, this Mac's and
   * each server's. A job runs beside the jobs of other lanes (ADR 0007, as ADR 0023 amends it).
   */
  private actives = new Set<Task>();
  /** Exclusive work in progress, which quiesce waits for too. */
  private exclusiveActive = false;
  /** Exclusive work asked for and not finished: an Undo, a plan apply, a Trash restore. */
  private exclusivePending = 0;
  private settled: (() => void)[] = [];

  constructor(private work: QueueWork) {}

  /** Refuses a new job once the service is closing. */
  assertOpen(): void {
    if (this.stopped) throw new Error('The file operation queue has closed.');
  }
  add(task: Task): void {
    this.queue.push(task);
    void this.run();
  }
  /** Takes back a job that has not started. */
  withdraw(task: Task): void {
    const index = this.queue.indexOf(task);
    if (index >= 0) this.queue.splice(index, 1);
  }
  /** Forgets every job that has not started. */
  clear(): void {
    this.queue.length = 0;
  }
  isInProgress(task: Task): boolean {
    return this.actives.has(task);
  }
  /** Exclusive work asked for and not finished. */
  get exclusiveWork(): number {
    return this.exclusivePending;
  }
  /** Whether exclusive work is in progress now. */
  get exclusiveRuns(): boolean {
    return this.exclusiveActive;
  }
  /** Resolves the next time the work in progress changes. */
  change(): Promise<void> {
    return new Promise<void>((resolve) => this.settled.push(resolve));
  }
  /** Resolves the next time a job or exclusive work ends. */
  end(): Promise<void> {
    return new Promise<void>((resolve) => this.idle.push(resolve));
  }
  pauseSwitch(): PauseSwitch {
    return new PauseSwitch(() => {
      this.rested = true;
      this.settle();
      void this.run();
    });
  }
  /** Waits until no job in progress is one of these, and no exclusive work runs. */
  async without(involves: (task: Task) => boolean): Promise<void> {
    while (this.exclusiveActive || [...this.actives].some(involves)) await this.change();
  }
  /** Wakes whoever waits for the work in progress to change. */
  settle(): void {
    for (const resolve of this.settled.splice(0)) resolve();
  }
  /** Whether exclusive work over `paths` may run beside the jobs in progress as they stand. */
  private besidePrompt(paths: string[]): boolean {
    return !this.exclusiveActive && besidePrompts([...this.actives], this.queue, paths);
  }
  /** Whether a lane has a job in progress, or the loop that starts them is running. */
  private busy(): boolean {
    return this.running || this.actives.size > 0;
  }
  /** No exclusive work starts from here on; `ended` waits for what is in progress. */
  stop(): void {
    this.stopped = true;
  }
  async ended(): Promise<void> {
    // a loop: a wake-up from finished exclusive work can come while the queue runs on
    while (this.busy() || this.exclusiveActive) await this.end();
  }
  exclusive<T>(
    work: () => Promise<T>,
    /** The paths the work changes. With them it may also run while the current job waits at its
     * prompt, when neither that job nor a queued one involves them; the job goes on once it ends.
     * An Undo waited for the whole queue, so behind any unanswered prompt. */
    footprint?: () => string[],
  ): Promise<T> {
    this.exclusivePending++;
    const task = this.exclusiveQueue
      .catch(() => {})
      .then(async () => {
        // every lane waits: exclusive work starts once no job is in progress anywhere, or beside
        // prompts that every job in progress waits at
        while (this.busy() && !(footprint && this.besidePrompt(footprint()))) await this.change();
        if (this.stopped) throw new Error('The operation service is closed.');
        // no lane starts a job until it ends (`run`)
        this.exclusiveActive = true;
        try {
          return await work();
        } finally {
          this.exclusiveActive = false;
          this.settle();
          for (const resolve of this.idle.splice(0)) resolve();
          void this.run();
        }
      })
      .finally(() => {
        this.exclusivePending--;
        for (const resolve of this.idle.splice(0)) resolve();
      });
    this.exclusiveQueue = task.then(
      () => {},
      () => {},
    );
    return task;
  }
  /**
   * Starts queued jobs, each in its lanes (`lanesOf`) as soon as none of them has a job in progress
   * and no job queued before it shares one: the jobs of this Mac keep one order, and so do the jobs
   * of each server, while a job on a server runs beside them. Ends once no job can start; a job
   * that ends, and exclusive work that ends, start it again.
   */
  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.work.load();
      for (;;) {
        // nor does a job start while exclusive work runs, beside prompts or not
        while (this.exclusiveActive) await this.change();
        // only a copy or a move with a server, or a paused one, lets a job's place matter
        this.rested = false;
        if (
          [...this.actives, ...this.queue].some(
            (task) => crossesToServer(task) || task.pause.paused,
          )
        )
          await learnFootprints([...this.actives, ...this.queue]);
        // exclusive work may have begun while they were learned
        while (this.exclusiveActive) await this.change();
        const task = startable(this.actives, this.queue);
        if (!task) {
          if (this.rested) continue;
          break;
        }
        this.queue.splice(this.queue.indexOf(task), 1);
        this.actives.add(task);
        this.settle();
        void this.runLane(task);
      }
    } catch (error) {
      this.work.stopAll(error);
    } finally {
      this.running = false;
      this.settle();
      for (const resolve of this.idle.splice(0)) resolve();
    }
  }
  /** One job in its lane; once it ends, the jobs that may start next. */
  private async runLane(task: Task): Promise<void> {
    try {
      await runQueuedOperation(task.actor ?? 'person', () => this.work.run(task));
    } catch (error) {
      this.work.stopAll(error, task);
    } finally {
      task.image = undefined;
      task.reviews = undefined;
      this.actives.delete(task);
      this.settle();
      for (const resolve of this.idle.splice(0)) resolve();
      void this.run();
    }
  }
}

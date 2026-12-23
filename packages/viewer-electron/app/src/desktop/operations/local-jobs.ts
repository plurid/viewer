import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import type { OperationKind, OperationRequest } from '@/domain/contracts';
import { errorMessage } from '@/domain/errors';
import type { CorrectionReport } from '@/domain/fabrication/plan';
import type { FileChange } from '@/domain/files/changes';
import { sameDevice } from '@/domain/files/item-identity';
import { assertLocalPath } from '@/desktop/files/local-path';
import type { ProtectedPaths } from '@/desktop/files/protected-paths';
import { lstat, stat } from '@/desktop/files/stats';
import type { AdministratorCopy } from './administrator-copy';
import type { Collisions } from './collisions';
import { guardDestination, outputName, sameItemAt, singleOutput } from './destinations';
import { aliasName, keepBothName } from './file-transfer';
import type { ItemOutputs } from './item-outputs';
import { reportRenameRecovery, settleJob, type Failure } from './job-outcome';
import { ReceiptFailure, type JobRecords } from './job-records';
import { assertLocalDestinations, assertLocalOperation } from './job-request';
import { checkCancelled, type Task } from './job-task';
import type { LocalFiles } from './local-files';
import type { Publication } from './publication';
import { checkAgentOutput, checkPins } from './review-checks';
import type { Made, Statistics } from './staged-outputs';
import type { TrashMoves } from './trash-moves';
import { movedStep, recordMade } from './undo-steps';

/** How an item ended without failing: done, skipped at its collision prompt, or kept as it was
 * because an optimized candidate came out no smaller. */
type ItemOutcome = 'done' | 'skipped' | 'kept';
/** Kinds whose item makes a new output, which Undo moves to the Trash once proven unchanged. */
const creatingKinds: readonly OperationKind[] = [
  'copy',
  'transfer',
  'duplicate',
  'alias',
  'mkdir',
  'mkfile',
  'compress',
  'archive-add',
  'extract',
  'convert',
  'disk-image',
];

/** Runs the jobs of this Mac: what each item checks, changes and records, in that order. */
export class LocalJobs {
  constructor(
    private files: LocalFiles,
    private records: JobRecords,
    private protection: ProtectedPaths,
    private collisions: Collisions,
    private trashMoves: TrashMoves,
    private publication: Publication,
    private outputs: ItemOutputs,
    private administrator: AdministratorCopy,
    private filesChanged: (changes: FileChange[]) => void,
  ) {}

  /** One job: each item in turn, then its outcome. A failed item is reported and the next one
   * starts; a cancelled job stops at its current item. */
  async run(task: Task): Promise<void> {
    const { job, request } = task;
    assertLocalOperation(request);
    job.status = 'running';
    this.records.emit(task);
    let failure: Failure | undefined;
    for (const source of singleOutput(request) ? [''] : request.sources) {
      const priorErrors = job.errors.length;
      try {
        await task.pause.wait(task.abort.signal);
        // A skipped item waits for the job's last record; a kept one is recorded already.
        if ((await this.runItem(task, source)) !== 'done') continue;
      } catch (error) {
        if (error instanceof ReceiptFailure) throw error;
        if (task.abort.signal.aborted) {
          reportRenameRecovery(task, error, source || request.destination!);
          break;
        }
        // Cleanup may already have reported retained partial content. Keep this item's
        // original failure before those details, without reordering earlier items.
        const closed = await this.folderClosed(request, error);
        job.errors.splice(priorErrors, 0, {
          path: source || request.destination!,
          message: closed
            ? 'You don’t have permission to add items to this folder.'
            : errorMessage(error).slice(0, 4000),
        });
        if (source && closed && this.administratorMayCopy(task)) (job.refused ??= []).push(source);
        job.itemsDone++;
        failure = { intent: task.intent ?? failure?.intent };
      }
      this.records.progress(task);
      await this.records.checkpoint(task, false);
    }
    await settleJob(this.records, task, failure);
  }
  /** Whether a copy or a move failed only because its folder is not the person's to change. A folder
   * macOS keeps private (EPERM) is not one: a password does not open it. */
  private async folderClosed(request: OperationRequest, error: unknown): Promise<boolean> {
    const { kind, destination } = request;
    if (
      (kind !== 'copy' && kind !== 'move') ||
      !destination ||
      (error as NodeJS.ErrnoException).code !== 'EACCES'
    )
      return false;
    return access(destination, constants.W_OK).then(
      () => false,
      (reason: NodeJS.ErrnoException) => reason.code === 'EACCES',
    );
  }
  /** A person's plain copy, where Copy as Administrator… can be offered. */
  private administratorMayCopy({ request, actor }: Task): boolean {
    return (
      request.kind === 'copy' &&
      !request.name &&
      actor !== 'agent' &&
      this.administrator.available()
    );
  }
  /** One source, or the one output of a single-output job. */
  private async runItem(task: Task, source: string): Promise<ItemOutcome> {
    const { job, request } = task;
    // A combined output reads every input. An individual item only touches its source and targets.
    if (source) {
      assertLocalPath(source);
      assertLocalDestinations(request);
    } else assertLocalOperation(request);
    await this.admit(task, source);
    // A transfer moves only within one volume. Its destination folder is resolved, as
    // the transfer itself resolves it, so a link to a folder on another volume copies.
    const move =
      request.kind === 'move' ||
      request.kind === 'rename' ||
      (request.kind === 'transfer' &&
        sameDevice(await lstat(source), await stat(request.destination!)));
    let destination: string | undefined;
    let statistics: Statistics | undefined;
    let correction: CorrectionReport | undefined;
    if (request.kind === 'trash') {
      await this.protection.check(source, 'moved to the Trash');
      await this.trashMoves.move(task, source);
    } else {
      if (move) await this.protection.check(source, 'moved or renamed');
      const placed = await this.place(task, source, move);
      if (placed === 'skipped' || placed === 'kept') return placed;
      ({ destination, statistics, correction } = placed);
    }
    job.completed.push({
      source,
      destination,
      ...statistics,
      ...(correction ? { correction } : {}),
    });
    if (destination && move) this.filesChanged([{ source, destination }]);
    job.itemsDone++;
    task.intent = undefined;
    return 'done';
  }
  /** What an item checks before it changes anything: that it is still wanted, accessible and as
   * reviewed. Its intent names the folder chosen until its output is named. */
  private async admit(task: Task, source: string): Promise<void> {
    const { job, request } = task;
    checkCancelled(task);
    await this.files.access([source, request.destination].filter((file): file is string => !!file));
    await checkPins(task, source, this.files.access);
    job.current = source || request.destination;
    task.intent = { source, destination: request.destination };
    // Each intent is made durable immediately before the first change it covers;
    // Trash is the only change that follows directly.
    if (request.kind === 'trash') await this.records.checkpoint(task);
    this.records.progress(task);
  }
  /** An item's output: named and guarded, made once any collision is resolved, and given its
   * Undo. Resolves with where it went, or how the item ended without one. */
  private async place(
    task: Task,
    source: string,
    move: boolean,
  ): Promise<
    | { destination: string; statistics?: Statistics; correction?: CorrectionReport }
    | 'skipped'
    | 'kept'
  > {
    const { job, request } = task;
    if (move && task.actor === 'agent' && process.platform !== 'darwin')
      throw new Error('Copy the item and request a separate Trash review for the original.');
    const named = await this.nameOutput(task, source);
    // Case-only renames on case-insensitive macOS volumes need an intermediate name.
    if (request.kind === 'rename' && (await sameItemAt(source, named))) {
      await this.publication.changeCase(source, named, task);
      await this.recordUndo(task, source, named, move, { movedInPlace: true, caseOnly: true });
      return { destination: named };
    }
    const resolved = await this.collisions.target(task, source, named);
    if (!resolved) {
      // Skipped, the item changed nothing, so it leaves nothing to recover.
      task.intent = undefined;
      job.itemsDone++;
      this.records.progress(task);
      return 'skipped';
    }
    const destination = resolved.path;
    checkCancelled(task);
    // A collision prompt can stay open indefinitely.
    await checkPins(task, source, this.files.access);
    await this.files.access([destination]);
    task.intent = { source, destination };
    // A copy's first change is its private staging folder, and transfer() syncs the
    // intent naming that folder before anything is copied; this one need not wait.
    const copying = !move && ['copy', 'duplicate', 'transfer'].includes(request.kind);
    await this.records.checkpoint(task, !copying);
    const made = await this.outputs.make(task, source, destination, move, resolved.replaces);
    if (made === 'kept') return made;
    await this.recordUndo(task, source, destination, move, made);
    return { destination, statistics: made.statistics, correction: made.correction };
  }
  /** An item's output path, refused when it is the source or lies inside it. The path becomes the
   * item's intent once its access is checked, so a later refusal leaves it as recovery. */
  private async nameOutput(task: Task, source: string): Promise<string> {
    const { request } = task;
    const destination =
      request.kind === 'duplicate'
        ? await keepBothName(
            source,
            await lstat(source).then(
              (info) => info.isDirectory(),
              () => false,
            ),
          )
        : request.kind === 'alias'
          ? await aliasName(source)
          : outputName(request, source);
    await this.files.access([destination]);
    task.intent = { source, destination };
    await checkAgentOutput(task, destination);
    await guardDestination(request, source, destination);
    return destination;
  }
  /** An item's Undo: moving it back when it moved within its volume, or removing what it created
   * once that is proven unchanged. A move across volumes has neither. */
  private async recordUndo(
    task: Task,
    source: string,
    destination: string,
    move: boolean,
    made: Made,
  ): Promise<void> {
    if (made.movedInPlace) {
      const step = await movedStep(destination, source);
      task.undo.push({ ...step, caseOnly: !!made.caseOnly });
    }
    if (!move && creatingKinds.includes(task.request.kind)) await recordMade(task, destination);
  }
}

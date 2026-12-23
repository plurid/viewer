import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { errorMessage } from '@/domain/errors';
import { fileCoordination } from '@/desktop/files/file-coordination';
import { exists } from '@/desktop/files/filesystem';
import { unchanged, type Replaced } from '@/desktop/files/item-identity';
import type { ProtectedPaths } from '@/desktop/files/protected-paths';
import { lstat } from '@/desktop/files/stats';
import type { NativeRenameFailure } from '@/desktop/native/macos-files';
import { previousName, publish } from './file-transfer';
import { reportRenameRecovery } from './job-outcome';
import type { JobRecords } from './job-records';
import type { Task } from './job-task';
import type { LocalFiles } from './local-files';
import { renameExclusive } from './rename-exclusive';
import { checkAgentOutput } from './review-checks';
import { transferJob } from './transfer-job';
import { NoTrash, type TrashMoves } from './trash-moves';
import type { TrashProvenance } from './trash-provenance';
import { movedStep, withStep } from './undo-steps';

/**
 * Gives a finished output its name. An item it replaces goes to the Trash first, or stays beside it
 * where there is no Trash, and goes back when the output cannot take the name.
 */
export class Publication {
  constructor(
    private files: LocalFiles,
    private records: JobRecords,
    private protection: ProtectedPaths,
    private trashMoves: TrashMoves,
    private provenance: TrashProvenance,
  ) {}

  /** Replace trashes the existing item only once its replacement is ready to publish. */
  async publish(
    task: Task,
    source: string,
    destination: string,
    replaced?: Replaced,
    guard?: () => Promise<void>,
  ): Promise<void> {
    // Without Replace, the exclusive publication below refuses an existing destination.
    await guard?.();
    let kept: string | undefined;
    if (replaced) {
      if (task.actor === 'agent')
        throw new Error('Agents need a separate Trash review before replacing an item.');
      await this.protection.check(destination, 'replaced');
      await this.trashMoves.move(task, destination, replaced).catch(async (error: unknown) => {
        if (!(error instanceof NoTrash)) throw error;
        kept = await this.keepReplaced(task, destination, replaced);
      });
    }
    try {
      await publish(
        source,
        destination,
        this.files.access,
        transferJob(task, this.records),
        async () => {
          await checkAgentOutput(task, destination);
          await guard?.();
        },
      );
    } catch (error) {
      if (replaced && !(await this.restoreReplaced(task, destination, kept)))
        throw new Error(
          kept
            ? `${errorMessage(error)} The replaced item was kept as ${path.basename(kept)}.`
            : `${errorMessage(error)} The replaced item is in the Trash; Undo in File Operations can restore it.`,
        );
      throw error;
    }
  }
  /** On volumes without a Trash, preserve the person's replaced item under a free name. */
  private async keepReplaced(task: Task, destination: string, replaced: Replaced): Promise<string> {
    const kept = await previousName(destination, replaced.info.isDirectory());
    await publish(destination, kept, this.files.access, undefined, async () => {
      if (!unchanged(await lstat(destination), replaced))
        throw new Error(
          'The existing item changed after Replace was chosen, so it was kept. Retry to review it again.',
        );
    });
    const step = await movedStep(kept, destination);
    task.undo.push(step);
    task.job.errors.push({
      path: kept,
      message: `This volume has no Trash, so the previous version was kept beside it as ${path.basename(kept)}.`,
    });
    await this.records.checkpoint(task);
    return kept;
  }
  /** Put a replaced item back when its replacement could not be published. */
  private async restoreReplaced(task: Task, destination: string, kept?: string): Promise<boolean> {
    const step = task.undo.findLast(
      (item) => item.to === destination && (kept ? item.from === kept : item.trash),
    );
    if (!step) return false;
    try {
      if (await exists(destination)) return false;
      await withStep(this.files, step, () =>
        process.platform === 'darwin'
          ? renameExclusive(
              fileCoordination.path(step.from),
              fileCoordination.path(step.to),
              fileCoordination.purpose(),
            )
          : publish(step.from, step.to, this.files.access),
      );
    } catch (error) {
      reportRenameRecovery(task, error, destination);
      return false;
    }
    if (step.trash) {
      await this.provenance.left(step.from);
    }
    task.undo.splice(task.undo.indexOf(step), 1);
    return true;
  }
  /** Changes only the case of a name, through a hidden intermediate one. A job's own change is
   * recorded with that name; an Undo's has its intent already. */
  async changeCase(source: string, destination: string, task?: Task): Promise<void> {
    const temporary = path.join(path.dirname(source), `.viewer-rename-${randomUUID()}`);
    if (task) {
      // Journal the hidden intermediate name first, so recovery can find it after a crash.
      task.intent = { source, destination, staging: temporary };
      await this.records.checkpoint(task);
    }
    await publish(source, temporary, this.files.access, task && transferJob(task, this.records));
    try {
      await publish(
        temporary,
        destination,
        this.files.access,
        task && transferJob(task, this.records),
      );
    } catch (error) {
      // Restore only when the old name is still available; preserve the intermediate otherwise.
      await publish(temporary, source, this.files.access).catch((rollback: unknown) => {
        if (!(rollback as NativeRenameFailure | undefined)?.renameRecovery) return;
        if (error instanceof Error) error.message += ' ' + errorMessage(rollback);
        else throw new Error(errorMessage(error) + ' ' + errorMessage(rollback));
      });
      throw error;
    }
  }
}

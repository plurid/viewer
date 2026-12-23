import path from 'node:path';
import { errorMessage } from '@/domain/errors';
import type { NativeRenameFailure } from '@/desktop/native/macos-files';
import type { JobRecords } from './job-records';
import type { Task } from './job-task';
import { outputProofLimit, type OperationReceipt } from './operation-journal';

/** A job's failed items, by what the last one set out to change; an earlier one's intent when the
 * last failed before it had one. */
export interface Failure {
  intent?: OperationReceipt['intent'];
}
/** What a job says of the outputs Undo leaves, and what the person can do with them: each is a
 * new copy, its originals untouched. */
function unprovenNote(outputs: readonly string[], undoable: boolean): string {
  const limit = outputProofLimit.toLocaleString('en-US');
  if (outputs.length === 1) {
    const name = `“${path.basename(outputs[0]!)}”`;
    return undoable
      ? `Undo leaves out ${name}, which holds more than ${limit} items. Move it to the Trash to remove it.`
      : `Undo is not offered: ${name} holds more than ${limit} items. Move it to the Trash to remove it; the originals are unchanged.`;
  }
  const folders = `${outputs.length.toLocaleString('en-US')} folders`;
  return undoable
    ? `Undo leaves out ${folders} that hold more than ${limit} items each. Move them to the Trash to remove them.`
    : `Undo is not offered: ${folders} hold more than ${limit} items each. Move them to the Trash to remove them; the originals are unchanged.`;
}
/** Cancellation and compensation can absorb a failure; its kept paths must still be findable. */
export function reportRenameRecovery(task: Task, error: unknown, file: string): void {
  const recovery = (error as NativeRenameFailure | undefined)?.renameRecovery;
  if (!recovery) return;
  const kept = recovery.entries.filter((entry) => entry.kind === 'kept');
  for (const recoveryPath of kept.length ? kept.map((entry) => entry.path) : [file])
    task.job.errors.push({ path: recoveryPath, message: errorMessage(error).slice(0, 4000) });
}

/**
 * A job's outcome once its items have run, recorded and compacted. A job in which any item failed
 * has failed, whatever else completed; a note beside a completed item, such as content its cleanup
 * kept, does not fail it. Its recovery is the change a cancel interrupted, or else the last failed
 * item's intent: a done, kept or skipped item has cleared its own.
 */
export async function settleJob(records: JobRecords, task: Task, failure?: Failure): Promise<void> {
  const { job } = task;
  task.image = undefined;
  job.status = task.halted
    ? 'failed'
    : task.abort.signal.aborted && !task.imagePublished
      ? 'cancelled'
      : failure
        ? 'failed'
        : 'completed';
  job.undoable = !!task.undo.length || !!task.remoteUndo?.length;
  if (task.unproven) job.detail = unprovenNote(task.unproven, job.undoable);
  job.current = undefined;
  const recovery = task.intent ?? failure?.intent;
  if (recovery) job.recovery = recovery;
  task.intent = undefined;
  task.pause.set(false);
  delete job.paused;
  records.emit(task);
  await records.checkpoint(task);
  await records.compact(task);
}

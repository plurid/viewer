import { isActiveJob } from '@/domain/operations/jobs';
import type { PauseSwitch } from '@/domain/operations/pause';
import type { Task } from './job-task';
import type { OperationReceipt } from './operation-journal';

/**
 * A job as its record left it in an earlier session. One that was cut short has failed, and says
 * where to look: nothing is ever replayed.
 */
export function restoredTask(receipt: OperationReceipt, pause: PauseSwitch): Task {
  const job = receipt.job;
  // A forward job clears its intent before its last record, so an intent beside a finished
  // status is an Undo's, whichever way the job itself ended (2026-10-20: only a completed
  // job's was recognised, and a cancelled job offered its interrupted Undo again).
  const interruptedUndo =
    !!receipt.intent && ['completed', 'failed', 'cancelled'].includes(job.status);
  if (receipt.intent || isActiveJob(job)) {
    delete job.dismissed;
    job.status = 'failed';
    job.collision = undefined;
    job.current = undefined;
    job.recovery = receipt.intent;
    job.errors.push({
      path: receipt.intent?.source || job.sources[0] || job.destination || '',
      message:
        'Interrupted operation. Completed items were kept. Review the recorded source, destination and any temporary transfer before retrying.',
    });
    job.errorCount = job.errors.length;
    // An interrupted Undo may already have moved or removed its current
    // item. Never replay that ambiguous receipt automatically.
    job.undoable = !interruptedUndo && (!!receipt.undo.length || !!receipt.remoteUndo?.length);
  }
  // Redo is offered only within the session that performed the Undo.
  delete job.redoable;
  return {
    job,
    request: receipt.request,
    undo: receipt.undo,
    ...(receipt.remoteUndo ? { remoteUndo: receipt.remoteUndo } : {}),
    abort: new AbortController(),
    pause,
    lastProgress: 0,
    // Once job.recovery holds an interrupted intent, clear it from the task so the next
    // checkpoint writes intent null and a later launch does not treat the job as an
    // interrupted Undo or append duplicate interruption errors.
    intent: undefined,
  };
}

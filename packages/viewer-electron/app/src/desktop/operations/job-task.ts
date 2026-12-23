import type { TemporalIdentity } from '@/domain/files/item-identity';
import { randomUUID } from 'node:crypto';
import type { CollisionDecision, OperationJob, OperationRequest } from '@/domain/contracts';
import type { ReviewedFile } from '@/desktop/native/reviewed-file';
import type { PauseSwitch } from '@/domain/operations/pause';
import type { OperationActor } from './actor';
import type { MacFootprint } from './lanes';
import type { OperationReceipt, RemoteUndoStep } from './operation-journal';
import type { reviewedSources } from './reviewed-sources';

/** One change of a job on this Mac, as Undo reverses it. */
export interface UndoStep {
  from: string;
  to: string;
  identity: TemporalIdentity;
  modified: number;
  size: number;
  caseOnly?: boolean;
  remove?: boolean;
  proof?: string;
  proofVersion?: 2;
  proofSynthetic?: string[];
  proofBirthtime?: true;
  trash?: boolean;
  bookmark?: string;
  directory?: boolean;
}

/** A job and what only the desktop knows of it; `job` alone is what windows are told. */
export interface Task {
  /** Encoded clipboard content stays out of operation receipts. */
  image?: Buffer;
  /** Publication commits a picture even if cancellation races the native rename's reply. */
  imagePublished?: boolean;
  reviewedFile?: ReviewedFile;
  reviews?: ReturnType<typeof reviewedSources>['checks'];
  /** Absent for the person's own. */
  actor?: OperationActor;
  job: OperationJob;
  request: OperationRequest;
  abort: AbortController;
  pause: PauseSwitch;
  decision?: (decision: CollisionDecision) => void;
  policy?: CollisionDecision;
  undo: UndoStep[];
  /** Present on a job that involves a server: its steps there, which Undo renames back. */
  remoteUndo?: RemoteUndoStep[];
  lastProgress: number;
  /** When a copy's intent last reached permanent storage (`checkpointCopy`). */
  copySynced?: number;
  intent?: OperationReceipt['intent'];
  /** The request Redo would start, pinned to the versions Undo restored. */
  redo?: OperationRequest;
  /** Runs as exclusive work rather than from the queue (a text save), counted once as pending. */
  exclusive?: boolean;
  /** Outputs too large for Undo to prove unchanged, so Undo leaves them. */
  unproven?: string[];
  /** Stopped because a record of another lane's job could not be saved: it fails, not cancels. */
  halted?: boolean;
  /**
   * What the job reads or changes on this Mac, with links followed (`macFootprint`): what decides
   * whether a copy or a move with a server runs beside the jobs of this Mac.
   */
  onMac?: MacFootprint;
}

/** Whether nothing more will happen to a job. */
export const hasEnded = ({ job }: Task): boolean =>
  ['completed', 'failed', 'cancelled'].includes(job.status);

/** Stops a cancelled job at this point: every step asks before it changes anything. */
export function checkCancelled(task: Task): void {
  task.abort.signal.throwIfAborted();
}

/** A new job for `request`, not yet started. */
export function newTask(request: OperationRequest, itemsTotal: number, pause: PauseSwitch): Task {
  const job: OperationJob = {
    id: randomUUID(),
    revision: 0,
    kind: request.kind,
    status: 'queued',
    sources: request.sources,
    destination: request.destination,
    bytesDone: 0,
    bytesTotal: 0,
    itemsDone: 0,
    itemsTotal,
    completed: [],
    errors: [],
    errorCount: 0,
    undoable: false,
  };
  return {
    job,
    request,
    abort: new AbortController(),
    pause,
    undo: [],
    lastProgress: 0,
  };
}

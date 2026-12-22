import type { OperationKind } from '@/domain/contracts';

/** A file operation's lifecycle; the first three mean it is not finished. */
export const jobStatuses = [
  'queued',
  'running',
  'collision',
  'completed',
  'cancelled',
  'failed',
] as const;
export type JobStatus = (typeof jobStatuses)[number];

/** Whether a job is still to finish: waiting, running, or stopped on a name collision. */
export function isActiveJob(job: { status: JobStatus }): boolean {
  return job.status === 'queued' || job.status === 'running' || job.status === 'collision';
}

/** Whether a job can stand still: one that copies bytes, which stop between two blocks. */
export function canPause(job: { kind: OperationKind; status: JobStatus }): boolean {
  return (
    ['copy', 'move', 'duplicate', 'transfer'].includes(job.kind) &&
    (job.status === 'queued' || job.status === 'running')
  );
}

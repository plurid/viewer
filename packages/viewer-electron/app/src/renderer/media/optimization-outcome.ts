import type { OperationJob } from '../../domain/contracts';
import { isActiveJob } from '../../domain/operations/jobs';
import { formatOptimizationSize } from '../../domain/operations/optimization';
import type { OptimizationCandidate } from '../../domain/operations/optimization-review';
import { statusLabel } from '../ui/status-labels';
import type { OptimizationRow } from './useOptimizationSession';

/** What became of one file, in the words its row or its line says. */
export type OutcomeKind =
  'waiting' | 'working' | 'smaller' | 'compact' | 'stopped' | 'failed' | 'saved';
export interface Outcome {
  kind: OutcomeKind;
  text: string;
  /** What a size limit came to, when one was set. */
  limit?: { met: boolean; text: string };
  /** The saved copy. */
  saved?: string;
}

/** Whether a copy takes less space than its original, so it is worth saving. */
export const savesSpace = (candidate: OptimizationCandidate | undefined): boolean =>
  !!candidate && candidate.outputBytes < candidate.inputBytes;

function limitOutcome({
  targetSize,
  inputBytes,
  outputBytes,
}: OptimizationCandidate): Outcome['limit'] {
  if (!targetSize) return undefined;
  // nothing to save, and the original is within the limit as it is
  if (outputBytes >= inputBytes && inputBytes <= targetSize.bytes) return undefined;
  const size = formatOptimizationSize(targetSize.bytes);
  const quality = targetSize.quality === undefined ? '' : `, at quality ${targetSize.quality}`;
  return {
    met: targetSize.met,
    text: targetSize.met ? `Within ${size}${quality}` : `Still over ${size}${quality}`,
  };
}

function preparedOutcome(candidate: OptimizationCandidate): Outcome {
  const limit = limitOutcome(candidate);
  if (!savesSpace(candidate))
    return { kind: 'compact', text: 'Already as small as it gets', limit };
  const saved = Math.round((1 - candidate.outputBytes / candidate.inputBytes) * 100);
  return { kind: 'smaller', text: saved ? `${saved}% smaller` : 'Under 1% smaller', limit };
}

/** The outcome of a file whose copy was sent to be saved. */
function savingOutcome(path: string, job: OperationJob): Outcome {
  // a job fails when any of its files fails; one it saved still reads as saved
  const item = job.completed.find((value) => value.source === path);
  const failure =
    job.errors.find((value) => value.path === path)?.message ??
    (job.status === 'failed' && !item
      ? job.errors[0]?.message || 'The copy was not saved. Try again.'
      : undefined);
  if (failure) return { kind: 'failed', text: failure };
  if (isActiveJob(job))
    return {
      kind: 'working',
      text: job.status === 'running' ? 'Saving…' : `${statusLabel(job.status)}…`,
    };
  if (item?.optimized) return { kind: 'saved', text: 'Saved', saved: item.destination };
  return { kind: 'stopped', text: 'Not saved: it was stopped' };
}

export function outcomeOf(row: OptimizationRow, jobs: readonly OperationJob[]): Outcome {
  if (row.error) return { kind: 'failed', text: row.error };
  if (row.preparing) return { kind: 'working', text: 'Making a smaller copy…' };
  if (row.exported) {
    const job = [...jobs].reverse().find((value) => value.sources.includes(row.file.path));
    return job ? savingOutcome(row.file.path, job) : { kind: 'working', text: 'Saving…' };
  }
  if (row.candidate) return preparedOutcome(row.candidate);
  return row.stopped ? { kind: 'stopped', text: 'Stopped' } : { kind: 'waiting', text: 'Waiting' };
}

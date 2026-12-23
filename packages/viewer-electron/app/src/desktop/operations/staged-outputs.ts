import path from 'node:path';
import { errorMessage } from '@/domain/errors';
import type { Replaced } from '@/desktop/files/item-identity';
import type { CorrectionReport } from '@/domain/fabrication/plan';
import type { OptimizationStatistics } from '@/domain/operations/optimization-target';
import type { JobRecords } from './job-records';
import { checkCancelled, type Task } from './job-task';
import type { LocalFiles } from './local-files';
import type { Publication } from './publication';
import { privateStage } from './staging';

export type Statistics = OptimizationStatistics & { optimized: boolean };
/** What making an item's output did, for its Undo and its record. */
export interface Made {
  /** The item itself moved within its volume, which Undo reverses; through a hidden intermediate
   * name when only the case of its name changed. */
  movedInPlace?: boolean;
  caseOnly?: boolean;
  statistics?: Statistics;
  /** What a corrected drawing measured before and after. */
  correction?: CorrectionReport;
}
/** What making an output resolves with: what was made, or `kept` when the original stays. */
export type Produced = Made | 'kept';
/** An output made in a private stage beside its destination, then published there. */
export interface Staged {
  prefix: string;
  /** Kept by the staged file: its extension picks a conversion's encoding. */
  extension?: string;
  replaced?: Replaced;
  /** Checked again inside the claim that publishes the output. */
  guard?: () => Promise<void>;
}
/** Cleanup never replaces an item's real outcome; what it keeps is reported: partial content, or
 * the `unused` optimized copy the item did not publish because it was no smaller. */
export async function disposeStage(
  task: Task,
  stage: { file: string; dispose(): Promise<string | undefined> },
  unused?: string,
): Promise<void> {
  let kept: string | undefined;
  try {
    kept = await stage.dispose();
  } catch (error) {
    task.job.errors.push({ path: path.dirname(stage.file), message: errorMessage(error) });
    return;
  }
  if (!kept) return;
  if (task.actor === 'agent') {
    task.job.errors.push({
      path: kept,
      message: 'Temporary content was kept here. Moving it to Trash needs a separate review.',
    });
    return;
  }
  // The stage keeps its contents' names wherever cleanup moved it.
  const copy = unused && path.join(kept, path.basename(unused));
  task.job.errors.push(
    copy
      ? {
          path: copy,
          message: `The unused optimized copy could not be moved to the Trash, so it was kept at ${copy}.`,
        }
      : {
          path: kept,
          message:
            'Partial temporary content could not be moved to the Trash, so it was kept here for inspection.',
        },
  );
}

/** Outputs made in private and published whole, so a name never holds a partial one. */
export class StagedOutputs {
  constructor(
    private files: LocalFiles,
    private records: JobRecords,
    private publication: Publication,
  ) {}

  /**
   * Makes an output in a private stage beside `destination` and publishes it there; a collision's
   * existing item goes to the Trash only then. The intent naming the stage is synced before
   * anything is written into it, and the stage is cleaned however the item ends.
   */
  async make(
    task: Task,
    source: string,
    destination: string,
    staged: Staged,
    produce: (staging: string) => Promise<Produced>,
  ): Promise<Produced> {
    const stage = await privateStage(path.dirname(destination), staged.prefix, this.files.trash);
    const staging = stage.file + (staged.extension ?? '');
    task.intent = { source, destination, staging };
    let made: Produced | undefined;
    try {
      await this.records.checkpoint(task);
      made = await produce(staging);
      if (made === 'kept') return made;
      checkCancelled(task);
      await this.publication.publish(task, staging, destination, staged.replaced, staged.guard);
      if (task.request.imageBytes !== undefined) task.imagePublished = true;
      return made;
    } finally {
      await disposeStage(task, stage, made === 'kept' ? staging : undefined);
    }
  }
}

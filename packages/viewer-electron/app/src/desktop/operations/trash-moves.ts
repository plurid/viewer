import path from 'node:path';
import { errorMessage } from '@/domain/errors';
import { sameSourceVersion, sourceVersion } from '@/domain/files/inspection';
import { versionIdentity } from '@/domain/files/item-identity';
import { fileCoordination } from '@/desktop/files/file-coordination';
import { entry } from '@/desktop/files/filesystem';
import { unchanged, type Replaced } from '@/desktop/files/item-identity';
import { lstat } from '@/desktop/files/stats';
import { verifyReviewedFile } from '@/desktop/native/reviewed-file';
import type { JobRecords } from './job-records';
import { checkCancelled, type Task } from './job-task';
import type { LocalFiles } from './local-files';
import { outputEvidence, outputProof } from './operation-journal';
import type { TrashProvenance } from './trash-provenance';
import { proofFields } from './undo-steps';

/** A volume without a Trash, as many network shares are. The native adapter reports it as ENOTSUP
 * (Foundation's NSFeatureUnsupportedError), and no other Trash failure carries that code. */
const withoutTrash = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOTSUP';
export class NoTrash extends Error {
  readonly code = 'VIEWER_NO_TRASH';
}

/** Moves a job's item to the Trash once every check on it has passed, and records its way back. */
export class TrashMoves {
  constructor(
    private files: LocalFiles,
    private records: JobRecords,
    private provenance: TrashProvenance,
  ) {}

  /** `replaced` pins a collision's existing item: anything else now at that path is kept. */
  async move(task: Task, file: string, replaced?: Replaced): Promise<void> {
    const receipt = await fileCoordination.run(
      [{ path: file, mode: 'delete' }],
      async (signal) => {
        signal?.throwIfAborted();
        checkCancelled(task);
        const actual = fileCoordination.path(file);
        await this.files.access([actual]);
        signal?.throwIfAborted();
        const review = task.reviews?.get(file);
        if (
          task.actor === 'agent' &&
          (replaced ||
            task.request.kind !== 'trash' ||
            !review?.versions.some((item) => item.path === file))
        )
          throw new Error(
            'Review the exact items and folder contents before moving them to Trash.',
          );
        if (replaced && !unchanged(await lstat(actual), replaced))
          throw new Error(
            'The existing item changed after Replace was chosen, so it was kept. Retry to review it again.',
          );
        const applies = (item: { path: string }) =>
          item.path === file || item.path.startsWith(file + path.sep);
        const versions = replaced
          ? task.request.expectedSources?.filter(applies)
          : review?.versions;
        const contents = replaced
          ? task.request.expectedContents?.filter(applies)
          : review?.contents;
        for (const expected of versions ?? []) {
          const current = fileCoordination.path(expected.path);
          await this.files.access([current]);
          const selected = await entry(current);
          if (!sameSourceVersion(expected.version, sourceVersion(selected)))
            throw new Error('The source changed after review. This item was not moved to Trash.');
          if (
            task.actor === 'agent' &&
            selected.kind === 'directory' &&
            !contents?.some((item) => item.path === expected.path)
          )
            throw new Error('Review the exact folder contents before moving them to Trash.');
        }
        // A folder's version misses nested edits; the contents a person reviewed are compared here,
        // where nothing else can change them before the move. Compared only at approval, a Trash
        // queued behind other work ran on whatever the folder held by then.
        for (const expected of contents ?? []) {
          const current = fileCoordination.path(expected.path);
          await this.files.access([current]);
          if ((await outputProof(current)) !== expected.proof)
            throw new Error('The contents changed after review. This item was not moved to Trash.');
        }
        signal?.throwIfAborted();
        if (task.reviewedFile) await verifyReviewedFile({ ...task.reviewedFile, path: actual });
        return this.files.trash(actual, task.reviewedFile).catch((error: unknown) => {
          if (withoutTrash(error))
            throw new NoTrash(
              `${path.basename(file)} was not moved: this volume has no Trash, and Viewer never deletes items.`,
            );
          throw error;
        });
      },
      task.abort.signal,
    );
    if (!receipt) return;
    try {
      await this.files.receiptAccess(receipt, async () => {
        const info = await lstat(receipt.path);
        const identity = versionIdentity(info);
        await this.provenance.trashed({
          file: receipt.path,
          originalPath: file,
          identity,
          modified: info.mtimeMs,
          size: info.size,
        });
        const evidence = await outputEvidence(receipt.path);
        // Too large to prove unchanged, so there is no Undo; said, as a missing bookmark is.
        if (!evidence.proof)
          throw new Error(
            'it holds more than 10,000 items, too many to check before putting them back.',
          );
        task.undo.push({
          from: receipt.path,
          to: file,
          trash: true,
          bookmark: receipt.bookmark,
          directory: receipt.directory,
          ...proofFields(evidence),
          identity,
          modified: info.mtimeMs,
          size: info.size,
        });
      });
    } catch (error) {
      // The item is already in the Trash. Report the missing Undo record rather
      // than presenting a completed move as a failure.
      task.job.errors.push({
        path: file,
        message:
          `Moved to the Trash at ${receipt.path}, but this move can’t be undone: ${errorMessage(error)}`.slice(
            0,
            4000,
          ),
      });
    }
    await this.records.checkpoint(task);
  }
}

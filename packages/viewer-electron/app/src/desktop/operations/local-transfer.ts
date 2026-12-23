import path from 'node:path';
import { readdir } from 'node:fs/promises';
import { matchesVersionIdentity, sameDevice } from '@/domain/files/item-identity';
import { fileCoordination } from '@/desktop/files/file-coordination';
import { exists } from '@/desktop/files/filesystem';
import type { Replaced } from '@/desktop/files/item-identity';
import { lstat, stat } from '@/desktop/files/stats';
import {
  copyTree,
  createDeferredMetadata,
  syncDirectories,
  type CopyFingerprint,
} from './file-transfer';
import { reportRenameRecovery } from './job-outcome';
import type { JobRecords } from './job-records';
import { checkCancelled, type Task } from './job-task';
import type { LocalFiles } from './local-files';
import type { Publication } from './publication';
import { removeEmptyDirectory, unlinkVerified } from './removal';
import { checkPins } from './review-checks';
import { disposeStage } from './staged-outputs';
import { privateStage } from './staging';
import { transferJob } from './transfer-job';

/**
 * Copies or moves an item between folders of this Mac. A move within a volume renames it; between
 * volumes the copy is whole, checked and on permanent storage before anything of the original goes.
 */
export class LocalTransfer {
  constructor(
    private files: LocalFiles,
    private records: JobRecords,
    private publication: Publication,
  ) {}

  /** Whether the item itself moved, rather than a copy of it. */
  async run(
    task: Task,
    source: string,
    destination: string,
    move: boolean,
    replaced?: Replaced,
  ): Promise<boolean> {
    // The reviewed source is checked again inside the claim that publishes it (see checkPins).
    const guard = () => checkPins(task, source, this.files.access);
    if (move && sameDevice(await lstat(source), await stat(path.dirname(destination)))) {
      try {
        await this.publication.publish(task, source, destination, replaced, guard);
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
        reportRenameRecovery(task, error, destination);
      }
    }
    if (move && task.actor === 'agent')
      throw new Error(
        'Moving between volumes removes the original. Copy it and request a separate Trash review.',
      );
    const stage = await privateStage(
      path.dirname(destination),
      '.viewer-transfer-',
      this.files.trash,
    );
    const staging = stage.file;
    task.intent = { source, destination, staging };
    const fingerprints: CopyFingerprint[] = [];
    const deferred = createDeferredMetadata();
    try {
      if (move || replaced) await this.records.checkpoint(task);
      else await this.records.checkpointCopy(task, source);
      // a move removes its sources once this copy is on permanent storage; a copy keeps them
      await copyTree(
        transferJob(task, this.records),
        source,
        staging,
        fingerprints,
        this.files.access,
        move ? 'flushed' : 'written',
        deferred,
      );
      checkCancelled(task);
      // Do not clobber a file created while the transfer was in flight.
      if (!replaced && (await exists(destination)))
        throw new Error(
          'A file appeared at the destination during the transfer. Retry to choose a collision action.',
        );
      await this.publication.publish(task, staging, destination, replaced, guard);
      await deferred.apply(destination);
      if (move) await this.removeOriginals(task, destination, fingerprints);
      return false;
    } finally {
      await deferred.close();
      await disposeStage(task, stage);
    }
  }
  /** The last step of a move between volumes: every original is checked first, and again as it
   * goes, so one that changed stays. */
  private async removeOriginals(
    task: Task,
    destination: string,
    fingerprints: readonly CopyFingerprint[],
  ): Promise<void> {
    for (const fingerprint of fingerprints) {
      const info = await lstat(fingerprint.file);
      if (
        !matchesVersionIdentity(info, fingerprint.identity) ||
        info.mtimeMs !== fingerprint.info.mtimeMs ||
        info.ctimeMs !== fingerprint.info.ctimeMs ||
        info.size !== fingerprint.info.size ||
        (fingerprint.children &&
          JSON.stringify((await readdir(fingerprint.file)).sort()) !==
            JSON.stringify(fingerprint.children))
      )
        throw new Error(
          'Source changed during the move. The completed copy and the original have both been kept.',
        );
    }
    // The copy's directory entries must be durable on its volume before any
    // original is removed from the other volume.
    await syncDirectories(destination);
    // Remove only the copied entries. A newly created child keeps its directory
    // nonempty, so it survives even if it appears after validation.
    for (const fingerprint of [...fingerprints].reverse()) {
      await fileCoordination.run(
        [{ path: fingerprint.file, mode: 'delete' }],
        async (signal) => {
          signal?.throwIfAborted();
          checkCancelled(task);
          const file = fileCoordination.path(fingerprint.file);
          await this.files.access([file]);
          const current = await lstat(file);
          if (
            !matchesVersionIdentity(current, fingerprint.identity) ||
            (!current.isDirectory() &&
              (current.ctimeMs !== fingerprint.info.ctimeMs ||
                current.size !== fingerprint.info.size))
          )
            throw new Error(
              'Source changed during the move. The completed copy and remaining original items have been kept.',
            );
          if (current.isDirectory()) await removeEmptyDirectory(file);
          else await unlinkVerified(file);
        },
        task.abort.signal,
      );
    }
  }
}

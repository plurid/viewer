import {
  matchesVersionIdentity,
  missingTemporalEvidence,
  olderCreationMessage,
  olderIdentityMessage,
  readTemporalIdentity,
} from '@/domain/files/item-identity';
import type { OperationRequest } from '@/domain/contracts';
import type { FileChange } from '@/domain/files/changes';
import { sourceVersion } from '@/domain/files/inspection';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import { fileCoordination } from '@/desktop/files/file-coordination';
import { entry, exists } from '@/desktop/files/filesystem';
import { assertLocalPath } from '@/desktop/files/local-path';
import { lstat } from '@/desktop/files/stats';
import { publish } from './file-transfer';
import { reportRenameRecovery } from './job-outcome';
import { ReceiptFailure, type JobRecords } from './job-records';
import { assertLocalOperation } from './job-request';
import type { Task } from './job-task';
import type { LocalFiles } from './local-files';
import { matchesOutputProof } from './operation-journal';
import type { Publication } from './publication';
import { renameExclusive } from './rename-exclusive';
import type { ServerServices } from './server-transfers';
import type { TrashProvenance } from './trash-provenance';
import { withStep } from './undo-steps';

/** Takes back what a job did, a step at a time, once every step is known to be possible. */
export class JobUndo {
  constructor(
    private files: LocalFiles,
    private records: JobRecords,
    private publication: Publication,
    private provenance: TrashProvenance,
    private servers: ServerServices,
    private filesChanged: (changes: FileChange[]) => void,
  ) {}

  async run(task: Task | undefined): Promise<void> {
    if (!task?.job.undoable) throw new Error('This operation cannot be undone.');
    if (task.remoteUndo) return this.undoRemoteTask(task);
    assertLocalOperation(task.request);
    await this.checkLocalUndo(task);
    await this.undoLocalSteps(task);
    task.job.undoable = false;
    delete task.job.historyOrder;
    // Redo may only act on the very items Undo put back.
    const expectedSources: NonNullable<OperationRequest['expectedSources']> = [];
    for (const file of task.request.sources)
      try {
        expectedSources.push({ path: file, version: sourceVersion(await entry(file)) });
      } catch {
        // A source that is absent after Undo (a created output) needs no pin.
      }
    // An agent approval's contents pins are not carried over: Redo is the person's own, pinned to
    // what Undo put back. A save kept no text to write again.
    // Nor is a password kept: its ticket was good for one job.
    if (
      task.request.textSHA256 === undefined &&
      task.request.imageBytes === undefined &&
      task.request.passwordTicket === undefined
    ) {
      task.redo = {
        ...task.request,
        expectedSources,
        expectedContents: undefined,
        preparedTransforms: undefined,
      };
      task.job.redoable = true;
    }
    this.records.emit(task);
    await this.records.checkpoint(task);
    await this.records.compact(task);
  }
  /**
   * Checks every step of a job's Undo on this Mac before any is taken, so a known conflict never
   * produces a partial Undo.
   */
  private async checkLocalUndo(task: Task): Promise<void> {
    task.undo.forEach((step) => {
      assertLocalPath(step.from);
      assertLocalPath(step.to);
    });
    await this.files.access(
      task.undo.flatMap((step) =>
        step.trash ? [step.to] : step.remove ? [step.from] : [step.from, step.to],
      ),
    );
    for (const step of task.undo) {
      if (!readTemporalIdentity(step.identity)) throw new Error(olderIdentityMessage);
      if (missingTemporalEvidence(step.identity)) throw new Error(olderCreationMessage);
      await withStep(this.files, step, async () => {
        const info = await lstat(step.from);
        if (
          !matchesVersionIdentity(info, step.identity) ||
          (!info.isDirectory() && (info.mtimeMs !== step.modified || info.size !== step.size))
        )
          throw new Error(`Cannot undo: ${step.from} changed since the operation.`);
        if (step.proof) {
          const proof = await matchesOutputProof(
            step.from,
            step.proof,
            step.proofVersion,
            step.proofSynthetic,
            step.proofBirthtime,
          );
          if (proof.failure === 'legacy-identity') throw new Error(olderCreationMessage);
          if (!proof.matches)
            throw new Error(
              `Cannot undo: ${step.from} or its contents changed since the operation.`,
            );
        }
        if (!step.remove && (await exists(step.to))) {
          const destination = await lstat(step.to);
          const willVacate = task.undo
            .slice(task.undo.indexOf(step) + 1)
            .some((other) => other.from === step.to);
          if (
            !willVacate &&
            (!step.caseOnly || !matchesVersionIdentity(destination, step.identity))
          )
            throw new Error(`Cannot undo: ${step.to} already exists.`);
        }
      });
    }
  }
  /** Takes a job's Undo steps on this Mac, the last first, each recorded as it is taken. */
  private async undoLocalSteps(task: Task): Promise<void> {
    for (const step of [...task.undo].reverse()) {
      task.intent = { source: step.from, destination: step.remove ? undefined : step.to };
      try {
        await this.records.checkpoint(task);
        await withStep(this.files, step, () =>
          fileCoordination.run(
            step.remove
              ? [{ path: step.from, mode: 'delete' }]
              : [
                  { path: step.from, mode: 'move' },
                  { path: step.to, mode: 'write' },
                ],
            async (signal) => {
              signal?.throwIfAborted();
              await this.files.access(step.remove ? [step.from] : [step.from, step.to]);
              const current = await lstat(step.from);
              if (
                !matchesVersionIdentity(current, step.identity) ||
                (!current.isDirectory() &&
                  (current.size !== step.size || current.mtimeMs !== step.modified))
              )
                throw new Error(`Cannot undo: ${step.from} changed since the operation.`);
              if (
                step.proof &&
                !(
                  await matchesOutputProof(
                    step.from,
                    step.proof,
                    step.proofVersion,
                    step.proofSynthetic,
                    step.proofBirthtime,
                  )
                ).matches
              )
                throw new Error(`Cannot undo: ${step.from} changed since the operation.`);
              if (step.remove) await this.files.trash(step.from);
              else if (step.caseOnly && (await exists(step.to)))
                await this.publication.changeCase(step.from, step.to);
              // A Trash bookmark authorizes its item without access to browse its parent.
              // Native restoration preserves that boundary and the source's metadata.
              else if (step.trash && process.platform === 'darwin')
                await renameExclusive(
                  fileCoordination.path(step.from),
                  fileCoordination.path(step.to),
                  fileCoordination.purpose(),
                  signal,
                );
              else await publish(step.from, step.to, this.files.access);
            },
          ),
        );
      } catch (error) {
        if (!(error instanceof ReceiptFailure)) {
          const priorErrors = task.job.errors.length;
          reportRenameRecovery(task, error, step.to || step.from);
          if (task.job.errors.length > priorErrors) this.records.emit(task);
        }
        // Only a process exit leaves an Undo step's outcome unknown; a refused step clears its
        // intent so the next launch keeps the job completed and undoable.
        task.intent = undefined;
        if (!(error instanceof ReceiptFailure)) await this.records.checkpoint(task).catch(() => {});
        throw error;
      }
      if (!step.remove) this.filesChanged([{ source: step.from, destination: step.to }]);
      if (step.trash) {
        await this.provenance.left(step.from);
      }
      task.undo.splice(task.undo.indexOf(step), 1);
      task.intent = undefined;
      await this.records.checkpoint(task, false);
    }
  }
  /**
   * Undo on a server. Every step is checked before any item is renamed back: the connection is
   * ready, the item is still what the job left, its earlier name is free and its folder is still
   * there. An item the job made goes to the Trash of the account there. A refused Undo changes
   * nothing and stays offered, as after a lost connection. A copy or move between this Mac and a
   * server has steps on both: all are checked first, then the side its originals came from is put
   * back before the copies on the other go to the Trash, so no item is ever in neither place.
   */
  private async undoRemoteTask(task: Task): Promise<void> {
    const remote = this.servers.executor;
    if (!remote) throw new Error('Server connections are not available in this build.');
    const steps = task.remoteUndo ?? [];
    if (task.undo.length) await this.checkLocalUndo(task);
    await remote.checkAll(steps);
    const macFirst = !!task.undo.length && !hasRemoteLocationScheme(task.request.sources[0] ?? '');
    if (macFirst) await this.undoLocalSteps(task);
    for (const step of [...steps].reverse()) {
      try {
        if ('made' in step) {
          // where the Trash holds the item is known once the Trash has chosen a name for it
          await remote.undo(step, undefined, async (destination) => {
            step.undoing = destination;
            task.intent = { source: step.made, destination };
            await this.records.checkpoint(task);
          });
        } else {
          task.intent = { source: step.from, destination: step.to };
          await this.records.checkpoint(task);
          await remote.undo(step);
        }
      } catch (error) {
        // a step whose answer was lost is checked again by the next Undo, which finds it done
        task.intent = undefined;
        if (!(error instanceof ReceiptFailure)) await this.records.checkpoint(task).catch(() => {});
        throw error;
      }
      steps.splice(steps.indexOf(step), 1);
      task.intent = undefined;
      await this.records.checkpoint(task, false);
    }
    if (task.undo.length) await this.undoLocalSteps(task);
    task.job.undoable = false;
    delete task.job.historyOrder;
    this.records.emit(task);
    await this.records.checkpoint(task);
    await this.records.compact(task);
  }
}

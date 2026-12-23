import { assertLocalPath } from '@/desktop/files/local-path';
import { matchesVersionIdentity, versionIdentity } from '@/domain/files/item-identity';
import type { TrashOrigin } from '@/domain/files/trash';
import { lstat } from '@/desktop/files/stats';
import path from 'node:path';
import type { Task, UndoStep } from './job-task';
import type { JobRecords } from './job-records';
import type { RemoteSteps } from './remote-replace';
import type { LocalFiles } from './local-files';
import { matchesOutputProof, outputEvidence, type OutputEvidence } from './operation-journal';

/** Reaches a step's item: one in the Trash through the receipt of its move there. */
export function withStep<T>(files: LocalFiles, step: UndoStep, work: () => Promise<T>): Promise<T> {
  assertLocalPath(step.from);
  assertLocalPath(step.to);
  return step.trash
    ? files.receiptAccess(
        { path: step.from, directory: !!step.directory, bookmark: step.bookmark },
        work,
      )
    : work();
}
/** An item's proof as a step records it. */
export function proofFields({
  proof,
  proofVersion,
  proofSynthetic,
  proofBirthtime,
}: OutputEvidence): Pick<UndoStep, 'proof' | 'proofVersion' | 'proofSynthetic' | 'proofBirthtime'> {
  return {
    proof,
    ...(proofVersion === 2 ? { proofVersion } : {}),
    ...(proofSynthetic ? { proofSynthetic } : {}),
    ...(proofBirthtime ? { proofBirthtime } : {}),
  };
}
/** The step that puts an item now at `from` back at `to`. */
export async function movedStep(from: string, to: string): Promise<UndoStep> {
  const info = await lstat(from);
  return {
    from,
    to,
    identity: versionIdentity(info),
    modified: info.mtimeMs,
    size: info.size,
  };
}
/** The Undo of an item a job made: to the Trash, once it is proven unchanged. Whether it has one:
 * an item too large to prove unchanged has none. */
export async function addMadeStep(task: Task, destination: string): Promise<boolean> {
  const evidence = await outputEvidence(destination);
  if (!evidence.proof) return false;
  const info = await lstat(destination);
  task.undo.push({
    from: destination,
    to: '',
    remove: true,
    ...proofFields(evidence),
    identity: versionIdentity(info),
    modified: info.mtimeMs,
    size: info.size,
  });
  return true;
}
/** `addMadeStep`, naming an item without an Undo in what the job says once it ends. */
export async function recordMade(task: Task, destination: string): Promise<void> {
  if (!(await addMadeStep(task, destination))) (task.unproven ??= []).push(destination);
}
/** Whether `file` is still what the step that made it recorded. */
export async function matchesMadeStep(step: UndoStep, file: string): Promise<boolean> {
  const current = await lstat(file).catch(() => undefined);
  if (
    !current ||
    current.isSymbolicLink() ||
    !matchesVersionIdentity(current, step.identity) ||
    current.mtimeMs !== step.modified ||
    current.size !== step.size
  )
    return false;
  return (
    await matchesOutputProof(
      file,
      step.proof!,
      step.proofVersion,
      step.proofSynthetic,
      step.proofBirthtime,
    )
  ).matches;
}
/** Where the items a job moved to the Trash were before. */
export function trashOriginsOf({ undo }: Task): TrashOrigin[] {
  return undo
    .filter((step) => step.trash && path.isAbsolute(step.to))
    .map((step) => ({
      file: step.from,
      originalPath: step.to,
      identity: step.identity,
      modified: step.modified,
      size: step.size,
    }));
}
/** A step taken before the job ends, as a Replace's first, is in its record at once. */
export function serverSteps(records: JobRecords, task: Task): RemoteSteps {
  return {
    add: async (step) => {
      task.remoteUndo?.push(step);
      await records.checkpoint(task);
    },
    drop: async (step) => {
      const index = task.remoteUndo?.indexOf(step) ?? -1;
      if (index >= 0) task.remoteUndo!.splice(index, 1);
      await records.checkpoint(task);
    },
  };
}

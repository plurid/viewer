import path from 'node:path';
import { realpath } from 'node:fs/promises';
import { sameSourceVersion, sourceVersion } from '@/domain/files/inspection';
import { fileCoordination } from '@/desktop/files/file-coordination';
import { entry } from '@/desktop/files/filesystem';
import type { Access } from './file-transfer';
import type { Task } from './job-task';
import { inSystemTrash } from './trash-locations';

/** The reviewed versions of `source` and what it holds: checked as its item starts, again once a
 * collision is decided and inside the claim that publishes it. Checked only at the start, a source
 * edited while its collision prompt was open was copied or moved. */
export async function checkPins(task: Task, source: string, access: Access): Promise<void> {
  const destination = task.request.reviewedDestination;
  if (destination) {
    await access([destination.path]);
    const info = await entry(destination.path);
    if (
      info.kind !== 'directory' ||
      info.identity !== destination.identity ||
      (await realpath(destination.path)) !== destination.path
    )
      throw new Error('The output folder changed after review. Choose it again before exporting.');
  }
  const versions = source ? task.reviews?.get(source)?.versions : task.request.expectedSources;
  for (const expected of versions ?? []) {
    const current = fileCoordination.path(expected.path);
    await access([current]);
    if (!sameSourceVersion(expected.version, sourceVersion(await entry(current))))
      throw new Error('The source changed after review. Prepare a new plan.');
  }
}
/** An agent's output never goes into a Trash, by whichever way its folder is reached. */
export async function checkAgentOutput(task: Task, destination: string): Promise<void> {
  if (task.actor !== 'agent') return;
  const target = fileCoordination.path(destination);
  const folder = await realpath(path.dirname(target));
  if (inSystemTrash(path.join(folder, path.basename(target))))
    throw new Error(
      'Agents cannot use the Trash as a destination. Request a separate Trash review.',
    );
}

import { formatBytes } from '@/domain/files/entries';
import { tr } from '@/domain/language/text';
import { confirmNatively } from '@/desktop/native/native-confirmation';
import type { ReviewedFile } from '@/desktop/native/reviewed-file';
import type { AgentDispatches } from './agent-dispatch';
import type { WindowRecords } from './window-records';

interface ReviewPorts {
  records: Pick<WindowRecords, 'get'>;
  dispatches: Pick<AgentDispatches, 'isAgentDriven'>;
  trash(reviewed: ReviewedFile): Promise<unknown>;
}

/**
 * Moves one of Viewer's own files to the Trash once the person has reviewed it. The window that
 * asked must still be open, answering and the person's, before the question and after it.
 */
export async function reviewPrivateTrash(
  ports: ReviewPorts,
  owner: number,
  item: 'command receipt' | 'unfinished speech download',
  reviewed: ReviewedFile,
): Promise<boolean> {
  const record = ports.records.get(owner);
  const available = () =>
    record &&
    ports.records.get(owner) === record &&
    !record.window.isDestroyed() &&
    !record.stopped &&
    !ports.dispatches.isAgentDriven(owner);
  if (!record || !available()) throw new Error('Review the file in its original window.');
  const detail =
    item === 'command receipt'
      ? tr(
          'This file contains the command, saved output and run details. Moving it leaves the command’s results in place.',
        )
      : tr(
          'Only this unfinished model file will move. Viewer keeps installed models and the original import file.',
        );
  const confirmed = await confirmNatively(
    record.window,
    item === 'command receipt'
      ? tr('Move this command receipt to the Trash?')
      : tr('Move this unfinished speech download to the Trash?'),
    `${reviewed.path}\n${formatBytes(reviewed.version.size)}\n\n${detail}`,
    tr('Move to Trash'),
  );
  if (!confirmed) return false;
  if (!available()) throw new Error('The review window changed. The file was kept.');
  await ports.trash(reviewed);
  return true;
}

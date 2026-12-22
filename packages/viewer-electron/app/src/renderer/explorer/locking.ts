import { tr } from '@/domain/language/text';
import type { FileEntry } from '@/domain/contracts';
import { plural } from '@/domain/plural';
import { announce } from '@/renderer/state/core';

/** The most items locked or unlocked at a time: each is read and saved on its own. */
export const lockLimit = 500;

/**
 * Sets the lock Finder shows as Locked. Each item is saved with the revision just read, so a change
 * made elsewhere meanwhile is refused, not replaced. Returns the paths that changed.
 */
async function setLock(paths: readonly string[], locked: boolean): Promise<string[]> {
  const changed: string[] = [];
  try {
    for (const path of paths) {
      const information = await window.viewer.fileInformation(path);
      if (information.locked === locked) continue;
      if (!information.canEdit)
        throw new Error(
          tr(locked ? 'Only the owner can lock “{name}”.' : 'Only the owner can unlock “{name}”.', {
            name: nameOf(path),
          }),
        );
      await window.viewer.fileInformationUpdate(path, information.revision, { locked });
      changed.push(path);
    }
  } finally {
    // said even when a later item is refused: what did change can be undone
    if (changed.length) report(changed, locked);
  }
  return changed;
}

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

function report(changed: readonly string[], locked: boolean): void {
  const what =
    changed.length === 1
      ? tr('“{name}”', { name: nameOf(changed[0]!) })
      : plural(changed.length, 'item');
  announce(`${locked ? tr('Locked') : tr('Unlocked')} ${what}.`, async () => {
    await setLock(changed, !locked);
  });
}

/** Locks or unlocks the selected items, with Undo. */
export async function lockItems(entries: readonly FileEntry[], locked: boolean): Promise<void> {
  if (entries.length > lockLimit)
    throw new Error(
      tr(
        locked
          ? 'Select {lockLimit} items or fewer to lock at once.'
          : 'Select {lockLimit} items or fewer to unlock at once.',
        { lockLimit },
      ),
    );
  const changed = await setLock(
    entries.map((entry) => entry.path),
    locked,
  );
  if (!changed.length)
    announce(
      entries.length === 1
        ? tr(locked ? 'It is already locked.' : 'It is already unlocked.')
        : tr(locked ? 'They are already locked.' : 'They are already unlocked.'),
    );
}

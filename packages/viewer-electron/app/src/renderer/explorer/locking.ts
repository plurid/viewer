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
        throw new Error(`Only the owner can ${locked ? 'lock' : 'unlock'} “${nameOf(path)}”.`);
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
  const what = changed.length === 1 ? `“${nameOf(changed[0]!)}”` : plural(changed.length, 'item');
  announce(`${locked ? 'Locked' : 'Unlocked'} ${what}.`, async () => {
    await setLock(changed, !locked);
  });
}

/** Locks or unlocks the selected items, with Undo. */
export async function lockItems(entries: readonly FileEntry[], locked: boolean): Promise<void> {
  if (entries.length > lockLimit)
    throw new Error(`Select ${lockLimit} items or fewer to ${locked ? 'lock' : 'unlock'} at once.`);
  const changed = await setLock(
    entries.map((entry) => entry.path),
    locked,
  );
  if (!changed.length)
    announce(
      entries.length === 1
        ? `It is already ${locked ? 'locked' : 'unlocked'}.`
        : `They are already ${locked ? 'locked' : 'unlocked'}.`,
    );
}

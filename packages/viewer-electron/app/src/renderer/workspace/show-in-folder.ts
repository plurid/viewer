import type { FileEntry } from '@/domain/contracts';
import { parentPath } from '@/domain/workspaces/planes';
import { revealFile } from '@/renderer/explorer/anchors';
import { activeWorkspace, getState } from '@/renderer/state/store';
import type { WorkspaceController } from './context';
import { browseSession, updateBrowseSession } from './sessions';

/** How long a folder may take to list its items before they are only selected, not scrolled to. */
const listingDeadline = 5000;

/** The files by folder, in the order they came. A volume has no folder: it opens as itself. */
function byFolder(entries: readonly FileEntry[]): Map<string, FileEntry[]> {
  const folders = new Map<string, FileEntry[]>();
  for (const entry of entries) {
    const parent = parentPath(entry.path);
    const top = parent === entry.path;
    const items = folders.get(parent) ?? [];
    folders.set(parent, items);
    if (!top) items.push(entry);
  }
  return folders;
}

/**
 * Shows files selected in their folders, as another app's Show in Finder asks: in a files plane that
 * is on the folder already, or in a new one, so no plane loses its place.
 */
export async function showInFolder(
  paths: readonly string[],
  controller: Pick<WorkspaceController, 'newRootFolder' | 'focusPane'>,
): Promise<void> {
  const workspaceID = activeWorkspace().id;
  const entries: FileEntry[] = [];
  for (const path of paths) entries.push(await window.viewer.stat(path));
  for (const [folder, items] of byFolder(entries)) {
    if (activeWorkspace().id !== workspaceID) return;
    const shown = activeWorkspace().panes.find(
      (pane) => pane.type === 'folder' && pane.path === folder,
    );
    if (shown) controller.focusPane(shown.id, { activate: true });
    else controller.newRootFolder({ workspaceID, path: folder });
    const paneID = shown?.id ?? getState().activePane;
    const last = items.at(-1);
    if (!paneID || !last) continue;
    const cache = new Map(browseSession(paneID, folder).cache);
    for (const entry of items) cache.set(entry.path, entry);
    updateBrowseSession(paneID, folder, {
      selection: items.map((entry) => entry.path),
      anchor: items[0]!.path,
      cursor: last.path,
      cache,
      columnScope: folder,
      columnDirectory: folder,
    });
    await scrollTo(paneID, folder, items[0]!.path);
  }
}

/** Waits for the folder's list; a file its filters or hidden files leave out is not an error. */
async function scrollTo(paneID: string, folder: string, file: string): Promise<void> {
  const deadline = performance.now() + listingDeadline;
  while (performance.now() < deadline) {
    if (!activeWorkspace().panes.some((pane) => pane.id === paneID && pane.path === folder)) return;
    try {
      await revealFile(paneID, file);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

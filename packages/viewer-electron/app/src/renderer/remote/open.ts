import type { FileEntry } from '../../domain/contracts';
import { remoteBaseName, remoteParent } from '../../domain/remote/location';
import { activeWorkspace, getState, navigate } from '../state/store';
import type { WorkspaceController } from '../workspace/context';

/** A server folder as an entry to open: only its place is known before it is listed. */
export function serverFolderEntry(location: string): FileEntry {
  return {
    path: location,
    name: remoteBaseName(location),
    parent: remoteParent(location),
    extension: '',
    kind: 'directory',
    directory: true,
    size: 0,
    modified: 0,
    created: 0,
    hidden: false,
    mime: 'inode/directory',
    identity: '',
  };
}

/** Whether a listed server item opens as a file: a regular file, or a link that leads to one. */
export function opensAsServerFile(entry: FileEntry): boolean {
  return !entry.directory && (entry.kind === 'file' || (entry.kind === 'symlink' && !entry.error));
}

/** Shows a server's file in a preview plane beside the folder it was opened from. */
export async function openServerFile(
  entry: FileEntry,
  workspace: Pick<WorkspaceController, 'open'>,
  paneID: string,
): Promise<void> {
  await workspace.open(entry, paneID);
}

/** Shows a server's folder in the files plane the person is in, or in a new one. */
export async function openServerFolder(
  location: string,
  workspace: Pick<WorkspaceController, 'open' | 'focusPane'>,
  paneID?: string,
): Promise<void> {
  const target = activeWorkspace().panes.find(
    (item) => item.id === (paneID ?? getState().activePane),
  );
  if (target?.type === 'folder') {
    navigate(target.id, location);
    workspace.focusPane(target.id);
    return;
  }
  await workspace.open(serverFolderEntry(location), undefined, { browse: true });
}

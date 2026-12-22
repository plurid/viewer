import { tr } from '@/domain/language/text';
import type { FileEntry } from '@/domain/contracts';
import { sameSourceVersion, sourceVersion } from '@/domain/files/inspection';
import { trashLocation, trashPersonOnly } from '@/domain/files/trash';
import { currentAgentDispatch } from '@/renderer/app/agent-dispatch';
import { sendWindowEvent } from '@/renderer/app/window-events';
import { needsFolderAccess } from '@/domain/files/access';
import { activeWorkspace, getState, navigate } from '@/renderer/state/store';
import { requestRefresh } from '@/renderer/state/refresh';
import type { WorkspaceController } from './context';

/** Permission recovery keeps the workspace/plane captured before the native
 * dialog. A cancelled or stale request must not replace a different folder. */
export async function openWorkspacePath(
  path: string,
  target: Parameters<WorkspaceController['openPath']>[1],
  controller: Pick<WorkspaceController, 'open' | 'focusPane'>,
): Promise<boolean> {
  const workspaceID = target?.workspaceID ?? activeWorkspace().id;
  const paneID = target?.paneID ?? getState().activePane;
  const origin = activeWorkspace().panes.find((pane) => pane.id === paneID);
  const current = () => {
    if (activeWorkspace().id !== workspaceID) return false;
    const pane = activeWorkspace().panes.find((pane) => pane.id === paneID);
    return !paneID || (!!pane && pane.path === origin?.path);
  };
  if (!current()) return false;
  if (path === trashLocation) {
    if (currentAgentDispatch() || target?.modelRequest) throw new Error(trashPersonOnly);
    sendWindowEvent('viewer:trash');
    return true;
  }
  let entry: FileEntry;
  try {
    entry = await window.viewer.stat(path);
  } catch (error) {
    if (!target?.directory || !needsFolderAccess((error as { code?: string }).code)) throw error;
    if (!current()) return false;
    const selected = await window.viewer.chooseFolder(path, true);
    if (!selected || !current()) return false;
    entry = await window.viewer.stat(selected);
    requestRefresh();
  }
  if (!current()) return false;
  if (target?.match) {
    const { paper, library } = target.match;
    const origin = await window.viewer.stat(library.path);
    if (!current()) return false;
    if (
      entry.kind !== 'file' ||
      entry.extension.toLowerCase() !== 'pdf' ||
      entry.path !== paper.path ||
      origin.path !== library.path ||
      origin.kind !== 'file' ||
      !sameSourceVersion(sourceVersion(paper), sourceVersion(entry)) ||
      !sameSourceVersion(sourceVersion(library), sourceVersion(origin))
    )
      throw new Error(
        tr('The paper or its library changed. Refresh the index before opening the PDF.'),
      );
  }
  const pane = activeWorkspace().panes.find((pane) => pane.id === paneID);
  if (target?.referenceKey && (entry.kind !== 'file' || entry.extension.toLowerCase() !== 'pdf'))
    throw new Error(tr('The matching PDF changed. Reopen the bibliography and try again.'));
  if (entry.directory && pane?.type === 'folder' && !target?.linked && !target?.another) {
    navigate(pane.id, entry.path);
    controller.focusPane(pane.id);
  } else
    await controller.open(entry, pane?.id, {
      ...(target?.referenceKey &&
      (pane?.type === 'preview' || (pane?.type === 'collection' && target.match))
        ? { reference: { path: target.match?.library.path ?? pane.path, key: target.referenceKey } }
        : {}),
      another: target?.another,
      link: target?.link,
      activate: target?.activate,
      edit: target?.edit,
    });
  return true;
}

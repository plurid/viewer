import { tr } from '@/domain/language/text';
import { useCallback, useContext, useSyncExternalStore } from 'react';
import type { FileEntry } from '@/domain/contracts';
import { WorkspaceContext } from './context';
import { activeWorkspace, useViewer } from '@/renderer/state/store';
import { Icon } from '@/renderer/ui/Icon';
const emptySubscription = () => () => {};
export function LinkedPlaneButton({ paneID, entry }: { paneID?: string; entry: FileEntry }) {
  const workspace = useContext(WorkspaceContext);
  useViewer((state) => activeWorkspace(state).panes);
  const { path, directory, extension } = entry;
  const snapshot = useCallback(
    () => (paneID ? workspace?.linkedPaneID(paneID, { path, directory, extension }) : undefined),
    [workspace, paneID, path, directory, extension],
  );
  const id = useSyncExternalStore(workspace?.subscribeLinks ?? emptySubscription, snapshot);
  if (!id) return null;
  return (
    <button
      type="button"
      className="linked-plane-marker"
      // inside a row the list owns the keys: the marker is not a Tab stop of its own
      tabIndex={-1}
      aria-label={tr('View linked plane for {name}', { name: entry.name })}
      title={tr('View linked plane')}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        const live = paneID && workspace?.linkedPaneID(paneID, entry);
        // following the link makes its plane the active one, as clicking it would
        if (live) workspace?.focusPane(live, { activate: true, jump: true });
      }}
    >
      <Icon name="link" size={14} />
    </button>
  );
}

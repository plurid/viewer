import { tr } from '@/domain/language/text';
import { activeWorkspace, saveCollection } from '@/renderer/state/store';
import type { WorkspaceController } from './context';

export function openZotero(workspace: Pick<WorkspaceController, 'openCollection' | 'focusPane'>) {
  const space = activeWorkspace();
  const saved = space.collections?.find((c) => c.kind === 'zotero');
  const pane =
    saved && space.panes.find((p) => p.type === 'collection' && p.collectionID === saved.id);
  if (pane) return workspace.focusPane(pane.id, { jump: true, activate: true });
  if (space.panes.length >= 200) throw new Error(tr('Close a plane before opening another.'));
  const id = saved?.id ?? crypto.randomUUID();
  if (!saved) saveCollection({ kind: 'zotero', id, name: tr('Zotero Library'), sources: [] });
  workspace.openCollection(id);
}

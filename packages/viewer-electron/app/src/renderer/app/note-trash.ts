import type { WorkspaceController } from '@/renderer/workspace/context';
import { finishNoteTrash } from '@/renderer/notes/sessions';
import { savePatch } from '@/renderer/state/core';
import { activeWorkspace, getState } from '@/renderer/state/store';

/** Closes every plane of a note that went to the Trash, and takes it out of saved workspaces. */
export function noteTrashFinished(
  documentID: string,
  trashed: boolean,
  controller: WorkspaceController,
): void {
  finishNoteTrash(documentID, trashed);
  if (!trashed) return;
  for (const pane of activeWorkspace().panes)
    if (pane.type === 'note' && pane.documentID === documentID) controller.closePane(pane.id);
  savePatch({
    workspaces: getState().saved.workspaces.map((space) => {
      const removed = new Set(
        space.panes
          .filter((pane) => pane.type === 'note' && pane.documentID === documentID)
          .map((pane) => pane.id),
      );
      const panes = space.panes.filter((pane) => !removed.has(pane.id));
      return {
        ...space,
        panes,
        roots: space.roots.filter((id) => !removed.has(id)),
        activePane:
          space.activePane && removed.has(space.activePane) ? panes[0]?.id : space.activePane,
        taskAreas: space.taskAreas?.map((area) => ({
          ...area,
          members: area.members.filter(
            (member) =>
              member.reference.kind !== 'note' || member.reference.documentID !== documentID,
          ),
        })),
      };
    }),
  });
}

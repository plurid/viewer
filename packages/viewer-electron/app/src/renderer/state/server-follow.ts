// A plane showing a server file follows a rename of Viewer's, as a plane of this Mac follows its
// file through `file-changes`.
import type { OperationJob } from '../../domain/contracts';
import { pathMapper } from '../../domain/files/changes';
import { serverRenameMoves } from '../../domain/remote/follow';
import { hasRemoteLocationScheme } from '../../domain/remote/location';
import { getState, update } from './core';

/**
 * Moves every preview plane of this window, in any workspace, whose server file a rename of
 * Viewer's took elsewhere, or its Undo took back: the plane goes on showing that file under its
 * name now. Only preview planes move; nothing else that names a server place is rewritten.
 */
export function followServerRenames(before: OperationJob | undefined, job: OperationJob): void {
  const moves = serverRenameMoves(before, job);
  if (!moves.length) return;
  const map = pathMapper(moves);
  const saved = getState().saved;
  let moved = false;
  const workspaces = saved.workspaces.map((space) => {
    const panes = space.panes.map((pane) => {
      if (pane.type !== 'preview' || !hasRemoteLocationScheme(pane.path)) return pane;
      const path = map(pane.path);
      if (path === pane.path) return pane;
      moved = true;
      return { ...pane, path };
    });
    return panes.some((pane, index) => pane !== space.panes[index]) ? { ...space, panes } : space;
  });
  if (moved) update({ ...getState(), saved: { ...saved, workspaces } }, true);
}

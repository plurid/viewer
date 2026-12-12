import { createHash, randomUUID } from 'node:crypto';
import type { SavedState, Workspace, Pane } from '../../domain/contracts';
import type { ProjectLayout } from '../../domain/workspaces/project';
import type { LayoutProposal } from '../../domain/workspaces/definitions/schema';
import { projectMatch } from '../../domain/workspaces/ownership';
import { pruneTileTree } from '../../domain/workspaces/tiling';
import { paneTitle } from '../../domain/workspaces/planes';

type Match = NonNullable<ReturnType<typeof projectMatch>>;

export function layoutProposal(space: Workspace, match: Match): LayoutProposal {
  const { definition, planes } = match;
  const token = createHash('sha256')
    .update(
      JSON.stringify([
        definition.key,
        definition.root,
        definition.basis,
        definition.source,
        planes,
        space.panes.map((p) => [p.id, p.type, p.path]),
      ]),
    )
    .digest('hex');
  return {
    token,
    name: definition.name,
    root: definition.root,
    count: planes.length,
    excluded: space.panes.filter((p) => !planes.includes(p.id)).map((p) => paneTitle(p)),
  };
}

export function learnedLayout(
  space: Workspace,
  state: SavedState,
  match: Match,
  layout?: ProjectLayout,
) {
  const { definition, planes, partial } = match;
  const ids = new Set(planes);
  const panes = space.panes
    .filter((p) => ids.has(p.id))
    .map((pane): Pane => {
      switch (pane.type) {
        case 'preview':
          return { id: pane.id, type: 'preview', path: pane.path, keepSeparate: pane.keepSeparate };
        case 'scratch':
          return { ...pane, bufferID: randomUUID() };
        case 'terminal':
          return {
            id: pane.id,
            type: 'terminal',
            path: pane.path,
            profileID: pane.profileID,
            startOnOpen: false,
          };
        case 'folder':
          return {
            ...pane,
            history: [pane.path],
            historyIndex: 0,
            pair: pane.pair && ids.has(pane.pair) ? pane.pair : undefined,
            pairSync: pane.pair && ids.has(pane.pair) ? pane.pairSync : undefined,
            exploded: pane.exploded && ids.has(pane.exploded) ? pane.exploded : undefined,
          };
        default:
          return pane;
      }
    });
  const tiled = space.tiling?.panes.filter((id) => ids.has(id));
  const activePane = space.activePane && ids.has(space.activePane) ? space.activePane : planes[0];
  // An opaque engine snapshot can still contain links to excluded planes. For mixed projects
  // restore only checked geometry, promoting children whose original parent was excluded.
  const placements =
    partial &&
    layout?.placements
      .filter((item) => ids.has(item.id))
      .map((item) => ({
        ...item,
        parent: item.parent && ids.has(item.parent) ? item.parent : undefined,
      }));
  const workspace: Workspace = {
    id: space.id,
    name: space.name,
    epoch: space.epoch,
    panes,
    activePane,
    spaceColor: space.spaceColor,
    definition: { key: definition.key, basis: definition.basis, source: definition.source },
    roots: partial ? planes : space.roots,
    arrangement: partial ? {} : space.arrangement,
    layout:
      placements && placements.length === planes.length
        ? {
            placements,
            active: activePane,
            docked: layout?.docked && ids.has(layout.docked) ? layout.docked : undefined,
            stacks: layout?.stacks?.filter((stack) => stack.panes.every((id) => ids.has(id))),
          }
        : undefined,
    tiling:
      space.tiling && tiled?.length
        ? {
            ...space.tiling,
            panes: tiled,
            tree: space.tiling.tree && pruneTileTree(space.tiling.tree, ids),
          }
        : undefined,
  };
  const previews = new Set(
    panes.filter((p) => p.type === 'preview').map((p) => space.id + ':' + p.id),
  );
  const positions = {
    previewStates: Object.fromEntries(
      Object.entries(state.previewStates ?? {}).filter(([id]) => previews.has(id)),
    ),
  };
  return { workspace, positions };
}

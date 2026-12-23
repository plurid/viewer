import type { RefObject } from 'react';
import { pluridStateModules, type PluridApplicationHandle } from '@plurid/plurid-react';
import { PLURID_PUBSUB_TOPIC, type TreePlane } from '@plurid/plurid-data';
import type { Tiling } from '@/domain/workspaces/tiling';
import { readableTiling } from '@/domain/workspaces/tiling';
import { activeWorkspace } from '@/renderer/state/store';
import { setTiling } from '@/renderer/state/workspaces';
import { flattenTree, hostID } from './tree';
import { cancelWorkspaceFraming, frameWorkspace } from './framing';
import { folderPairArea } from './folder-pair';
import { frontPlaneDepth, lineLocations, resizedLink } from './plane-layout';
import { rememberTiling, tilingIsPlaced } from './tiling-history';

/** Reconcile a mounted workspace or changed tile membership with its saved tiling policy. */
export function reconcileTiling(
  engine: RefObject<PluridApplicationHandle | null>,
  surface: RefObject<HTMLDivElement | null>,
): void {
  if (!engine.current || tilingIsPlaced(engine.current.tree.get())) return;
  applyTiling(engine, surface);
}

/**
 * Tiling in the space: the active workspace's tiled planes placed face-on in the space's
 * area, as one arrangement step, and the camera at natural scale so their text reads at its size.
 * New planes are waited for: a split adds one that mounts a moment later. A plane closed meanwhile
 * leaves the tiling.
 */
export function applyTiling(
  engine: RefObject<PluridApplicationHandle | null>,
  surface: RefObject<HTMLDivElement | null>,
  attempts = 60,
  frame = true,
  once?: Tiling,
): void {
  const space = activeWorkspace();
  const tiling = once ?? space.tiling;
  const api = engine.current;
  const element = surface.current;
  if (!tiling || !api || !element) return;
  const panes = tiling.panes.filter((id) => space.panes.some((pane) => pane.id === id));
  if (panes.length !== tiling.panes.length) {
    if (!once) setTiling(panes.length ? { ...tiling, panes } : undefined);
    if (!panes.length) return;
  }
  const previous = api.tree.get();
  const nodes = flattenTree(previous);
  const byPane = new Map(nodes.map((node) => [hostID(node), node]));
  if (panes.some((id) => !byPane.has(id))) {
    if (attempts > 0)
      requestAnimationFrame(() => applyTiling(engine, surface, attempts - 1, frame, once));
    return;
  }
  const area = folderPairArea(element);
  const camera = api.camera.get();
  const { rects, scale } = readableTiling({ ...tiling, panes }, area);
  // the same grid as the plane layout commands: the camera's pivot and pan at natural scale
  const originX = camera.pivot.x + (area.x - element.clientWidth / 2 - camera.offset.x) / scale;
  const originY = camera.pivot.y + (area.y - element.clientHeight / 2 - camera.offset.y) / scale;
  const placed = new Map(panes.map((id, index) => [byPane.get(id)!.planeID, rects[index]!]));
  // in front of every other plane; not of the tiles themselves, or each resize would move them nearer
  const others = nodes.filter((node) => !placed.has(node.planeID));
  const depth = others.length ? frontPlaneDepth(others) : 0;
  let changed = false;
  const replace = (tree: TreePlane[]): TreePlane[] =>
    tree.map((node) => {
      const next = node.children?.length ? { ...node, children: replace(node.children) } : node;
      const rect = placed.get(node.planeID);
      if (
        rect &&
        (Math.abs(node.width - rect.width) > 0.01 ||
          Math.abs(node.height - rect.height) > 0.01 ||
          Math.abs(node.location.translateX - (originX + rect.x)) > 0.01 ||
          Math.abs(node.location.translateY - (originY + rect.y)) > 0.01 ||
          Math.abs(node.location.translateZ - depth) > 0.01 ||
          node.location.rotateX !== 0 ||
          node.location.rotateY !== 0 ||
          !node.show)
      )
        changed = true;
      return rect
        ? {
            ...next,
            children: next.children?.map((child) =>
              child.linkCoordinates
                ? { ...child, linkCoordinates: resizedLink(child.linkCoordinates, node, rect) }
                : child,
            ),
            width: rect.width,
            height: rect.height,
            location: {
              translateX: originX + rect.x,
              translateY: originY + rect.y,
              translateZ: depth,
              rotateX: 0,
              rotateY: 0,
            },
            sizeMode: 'manual',
            manuallyPositioned: true,
            show: true,
          }
        : next;
    });
  const next = replace(previous);
  if (changed) {
    cancelWorkspaceFraming(api);
    api.store.dispatch(pluridStateModules.space.actions.historyBegin());
    try {
      api.store.dispatch(
        pluridStateModules.space.actions.restoreArrangement({
          tree: next,
          links: api.getSnapshot().space.links,
        }),
      );
    } finally {
      api.store.dispatch(pluridStateModules.space.actions.historyEnd());
    }
  }
  rememberTiling(api.tree.get(), once ? space.tiling : { ...tiling, panes });
  if (!frame) return;
  api.pubsub.publish({ topic: PLURID_PUBSUB_TOPIC.ISOLATE_PLANE, data: { planeID: '' } });
  frameWorkspace(engine, surface, panes, {
    camera: {
      absolute: {
        yaw: 0,
        pitch: 0,
        roll: 0,
        scale,
        pivot: { x: camera.pivot.x, y: camera.pivot.y, z: depth },
        offset: { x: camera.offset.x, y: camera.offset.y, z: 0 },
      },
    },
  });
}

/** Every plane in the space in one row or column, none over another, as one arrangement step. */
export function lineUpPlanes(
  engine: RefObject<PluridApplicationHandle | null>,
  surface: RefObject<HTMLDivElement | null>,
  axis: 'x' | 'y',
): void {
  const api = engine.current;
  if (!api) return;
  const planes = flattenTree(api.tree.get()).filter((node) => node.show && !node.pinned);
  if (planes.length < 2) return;
  const locations = lineLocations(planes, axis);
  const place = (tree: TreePlane[]): TreePlane[] =>
    tree.map((node) => {
      const location = locations.get(node.planeID);
      return {
        ...node,
        ...(node.children?.length ? { children: place(node.children) } : {}),
        ...(location ? { location, manuallyPositioned: true } : {}),
      };
    });
  rememberTiling(api.tree.get(), activeWorkspace().tiling);
  cancelWorkspaceFraming(api);
  const { actions } = pluridStateModules.space;
  api.store.dispatch(actions.historyBegin());
  try {
    api.planes.unstack([...locations.keys()], { animate: false });
    api.store.dispatch(
      actions.restoreArrangement({
        tree: place(api.tree.get()),
        links: api.getSnapshot().space.links,
      }),
    );
  } finally {
    api.store.dispatch(actions.historyEnd());
  }
  setTiling(undefined);
  rememberTiling(api.tree.get(), undefined);
  frameWorkspace(engine, surface);
}

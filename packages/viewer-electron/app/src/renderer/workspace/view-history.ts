import { tr } from '@/domain/language/text';
import type { RefObject } from 'react';
import type { PluridApplicationHandle } from '@plurid/plurid-react';
import type { TreePlane } from '@plurid/plurid-data';
import { activeWorkspace, getState, setActivePane } from '@/renderer/state/store';
import { flattenTree, hostID } from './tree';
import { cancelWorkspaceFraming, frameWorkspace } from './framing';
import { focusPlane } from './sessions';

type View = { viewpoint: string; active: string; dock?: string };
type Direction = 'previous' | 'next';
type Trail = Record<Direction, View[]>;

export function frameTargets(tree: TreePlane[], request: string | readonly string[]) {
  const all = flattenTree(tree);
  const root = typeof request === 'string' && all.find((node) => hostID(node) === request);
  const nodes = root
    ? flattenTree([root])
    : typeof request === 'string'
      ? []
      : all.filter((node) => request.includes(hostID(node)));
  return nodes
    .filter((node) => node.show && !node.pinned)
    .map(hostID)
    .filter(Boolean);
}

/** Only explicit destinations enter this window's history. A saved pose never restores the tree. */
export function viewNavigation(
  engine: RefObject<PluridApplicationHandle | null>,
  surface: RefObject<HTMLDivElement | null>,
) {
  const trails = new Map<string, Trail>();
  function trail() {
    const space = activeWorkspace();
    const key = space.id + ':' + (space.epoch ?? 0);
    let value = trails.get(key);
    if (!value) {
      value = { previous: [], next: [] };
      trails.set(key, value);
      if (trails.size > 30) trails.delete(trails.keys().next().value!);
    }
    return value;
  }
  function capture(api: PluridApplicationHandle): View {
    const dock = api.camera.docked();
    return {
      viewpoint: api.getViewpoint({ version: 2 }),
      active: getState().activePane,
      dock: dock
        ? flattenTree(api.tree.get())
            .map((node) => (node.planeID === dock ? hostID(node) : undefined))
            .find(Boolean)
        : undefined,
    };
  }
  function push(stack: View[], view: View) {
    const last = stack.at(-1);
    if (
      last?.viewpoint === view.viewpoint &&
      last.active === view.active &&
      last.dock === view.dock
    )
      return;
    stack.push(view);
    if (stack.length > 50) stack.shift();
  }
  function rememberView() {
    const api = engine.current;
    if (!api || !surface.current) return;
    const history = trail();
    push(history.previous, capture(api));
    history.next.length = 0;
  }
  return {
    rememberView,
    frameGroup(request: string | readonly string[]) {
      const api = engine.current;
      if (!api) return;
      const targets = frameTargets(api.tree.get(), request);
      if (!targets.length)
        throw new Error(tr('Choose a visible plane in space. Pinned planes stay in place.'));
      rememberView();
      if (api.camera.docked()) api.camera.reveal({ animate: false });
      const active =
        targets.includes(getState().activePane) && typeof request !== 'string'
          ? getState().activePane
          : targets[0]!;
      setActivePane(active);
      frameWorkspace(engine, surface, targets);
      focusPlane(active, true);
    },
    hasView(direction: Direction) {
      return !!trail()[direction].length;
    },
    travelView(direction: Direction) {
      const api = engine.current;
      if (!api) return;
      const history = trail();
      const nodes = flattenTree(api.tree.get()).filter((node) => node.show);
      const current = capture(api);
      while (history[direction].length) {
        const view = history[direction].pop()!;
        const dock = view.dock && nodes.find((node) => hostID(node) === view.dock);
        if (view.dock && !dock) continue;
        if (view.active && !nodes.some((node) => hostID(node) === view.active)) continue;
        if (
          view.viewpoint === current.viewpoint &&
          view.active === current.active &&
          view.dock === current.dock
        )
          continue;
        push(history[direction === 'previous' ? 'next' : 'previous'], current);
        cancelWorkspaceFraming(api);
        const animate =
          typeof matchMedia !== 'function' ||
          !matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (dock) api.camera.dock(dock.planeID, { animate });
        else {
          if (api.camera.docked()) api.camera.reveal({ animate: false });
          api.camera.moveTo(view.viewpoint, { animate });
        }
        if (view.active) {
          setActivePane(view.active);
          focusPlane(view.active, true);
        }
        return;
      }
    },
  };
}

/** Page functions that read or move the engine `captureEngine` left on the page. */
import type { FolderSizeTask } from '@/domain/files/metadata';
import type { PluridApplicationHandle } from '@plurid/plurid-react';

/**
 * What the smoke leaves on the page: the engine ref from `captureEngine`, and the probes each step
 * installs before it reads them.
 */
export interface SmokeWindow {
  __qaEngine: PluridApplicationHandle;
  __qaReloadPending?: boolean;
  __qaSizes: FolderSizeTask[];
  __qaSizeOff: () => void;
  __qaFileTableType?: unknown;
  __qaFileTableCommits: number;
  __qaDrawingLabels: { value: string; x: number; y: number; width: number }[];
  __qaDrawingRestore: () => void;
  __qaMedia: HTMLMediaElement | null;
  /** Set only if an EPUB's own script ran. */
  __epubUnsafe?: unknown;
}

/** The engine camera as JSON, to compare positions. */
export const cameraJSON = () =>
  JSON.stringify((window as unknown as SmokeWindow).__qaEngine.camera.get());

export const firstLocationJSON = () =>
  JSON.stringify((window as unknown as SmokeWindow).__qaEngine.tree.get()[0].location);

export const planeCount = () => (window as unknown as SmokeWindow).__qaEngine.tree.get().length;

export const dockedPlane = () => (window as unknown as SmokeWindow).__qaEngine.camera.docked();

export function dockFirstPlane() {
  const engine = (window as unknown as SmokeWindow).__qaEngine;
  engine.camera.dock(engine.tree.get()[0].planeID, { animate: false });
}

export function frameFirstPlane() {
  const engine = (window as unknown as SmokeWindow).__qaEngine;
  engine.camera.frame({ planeID: engine.tree.get()[0].planeID }, { animate: false });
}

export const inspectedPlaneCount = () =>
  (window as unknown as SmokeWindow).__qaEngine.inspect().planes.length;

/** A React hook state; a ref holding the engine has `camera.frame` and `tree.get`. */
export interface Hook {
  memoizedState: { current?: { camera?: { frame?: unknown }; tree?: { get?: unknown } } } | null;
  next: Hook | null;
}

export interface Fiber {
  memoizedState: Hook | null;
  return: Fiber | null;
}

/** Leaves the engine ref found through React's fiber on the page as `window.__qaEngine`. */
export function findEngine(): boolean {
  const element = document.querySelector('[data-viewer-plane]')!;
  const key = Object.keys(element).find((key) => key.startsWith('__reactFiber'))!;
  for (
    let fiber = (element as unknown as Record<string, Fiber | null>)[key] ?? null;
    fiber;
    fiber = fiber.return
  ) {
    for (let hook = fiber.memoizedState; hook; hook = hook.next) {
      const api = hook.memoizedState?.current;
      if (api?.camera?.frame && api?.tree?.get) {
        (window as unknown as SmokeWindow).__qaEngine = api as PluridApplicationHandle;
        return true;
      }
    }
  }
  return false;
}

/** Collects folder-size tasks in `window.__qaSizes` until `window.__qaSizeOff()`. */
export function collectFolderSizes() {
  const page = window as unknown as SmokeWindow;
  page.__qaSizes = [];
  page.__qaSizeOff = window.viewer.onEvent((event) => {
    if (event.type === 'folder-size') page.__qaSizes.push(event.task);
  });
}

export const folderSizes = () => (window as unknown as SmokeWindow).__qaSizes;

/** Focuses the space, clears its selection and pans every plane out of view. */
export function panAway() {
  const engine = (window as unknown as SmokeWindow).__qaEngine;
  engine.focus();
  engine.selection.clear();
  engine.camera.moveBy({ pan: { x: 100000, y: 0 } }, { animate: false });
}

export const transformMode = () =>
  (window as unknown as SmokeWindow).__qaEngine.getSnapshot().configuration.space.transformMode;

/** The planes' transforms, whether the camera moves, and whether the space is laid out and shown. */
export function cameraState() {
  const engine = (window as unknown as Partial<SmokeWindow>).__qaEngine;
  return {
    transform: JSON.stringify(
      Array.from(
        document.querySelectorAll('[data-plurid-plane]'),
        (element) => getComputedStyle(element).transform,
      ),
    ),
    moving: engine
      ? engine.camera.motion() !== 'idle'
      : !!document.querySelector('[data-plurid-motion]'),
    ready:
      (!engine || engine.getSnapshot().space.resolvedLayout) &&
      getComputedStyle(document.querySelector('[data-plurid-entity="PluridSpace"]')!).opacity ===
        '1',
  };
}

export const planeBackface = () =>
  (window as unknown as SmokeWindow).__qaEngine.getSnapshot().configuration.elements.plane.backface;

export const treeJSON = () =>
  JSON.stringify((window as unknown as SmokeWindow).__qaEngine.tree.get());

/** Every plane the engine holds, culled ones included, as sorted JSON to compare. */
export const planeIDs = () =>
  JSON.stringify(
    (window as unknown as SmokeWindow).__qaEngine
      .inspect()
      .planes.map((plane) => plane.planeID)
      .sort(),
  );

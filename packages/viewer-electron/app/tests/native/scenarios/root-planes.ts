/** Root planes: opened every way, restored, faced from the minimap and resized while tilted. */
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { SavedState } from '@/domain/contracts';
import { uiPreferencesVersion } from '@/domain/preferences/ui';
import { exists, focus, requiredAttribute } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import type { SmokeWindow } from '@tests/native/smoke/engine';
import { cameraJSON, planeBackface } from '@tests/native/smoke/engine';
import {
  exposedPoint,
  fileSelector,
  saveState,
  viewerJobs,
} from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';
import { verifyIndexedFixture } from '@tests/native/smoke/startup';

/** The header controls of pane `id`'s plane. */
const controls = (id: string) => `[data-viewer-plane=${JSON.stringify(id)}]`;

/** The files plane showing pane `id`. */
const folder = (id: string) => `[data-plurid-plane]:has(${controls(id)}) .folder-plane`;

const childFraming = () =>
  (window as unknown as SmokeWindow).__qaEngine.getSnapshot().configuration.space.navigation!
    .childFraming;

/** The camera's angles plus the plane's own: zero when the camera faces it. */
function facingAngles(planeID: string) {
  const engine = (window as unknown as SmokeWindow).__qaEngine;
  const camera = engine.camera.get();
  const node = engine.inspect().planes.find((plane) => plane.planeID === planeID)!;
  return {
    yaw: camera.yaw + node.location.rotateY,
    pitch: camera.pitch + node.location.rotateX,
    roll: camera.roll,
  };
}

/** Where the sidebar's edge, and 64 plane pixels beyond it, fall on screen. */
function sidebarEdge(sidebarSelector: string, handle: string) {
  const sidebar = document.querySelector<HTMLElement>(sidebarSelector)!;
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;pointer-events:none;width:0;height:0;top:50%';
  sidebar.append(probe);
  const position = (x: number) => {
    probe.style.left = x + 'px';
    const rect = probe.getBoundingClientRect();
    return { x: rect.x, y: rect.y };
  };
  const start = position(sidebar.clientWidth);
  const end = position(sidebar.clientWidth + 64);
  probe.remove();
  return {
    start,
    end,
    hit: document.querySelector(handle)!.contains(document.elementFromPoint(start.x, start.y)),
  };
}

function narrowPlane(selector: string) {
  const plane = document.querySelector(selector)!;
  const list = plane.querySelector('.file-scroll')!;
  return {
    sidebar: plane.querySelector<HTMLElement>('.location-sidebar')!.offsetWidth,
    plane: plane.clientWidth,
    overflow: list.scrollWidth > list.clientWidth,
  };
}

/** The saved state once `count` root planes are open and saved. */
async function roots(smoke: Smoke, count: number): Promise<SavedState> {
  const { until, settleCamera, restoredEngine, savedState } = smoke;
  await restoredEngine(count);
  await settleCamera();
  return until(
    savedState,
    (state) => state.workspaces[0].roots.length === count,
    `${count} saved roots`,
  );
}

/** Faces a plane from the minimap, with the pointer or the keyboard. */
async function face(smoke: Smoke, hostID: string, keyboard = false): Promise<void> {
  const { evaluate, until, pointer, key, paletteCommand, settleCamera, savedState } = smoke;
  const collapsed = await evaluate(
    pageCall(() => {
      const map = document.querySelector('[data-plurid-overlay="minimap"]');
      return !!map && map.hasAttribute('popover') && !map.matches(':popover-open');
    }),
  );
  if (collapsed) {
    await paletteCommand('Overview');
    await until(
      () =>
        evaluate(
          pageCall(
            () =>
              document.querySelector('[data-plurid-overlay=minimap]')?.matches(':popover-open') ===
              true,
          ),
        ),
      Boolean,
      'crowded workspace overview opens through its command',
    );
  }
  const engineID = await evaluate(
    pageCall(
      (id: string) =>
        (window as unknown as SmokeWindow).__qaEngine
          .inspect()
          .planes.find((plane) => plane.route.endsWith('/' + id))!.planeID,
      hostID,
    ),
  );
  const minimap = `[data-plurid-minimap-plane=${JSON.stringify(engineID)}]`;
  if (keyboard) {
    await evaluate(focus(minimap));
    await key('Enter', 'Enter');
  } else {
    // Dense maps have overlapping generous hit boxes. Find an exposed point
    // belonging to this real native button, rather than clicking another plane.
    const point = await evaluate(pageCall(exposedPoint, minimap));
    assert.ok(point, 'Minimap plane has an exposed clickable target');
    await pointer.click(point);
  }
  await settleCamera();
  const facing = await evaluate(pageCall(facingAngles, engineID));
  for (const value of Object.values(facing))
    assert.ok(Math.abs(value) < 0.01, `Minimap must face ${hostID}: ${JSON.stringify(facing)}`);
  await until(
    savedState,
    (value) => value.workspaces[0].activePane === hostID,
    'minimap command context',
  );
}

async function verifyMigratedNavigation(smoke: Smoke, original: SavedState): Promise<void> {
  const { fixture, profile, evaluate } = smoke;
  // the fixture's version 1 state, with no UI preferences, is saved at the current UI version,
  // past the plane-navigation step; its backup below keeps the original bytes
  assert.equal(original.ui?.version, uiPreferencesVersion);
  assert.equal(original.ui.sidebar.visible, false);
  assert.equal(original.workspaces[0].panes[0].type, 'folder');
  assert.equal(await evaluate(exists('.app-main > .location-sidebar')), false);
  assert.equal(await evaluate(exists('.folder-plane .location-sidebar')), true);
  const backups = (await readdir(profile)).filter((name) =>
    name.includes('before-plane-navigation-v3'),
  );
  assert.ok(backups.length >= 1);
  assert.equal(
    await readFile(path.join(profile, backups[0]), 'utf8'),
    JSON.stringify(fixture.state),
  );
  // Old engine snapshots may carry these choices independently of the host UI.
  await evaluate(
    pageCall(() =>
      (window as unknown as SmokeWindow).__qaEngine.pubsub.publish({
        topic: 'configuration',
        data: {
          elements: { plane: { backface: 'hidden' } },
          space: { navigation: { childFraming: 'pair' } },
        },
      }),
    ),
  );
  assert.equal(await evaluate(pageCall(planeBackface)), 'visible');
  assert.equal(await evaluate(pageCall(childFraming)), 'plane');
}

/** Opens eight root planes in every way there is; answers the last one. */
async function openEveryRoot(smoke: Smoke, original: SavedState): Promise<string> {
  const {
    fixture,
    command,
    evaluate,
    until,
    click,
    key,
    contextMenu,
    paletteCommand,
    settleCamera,
    reloadPage,
    restoredEngine,
    enginePlaneIDs,
    savedState,
  } = smoke;
  const first = original.workspaces[0].roots[0];
  const firstEngineID = await enginePlaneIDs();
  await click('[aria-label^="New files plane"]');
  let state = await roots(smoke, 2);
  const second = state.workspaces[0].roots[1];
  assert.equal(state.workspaces[0].panes.find((pane) => pane.id === second)?.path, fixture.files);
  assert.ok(JSON.parse(await enginePlaneIDs()).includes(JSON.parse(firstEngineID)[0]));
  await click(`${controls(second)} [aria-label="Hide plane navigation"]`);
  assert.equal(await evaluate(exists(folder(second) + ' .location-sidebar')), false);
  await click(`${controls(second)} [aria-label="Show plane navigation"]`);
  await click(`${folder(second)} .sidebar-resizer`);
  await key('ArrowRight', 'ArrowRight');
  assert.equal(
    await evaluate(requiredAttribute(folder(second) + ' .sidebar-resizer', 'aria-valuenow')),
    '220',
  );
  await click(
    `${folder(second)} .location[data-location-path=${JSON.stringify(path.join(fixture.files, 'Models'))}]`,
  );
  state = await until(
    savedState,
    (value) =>
      value.workspaces[0].panes.find((pane) => pane.id === second)?.path.endsWith('/Models') ===
      true,
    'independent root navigation',
  );
  assert.equal(state.workspaces[0].panes.find((pane) => pane.id === first)?.path, fixture.files);
  const documents = path.join(fixture.files, 'Documents');
  await contextMenu(`${folder(second)} .location[data-location-path=${JSON.stringify(documents)}]`);
  await command('Input.insertText', { text: 'Open in New Root Plane' });
  await key('Enter', 'Enter');
  state = await roots(smoke, 3);
  assert.equal(
    state.workspaces[0].panes.find((pane) => pane.id === state.workspaces[0].roots[2])?.path,
    documents,
  );
  await key('n', 'KeyN', 4);
  await roots(smoke, 4);
  await paletteCommand('New Files Plane');
  state = await roots(smoke, 5);
  await click(`${controls(state.workspaces[0].roots[4])} [aria-label="Folder actions"]`);
  await command('Input.insertText', { text: 'New Files Plane' });
  await key('Enter', 'Enter');
  await roots(smoke, 6);
  // Two additions in one React batch must retain both roots and all earlier engine IDs.
  await evaluate(
    pageCall(() => {
      const button = document.querySelector<HTMLButtonElement>('[aria-label^="New files plane"]')!;
      button.click();
      button.click();
    }),
  );
  state = await roots(smoke, 8);
  assert.equal(new Set(state.workspaces[0].roots).size, 8);
  assert.equal(
    await evaluate(
      pageCall(() =>
        (window as unknown as SmokeWindow).__qaEngine.tree
          .get()
          .every((plane) => !plane.parentPlaneID),
      ),
    ),
    true,
  );
  const allRootIDs = await enginePlaneIDs();
  await reloadPage();
  await restoredEngine(8);
  await settleCamera();
  assert.equal(await enginePlaneIDs(), allRootIDs);
  state = await savedState();
  const resized = state.workspaces[0].panes.find((pane) => pane.id === second);
  assert.equal(resized?.type === 'folder' && resized.sidebar?.width, 220);
  assert.equal(resized?.type === 'folder' && resized.history.length, 2);
  assert.equal(state.workspaces[0].panes.find((pane) => pane.id === first)?.path, fixture.files);
  return state.workspaces[0].roots[7];
}

/** Opens a ninth root and an image linked to it; answers both pane ids. */
async function openLinkedImage(
  smoke: Smoke,
  last: string,
): Promise<{ previewOwner: string; previewID: string }> {
  const {
    fixture,
    command,
    until,
    text,
    click,
    key,
    contextMenu,
    paletteCommand,
    settleCamera,
    restoredEngine,
    savedState,
  } = smoke;
  let state: SavedState;
  await contextMenu(
    `${folder(last)} .location[data-location-path=${JSON.stringify(path.join(fixture.files, 'Models'))}]`,
  );
  await command('Input.insertText', { text: 'Open in New Root Plane' });
  await key('Enter', 'Enter');
  state = await roots(smoke, 9);
  const previewOwner = state.workspaces[0].roots[8];
  await paletteCommand('Parent Folder');
  await until(text, (value) => value.includes('Reference files.zip'), 'root parent folder');
  await click(`${folder(previewOwner)} ${fileSelector(path.join(fixture.files, 'Images'))}`, 2);
  await until(text, (value) => value.includes('Color.png'), 'root image directory');
  await click(
    `${folder(previewOwner)} ${fileSelector(path.join(fixture.files, 'Images', 'Color.png'))}`,
    2,
  );
  await restoredEngine(10);
  await settleCamera();
  state = await until(
    savedState,
    (value) => value.workspaces[0].panes.some((pane) => pane.type === 'preview'),
    'linked image preview',
  );
  const previewID = state.workspaces[0].panes.find((pane) => pane.type === 'preview')!.id;
  return { previewOwner, previewID };
}

async function resizeTiltedSidebar(smoke: Smoke, previewOwner: string): Promise<void> {
  const { evaluate, pointer, settleCamera } = smoke;
  // The browser's projected positions are independent evidence of pointer movement
  // in local plane units, including a tilted and zoomed camera.
  await evaluate(
    pageCall(() =>
      (window as unknown as SmokeWindow).__qaEngine.camera.moveBy(
        { absolute: { yaw: 12, pitch: 6, roll: 8, scale: 0.65 } },
        { animate: false },
      ),
    ),
  );
  await settleCamera();
  const camera = await evaluate(pageCall(cameraJSON));
  const handle = folder(previewOwner) + ' .sidebar-resizer';
  const points = await evaluate(
    pageCall(sidebarEdge, folder(previewOwner) + ' .location-sidebar', handle),
  );
  assert.equal(points.hit, true, 'Projected sidebar handle must be usable');
  await pointer.drag(points.start, points.end);
  assert.ok(
    Math.abs(Number(await evaluate(requiredAttribute(handle, 'aria-valuenow'))) - 274) <= 2,
  );
  assert.equal(
    await evaluate(pageCall(cameraJSON)),
    camera,
    'Sidebar resize must not move the camera',
  );
}

async function verifyNarrowDockedPlane(smoke: Smoke, previewOwner: string): Promise<void> {
  const {
    evaluate,
    click,
    paletteCommand,
    settleCamera,
    resizeWindow,
    restoreWindowSize,
    snapshot,
  } = smoke;
  await paletteCommand('Frame Plane');
  await settleCamera();
  await paletteCommand('Dock Plane');
  await settleCamera();
  await resizeWindow(420, 720);
  await settleCamera();
  assert.equal(await evaluate(exists(folder(previewOwner) + ' .location-sidebar')), true);
  const narrow = await evaluate(pageCall(narrowPlane, folder(previewOwner)));
  assert.ok(narrow.sidebar <= narrow.plane / 2 + 1);
  assert.equal(narrow.overflow, false);
  await click(`${controls(previewOwner)} [aria-label="Hide plane navigation"]`);
  await click(`${controls(previewOwner)} [aria-label="Show plane navigation"]`);
  await snapshot('desktop-native-navigation-narrow-docked.png');
  await restoreWindowSize();
  await paletteCommand('Reveal Space');
  await settleCamera();
}

export async function verifyRootPlanes(smoke: Smoke): Promise<void> {
  const {
    evaluate,
    settleCamera,
    snapshot,
    reloadPage,
    restoredEngine,
    enginePlaneIDs,
    savedState,
    inventory,
  } = smoke;
  await delay(800);
  const original = await savedState();
  const untouched = await inventory();
  await verifyIndexedFixture(smoke);
  const jobs = await evaluate(pageCall(viewerJobs));
  await verifyMigratedNavigation(smoke, original);
  const last = await openEveryRoot(smoke, original);
  const { previewOwner, previewID } = await openLinkedImage(smoke, last);
  await face(smoke, previewOwner);
  await face(smoke, previewID);
  await face(smoke, previewOwner, true);
  const topology = await enginePlaneIDs();
  assert.equal(await evaluate(pageCall(childFraming)), 'plane');
  await snapshot('desktop-native-root-navigation.png');
  await resizeTiltedSidebar(smoke, previewOwner);
  await verifyNarrowDockedPlane(smoke, previewOwner);
  assert.equal(await enginePlaneIDs(), topology);
  assert.deepEqual(await evaluate(pageCall(viewerJobs)), jobs);
  assert.deepEqual(
    await inventory(),
    untouched,
    'Roots, navigation and minimap never change files',
  );
  await delay(800);
  await evaluate(pageCall(saveState, original));
  await reloadPage();
  await restoredEngine(1);
  await settleCamera();
  console.log(
    'Root planes: +, Cmd+N, Commands, plane actions, shortcut roots, independent history, rapid additions, reload, minimap facing, projected resizing and narrow docked navigation.',
  );
}

/** A model in a linked plane: reuse, orbit, window sizes, and closing with Undo and Redo. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { countOf, exists } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { frameModel } from '@tests/native/scenarios/model-lighting';
import type { SmokeWindow } from '@tests/native/smoke/engine';
import { cameraJSON, treeJSON } from '@tests/native/smoke/engine';
import { activateThrice, fileSelector } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

/** The model canvas's bounds, clipped to the viewport. */
function visibleModelCanvas() {
  const rect = document.querySelector('.model-stage canvas')!.getBoundingClientRect();
  return {
    x: Math.max(0, rect.x),
    y: Math.max(0, rect.y),
    width: Math.min(rect.width, innerWidth - Math.max(0, rect.x)),
    height: Math.min(rect.height, innerHeight - Math.max(0, rect.y)),
    scale: 1,
  };
}

/** The workspace surface's edges and each plane's and plane header's. */
function framedBounds() {
  const bounds = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return [rect.left, rect.top, rect.right, rect.bottom];
  };
  return {
    view: bounds(document.querySelector('.workspace-surface')!),
    planes: Array.from(document.querySelectorAll('[data-plurid-plane], .plane-controls'), bounds),
  };
}

export async function verifyLinkedModelPlane(smoke: Smoke): Promise<void> {
  const { fixture, evaluate, until, text, click, paletteCommand, settleCamera, preview } = smoke;
  await paletteCommand('List View');
  await click(fileSelector(path.join(fixture.files, 'Models')), 2);
  await until(text, (value) => value.includes('Triangle.glb'), 'linked preview folder');
  await preview(
    path.join(fixture.files, 'Models', 'Triangle.glb'),
    '1 mesh · 1 triangle · 3 vertices',
  );
  await evaluate(
    pageCall(() =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('dialog button'))
        .find((button) => button.textContent === 'Open Linked Plane')!
        .click(),
    ),
  );
  await until(
    () => evaluate(countOf('[data-plurid-plane]')),
    (count) => count === 2,
    'linked spatial preview',
  );
  await settleCamera();
  const facing = await evaluate(
    pageCall(() => {
      const engine = (window as unknown as SmokeWindow).__qaEngine;
      return {
        yaw: engine.camera.get().yaw,
        rotateY: engine.tree.get()[0].children![0].location.rotateY,
      };
    }),
  );
  assert.ok(
    Math.abs(((facing.yaw + facing.rotateY + 540) % 360) - 180) < 0.1,
    `New plane must face the camera: ${JSON.stringify(facing)}`,
  );
  await paletteCommand('Models');
  await settleCamera();
  const modelFile = path.join(fixture.files, 'Models', 'Triangle.glb');
  // Repeated activation reuses the original linked node, including a rapid repeated event.
  const branch = await evaluate(pageCall(treeJSON));
  await evaluate(pageCall(activateThrice, fileSelector(modelFile)));
  await settleCamera();
  assert.equal(await evaluate(countOf('[data-viewer-plane]')), 2);
  assert.equal(await evaluate(pageCall(treeJSON)), branch);
  await paletteCommand('Models');
  await settleCamera();
  await click(fileSelector(modelFile));
  await paletteCommand('Open in Another Plane');
  await until(
    () => evaluate(countOf('[data-viewer-plane]')),
    (count) => count === 3,
    'intentional second view',
  );
  await settleCamera();
  await paletteCommand('Close Plane');
  await until(
    () => evaluate(countOf('[data-viewer-plane]')),
    (count) => count === 2,
    'closed second view',
  );
  await paletteCommand('Triangle.glb');
  await settleCamera();
  assert.equal(
    await evaluate(pageCall(() => document.querySelector('.model-stage canvas') !== null)),
    true,
  );
  assert.equal(
    await evaluate(exists('.plane-module-controls .preview-toolbar')),
    true,
    'Preview controls belong in the plane header',
  );
  await paletteCommand('Show Wireframe');
  await paletteCommand('Hide Wireframe');
}

export async function verifyModelOrbit(smoke: Smoke): Promise<void> {
  const { evaluate, pointer, snapshot } = smoke;
  // Orbit also turns the model's view cube. Only the workspace camera and plane geometry must
  // remain fixed.
  const transforms = async () => ({
    camera: await evaluate(pageCall(cameraJSON)),
    tree: await evaluate(pageCall(treeJSON)),
    bounds: await evaluate(pageCall(framedBounds)),
  });
  const beforeTransform = await transforms();
  const bounds = await evaluate(pageCall(visibleModelCanvas));
  // A clipped capture resizes the offscreen WebGL surface and can yield a blank first frame.
  // Read the cube orientation as well, so unrelated screen changes cannot satisfy the orbit test.
  const orientation = () =>
    evaluate(
      pageCall(() => document.querySelector<HTMLElement>('.model-viewcube-solid')?.style.transform),
    );
  const beforeRotation = await orientation();
  assert.ok(beforeRotation, 'The view cube shows the initial model orientation');
  const beforeImage = await snapshot('model-before-orbit.png');
  const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  await pointer.drag(point, { x: point.x + 70, y: point.y + 30 });
  await delay(700);
  assert.deepEqual(
    await transforms(),
    beforeTransform,
    'Model orbit must not move the file planes',
  );
  const afterRotation = await orientation();
  assert.ok(afterRotation, 'The view cube remains visible after orbit');
  assert.notEqual(afterRotation, beforeRotation, 'The gesture rotates the model camera');
  assert.notEqual(
    await snapshot('model-after-orbit.png'),
    beforeImage,
    'Model orbit should change the rendered view',
  );
  await snapshot('desktop-native.png');
}

export async function verifyWindowSizes(smoke: Smoke): Promise<void> {
  const {
    evaluate,
    until,
    text,
    paletteCommand,
    settleCamera,
    appearance,
    resizeWindow,
    restoreWindowSize,
    snapshot,
  } = smoke;
  // Include both viewport sizes observed in the user's browser session.
  for (const height of [935, 879]) {
    await resizeWindow(1456, height);
    await paletteCommand('Frame All Planes');
    await settleCamera();
    await snapshot(`user-1456x${height}.png`);
  }
  await resizeWindow(780, 560);
  await paletteCommand('Frame All Planes');
  await settleCamera();
  const framed = await evaluate(pageCall(framedBounds));
  for (const plane of framed.planes) {
    assert.ok(
      plane[0] >= framed.view[0] - 1 &&
        plane[1] >= framed.view[1] - 1 &&
        plane[2] <= framed.view[2] + 1 &&
        plane[3] <= framed.view[3] + 1,
      `Frame all must contain planes and their controls after resize: ${JSON.stringify(framed)}`,
    );
  }
  await snapshot('compact-native-initial.png');
  await paletteCommand('Dock Plane');
  await settleCamera();
  // A docked model keeps Frame reachable while the lower-priority tools move into the menu.
  await frameModel(smoke);
  const header = await evaluate(
    pageCall(() => {
      const controls = document.querySelector('.plane-controls:has([aria-label="Frame model"])')!;
      const rect = controls.getBoundingClientRect();
      return {
        fits: rect.left >= -1 && rect.right <= innerWidth + 1,
        spilled: controls.querySelectorAll('[data-spilled]').length,
      };
    }),
  );
  assert.ok(header.fits && header.spilled > 0, 'Model tools share the available docked width');
  await delay(200);
  assert.equal(
    await evaluate(
      pageCall(() => {
        const button = document.querySelector('.preview-info button')!;
        const rect = button.getBoundingClientRect();
        return (
          button.contains(
            document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
          ) &&
          rect.right <= innerWidth &&
          rect.bottom <= innerHeight
        );
      }),
    ),
    true,
    'Dock navigation must leave the external-app action visible and reachable',
  );
  await snapshot('compact-native-docked.png');
  await restoreWindowSize();
  await appearance('light');
  await until(text, (value) => value.includes('1 mesh · '), 'model after look change');
  await settleCamera();
  await delay(300);
  await snapshot('desktop-light.png');
  await appearance('dark');
}

export async function verifyClosedBranchHistory(smoke: Smoke): Promise<void> {
  const { evaluate, until, click, paletteCommand, settleCamera } = smoke;
  // Closing an explorer also closes its linked preview. History restores both
  // their engine nodes and host records, including redo, without orphan tabs.
  await paletteCommand('Reveal Space');
  await paletteCommand('Models');
  await settleCamera();
  await click('[data-plurid-plane]:has(.folder-explorer) [aria-label="Close plane"]');
  await until(
    () => evaluate(countOf('[data-viewer-plane]')),
    (count) => count === 0,
    'closed linked branch',
  );
  await paletteCommand('Undo Arrangement');
  await until(
    () => evaluate(countOf('[data-viewer-plane]')),
    (count) => count === 2,
    'undo closed branch',
  );
  await paletteCommand('Redo Arrangement');
  await until(
    () => evaluate(countOf('[data-viewer-plane]')),
    (count) => count === 0,
    'redo closed branch',
  );
  await paletteCommand('Undo Arrangement');
  await until(
    () => evaluate(countOf('[data-viewer-plane]')),
    (count) => count === 2,
    'restore closed branch again',
  );
}

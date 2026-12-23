/** Saved previews come back in view, and repeated ones are consolidated with Undo. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { SavedState } from '@/domain/contracts';
import { exists, requiredAttribute } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import type { SmokeWindow } from '@tests/native/smoke/engine';
import { frameFirstPlane, inspectedPlaneCount } from '@tests/native/smoke/engine';
import {
  activateThrice,
  epubCount,
  fileSelector,
  indexStatus,
  saveState,
} from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';
import { repeatedPreviewFixture } from '@tests/workspace-fixtures';

/** Whether the plane of pane `id` lies inside the workspace surface. */
function planeContained(id: string) {
  const surface = document.querySelector('.workspace-surface')!.getBoundingClientRect();
  const plane = document
    .querySelector(`[data-plurid-plane]:has([data-viewer-plane=${JSON.stringify(id)}])`)!
    .getBoundingClientRect();
  return (
    plane.left >= surface.left &&
    plane.top >= surface.top &&
    plane.right <= surface.right &&
    plane.bottom <= surface.bottom
  );
}

/** The camera, layout and planes, for a failure message. */
function engineReport() {
  const engine = (window as unknown as SmokeWindow).__qaEngine;
  return JSON.stringify({
    camera: engine.camera.get(),
    resolved: engine.getSnapshot().space.resolvedLayout,
    view: engine.inspect().view,
    planes: engine.inspect().planes.map((plane) => ({
      id: plane.planeID,
      width: plane.width,
      height: plane.height,
      location: plane.location,
    })),
  });
}

const undoDepth = () => (window as unknown as SmokeWindow).__qaEngine.history.get().undoDepth;

const currentViewpoint = () =>
  (window as unknown as SmokeWindow).__qaEngine.getViewpoint({ version: 2 });

export async function verifyRestoredPreviews(smoke: Smoke): Promise<void> {
  const {
    fixture,
    command,
    evaluate,
    until,
    click,
    key,
    paletteCommand,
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
  await until(
    () => evaluate(pageCall(indexStatus)),
    (status) => !status.running && status.count > 10,
    'packaged SQLite utility index',
  );
  assert.equal(await evaluate(pageCall(epubCount, fixture.files)), 1);
  const restore = async (state: SavedState, count: number) => {
    await delay(800);
    await evaluate(pageCall(saveState, state));
    await reloadPage();
    await restoredEngine(count);
    await settleCamera();
  };
  const containedActive = (id = 'reused-preview-3') => evaluate(pageCall(planeContained, id));
  for (let attempt = 0; attempt < 3; attempt++) {
    await restore(repeatedPreviewFixture(fixture.files), 4);
    assert.equal(
      await containedActive(),
      true,
      `Restoration ${attempt + 1} must recover an offscreen active plane instead of replaying a clipped oblique view: ${await evaluate(pageCall(engineReport))}`,
    );
  }
  const planeIDs = await enginePlaneIDs();
  await evaluate(pageCall(frameFirstPlane));
  await settleCamera();
  const image = fileSelector(path.join(fixture.files, 'Images', 'Color.png'));
  await click(image, 2);
  await evaluate(pageCall(activateThrice, image));
  await settleCamera();
  assert.equal(
    await enginePlaneIDs(),
    planeIDs,
    'Normal repeated activation of a restored image never adds another preview',
  );
  const reopened = await until(
    savedState,
    (state) => state.workspaces[0].activePane?.startsWith('reused-preview-') === true,
    'existing preview chosen for reopening',
  );
  const reopenedID = reopened.workspaces[0].activePane!;
  assert.equal(await containedActive(reopenedID), true);
  const geometry = await evaluate(
    pageCall(
      (id: string) =>
        JSON.stringify(
          (window as unknown as SmokeWindow).__qaEngine.tree
            .get()[0]
            .children!.find((node) => node.routeDivisions.plane.parameters.id === id)!.location,
        ),
      reopenedID,
    ),
  );
  const history = await evaluate(pageCall(undoDepth));
  await paletteCommand('Consolidate Repeated Previews');
  await until(
    () => evaluate(pageCall(inspectedPlaneCount)),
    (count) => count === 2,
    'consolidated repeated image previews',
  );
  await settleCamera();
  assert.equal(await containedActive(reopenedID), true);
  assert.equal(
    await evaluate(
      pageCall(() =>
        JSON.stringify(
          (window as unknown as SmokeWindow).__qaEngine.tree.get()[0].children![0].location,
        ),
      ),
    ),
    geometry,
    'Recovery keeps the active preview and its placement',
  );
  assert.equal(await evaluate(pageCall(undoDepth)), history + 1);
  await paletteCommand('Undo Arrangement');
  await until(
    () => evaluate(pageCall(inspectedPlaneCount)),
    (count) => count === 4,
    'one undo restores every consolidated preview',
  );
  await paletteCommand('Redo Arrangement');
  await until(
    () => evaluate(pageCall(inspectedPlaneCount)),
    (count) => count === 2,
    'redo preview recovery',
  );
  // A deliberate oblique view that fits remains exact on reopen. Recovery is not
  // a blanket reset of users' saved camera arrangements.
  await evaluate(
    pageCall(() =>
      (window as unknown as SmokeWindow).__qaEngine.camera.moveBy(
        { absolute: { yaw: -74, pitch: 8, scale: 0.6 } },
        { animate: false },
      ),
    ),
  );
  await settleCamera();
  assert.equal(await containedActive(reopenedID), true);
  const viewpoint = await evaluate(pageCall(currentViewpoint));
  await until(
    savedState,
    (state) =>
      Object.values(state.workspaces[0].arrangement).some(
        (value) => JSON.parse(value).space.camera.yaw === -74,
      ),
    'deliberate camera view persisted',
  );
  await reloadPage();
  await restoredEngine(2);
  await settleCamera();
  assert.equal(await evaluate(pageCall(currentViewpoint)), viewpoint);
  await evaluate(pageCall(frameFirstPlane));
  await settleCamera();
  await click(fileSelector(path.join(fixture.files, 'Images', 'Color.png')));
  await paletteCommand('Open in Another Plane');
  await until(
    () => evaluate(pageCall(inspectedPlaneCount)),
    (count) => count === 3,
    'explicit independent image preview',
  );
  await settleCamera();
  await until(
    savedState,
    (state) =>
      state.workspaces[0].panes.some((pane) => pane.type === 'preview' && pane.keepSeparate),
    'explicit copies retain their purpose in saved metadata',
  );
  await reloadPage();
  await restoredEngine(3);
  await settleCamera();
  await click('[aria-label="Commands (⌘K)"]');
  await until(
    () => evaluate(exists('.command-results')),
    Boolean,
    'commands after restoring explicit copy',
  );
  await command('Input.insertText', { text: 'Consolidate Repeated Previews' });
  await until(
    () => evaluate(requiredAttribute('[aria-label="Search commands"]', 'value')),
    (value) => value === 'Consolidate Repeated Previews',
    'query for unavailable consolidation after reopening an intentional copy',
  );
  assert.equal(
    await evaluate(
      pageCall(() =>
        Array.from(document.querySelectorAll('.command-result')).some((row) =>
          row.textContent.includes('Consolidate Repeated Previews'),
        ),
      ),
    ),
    false,
    'Explicit copies must be excluded from recovery',
  );
  await key('Escape', 'Escape');
  assert.deepEqual(
    await inventory(),
    untouched,
    'Preview recovery never changes filesystem contents',
  );
  await snapshot('desktop-native-workspace-recovered.png');
  await restore(original, original.workspaces[0].panes.length);
}

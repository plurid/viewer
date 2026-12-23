/** Two root planes on one folder each own their previews. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { exists } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import type { SmokeWindow } from '@tests/native/smoke/engine';
import { fileSelector, saveState } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

/** Opens and frames the root plane whose route ends with pane `id`. */
function facePane(id: string) {
  const engine = (window as unknown as SmokeWindow).__qaEngine;
  const info = engine.inspect().planes.find((plane) => plane.route.endsWith('/' + id))!;
  engine.tree.open(info.planeID);
  engine.camera.frame({ planeID: info.planeID }, { animate: false });
}

/** Each root's pane id with its children's. */
const paneTree = () =>
  (window as unknown as SmokeWindow).__qaEngine.tree.get().map((plane) => ({
    id: plane.routeDivisions.plane.parameters.id || plane.routeDivisions.path.parameters.id,
    children: (plane.children || []).map(
      (child) =>
        child.routeDivisions.plane.parameters.id || child.routeDivisions.path.parameters.id,
    ),
  }));

export async function verifyPreviewOwnership(smoke: Smoke): Promise<void> {
  const {
    fixture,
    evaluate,
    until,
    click,
    settleCamera,
    reloadPage,
    restoredEngine,
    enginePlaneIDs,
    savedState,
    inventory,
  } = smoke;

  await delay(800);
  const original = await savedState();
  const before = await inventory();
  const folderPath = path.join(fixture.files, 'Images');
  const image = path.join(folderPath, 'Color.png');
  const base = original.workspaces[0].panes.find((pane) => pane.type === 'folder')!;
  const seeded = structuredClone(original);
  seeded.workspaces[0] = {
    ...seeded.workspaces[0],
    roots: ['qa-root-one', 'qa-root-two'],
    activePane: 'qa-root-one',
    arrangement: {},
    panes: ['qa-root-one', 'qa-root-two'].map((id) => ({
      ...base,
      id,
      path: folderPath,
      history: [folderPath],
      historyIndex: 0,
    })),
  };
  await evaluate(pageCall(saveState, seeded));
  await reloadPage();
  await restoredEngine(2);
  const face = async (id: string) => {
    await evaluate(pageCall(facePane, id));
    await settleCamera();
    await until(
      () => evaluate(exists(`[data-viewer-plane="${id}"]`)),
      Boolean,
      'root available after culling',
    );
    await evaluate(
      pageCall((id: string) => {
        document
          .querySelector(`[data-viewer-plane="${id}"]`)!
          .closest<HTMLElement>('[data-plurid-plane]')!.dataset.qaOwner = id;
      }, id),
    );
  };
  const readTree = () => evaluate(pageCall(paneTree));
  for (const id of ['qa-root-one', 'qa-root-two']) {
    await face(id);
    await click(`[data-qa-owner="${id}"] ${fileSelector(image)}`, 2);
    await until(
      readTree,
      (tree) => tree.find((root) => root.id === id)?.children.length === 1,
      `${id} owns its preview`,
    );
    await delay(1200);
    await settleCamera();
  }
  const owned = await readTree();
  assert.notEqual(owned[0].children[0], owned[1].children[0]);
  await face('qa-root-two');
  await click(`[data-qa-owner="qa-root-two"] ${fileSelector(image)}`, 2);
  await delay(650);
  assert.deepEqual(await readTree(), owned, 'reopening a file stays inside its own root');
  await delay(800);
  const identities = await enginePlaneIDs();
  await reloadPage();
  await restoredEngine(4);
  assert.equal(await enginePlaneIDs(), identities);
  assert.deepEqual(await readTree(), owned, 'root ownership survives saved-layout reopening');
  assert.deepEqual(await inventory(), before);
  await evaluate(pageCall(saveState, original));
  await reloadPage();
  await restoredEngine(1);
  await settleCamera();
  console.log(
    'Preview ownership: independent same-file children in two roots, same-root reuse and exact restoration without duplicates.',
  );
}

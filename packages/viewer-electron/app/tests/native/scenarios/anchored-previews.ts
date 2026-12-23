/** A linked plane opens at its source row, and every folder view owns its range keys. */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { animationFrames, countOf, exists, focus } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import type { SmokeWindow } from '@tests/native/smoke/engine';
import { cameraJSON, frameFirstPlane } from '@tests/native/smoke/engine';
import { fileSelector, saveState } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

/** The first root's location and its first child's, with the bridge between them. */
function firstBranch() {
  const root = (window as unknown as SmokeWindow).__qaEngine.tree.get()[0],
    child = root.children![0];
  return {
    parent: root.location,
    child: child.location,
    link: child.linkCoordinates!,
    offset: child.bridgeOffset!,
    angle: child.planeAngle,
  };
}

/** The vertical centre of a row in its plane's own coordinates. */
function rowCentreInPlane(row: string) {
  const element = document.querySelector(row)!;
  const plane = element.closest<HTMLElement>('[data-plurid-plane]')!;
  const r = element.getBoundingClientRect(),
    p = plane.getBoundingClientRect();
  return ((r.y + r.height / 2 - p.y) * plane.offsetHeight) / p.height;
}

export async function verifyAnchoredPreviews(smoke: Smoke): Promise<void> {
  const {
    fixture,
    evaluate,
    until,
    key,
    paletteCommand,
    settleCamera,
    snapshot,
    reloadPage,
    restoredEngine,
    savedState,
  } = smoke;

  await delay(800);
  const original = await savedState();
  const folder = path.join(fixture.root, 'Anchor tests');
  await mkdir(folder);
  await Promise.all(
    Array.from({ length: 320 }, (_, i) =>
      writeFile(path.join(folder, `${String(i).padStart(3, '0')}.txt`), 'preview fixture'),
    ),
  );
  const seeded = structuredClone(original);
  const base = seeded.workspaces[0].panes.find((pane) => pane.type === 'folder')!;
  seeded.workspaces[0] = {
    ...seeded.workspaces[0],
    roots: ['qa-anchor-root'],
    activePane: 'qa-anchor-root',
    arrangement: {},
    panes: [{ ...base, id: 'qa-anchor-root', path: folder, history: [folder], historyIndex: 0 }],
  };
  await evaluate(pageCall(saveState, seeded));
  await reloadPage();
  await restoredEngine(1);
  await settleCamera();
  await evaluate(focus('.folder-explorer'));
  await key('End', 'End');
  const source = path.join(folder, '319.txt');
  await until(() => evaluate(exists(fileSelector(source))), Boolean, 'virtualized last file');
  await evaluate(
    pageCall(() => {
      document.querySelector('.file-scroll')!.scrollTop = 0;
    }),
  );
  await until(
    () => evaluate(exists(fileSelector(source))),
    (value) => !value,
    'unmounted selected source row',
  );
  await paletteCommand('Open Linked Plane');
  await until(
    () =>
      evaluate(
        pageCall(
          () => (window as unknown as SmokeWindow).__qaEngine.tree.get()[0].children!.length,
        ),
      ),
    (value) => value === 1,
    'preview beside a revealed virtual source',
  );
  await settleCamera();
  const nodes = await evaluate(pageCall(firstBranch));
  assert.equal(nodes.angle, 90.1);
  assert.ok(Math.abs(nodes.child.rotateY - nodes.parent.rotateY - 90.1) < 0.01);
  assert.equal(nodes.parent.rotateX, nodes.child.rotateX);
  assert.ok(
    Math.abs(nodes.child.translateY - nodes.parent.translateY - nodes.link.y - nodes.offset) < 1,
  );
  await evaluate(pageCall(frameFirstPlane));
  await settleCamera();
  const expected = await evaluate(pageCall(rowCentreInPlane, fileSelector(source)));
  assert.ok(
    Math.abs(nodes.link.y - expected) < 3,
    `Preview must use the visible source row: ${JSON.stringify({ actual: nodes.link.y, expected })}`,
  );
  await snapshot('desktop-native-file-anchored-preview.png');
  for (const mode of ['Grid', 'Columns', 'Gallery', 'List']) {
    await evaluate(focus('.folder-explorer'));
    await paletteCommand(`${mode} View`);
    await evaluate(focus('.folder-explorer'));
    const camera = await evaluate(pageCall(cameraJSON));
    await key('End', 'End');
    await key('ArrowUp', 'ArrowUp', 8);
    await key('ArrowUp', 'ArrowUp', 8);
    await evaluate(animationFrames(2));
    assert.ok(
      (await evaluate(countOf('.folder-explorer [data-file-path][aria-selected=true]'))) > 1,
      `${mode} range selection`,
    );
    assert.equal(
      await evaluate(pageCall(cameraJSON)),
      camera,
      `${mode} keys must not rotate the camera`,
    );
    await key('Escape', 'Escape');
  }
  await evaluate(pageCall(saveState, original));
  await reloadPage();
  await restoredEngine(1);
  await settleCamera();
  console.log(
    'Anchoring: a scrolled-out virtual source is revealed before spawning a 90.1° parent-relative preview at its row; all four views own range keys.',
  );
}

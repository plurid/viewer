/** Tiling, arrangement Undo and wheel routing with the published engine. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { animationFrames, exists, focus } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { cameraJSON } from '@tests/native/smoke/engine';
import { centreOf, fileSelector } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

function folderPlaneBounds() {
  const bounds = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  };
  return {
    canvas: bounds(document.querySelector('.workspace-surface')!),
    planes: Array.from(
      document.querySelectorAll('[data-plurid-plane]:has(.folder-plane)'),
      (element) => ({
        id: element.querySelector<HTMLElement>('[data-viewer-plane]')!.dataset.viewerPlane!,
        ...bounds(element),
      }),
    ),
  };
}

const titleOf = (selector: string) => document.querySelector<HTMLElement>(selector)!.title;

export async function verifyPublishedPlaneInput(smoke: Smoke): Promise<void> {
  const {
    fixture,
    evaluate,
    until,
    pointer,
    click,
    key,
    paletteCommand,
    settleCamera,
    closePreview,
    snapshot,
  } = smoke;

  const sourceID = fixture.state.workspaces[0].roots[0];
  const plane = (id: string) =>
    `[data-plurid-plane]:has([data-viewer-plane=${JSON.stringify(id)}])`;
  const folders = () => evaluate(pageCall(folderPlaneBounds));
  const camera = () => evaluate(pageCall(cameraJSON));
  const near = (actual: number, expected: number, label: string) =>
    assert.ok(Math.abs(actual - expected) < 2, `${label}: ${actual} vs ${expected}`);
  const roots = (count: number) =>
    until(folders, (value) => value.planes.length === count, `${count} files planes`);
  await paletteCommand('View Side by Side');
  await roots(2);
  await settleCamera();
  let layout = await folders();
  let ordered = layout.planes.toSorted((a, b) => a.x - b.x);
  near(ordered[0].x, layout.canvas.x + 8, 'left inset');
  near(ordered[1].x + ordered[1].width, layout.canvas.x + layout.canvas.width - 8, 'right inset');
  near(ordered[0].width, ordered[1].width, 'equal side-by-side widths');
  near(ordered[1].x - ordered[0].x - ordered[0].width, 12, 'side-by-side gap');
  const peerID = ordered.find((item) => item.id !== sourceID)!.id;
  await click(
    `${plane(peerID)} .location[data-location-path=${JSON.stringify(path.join(fixture.files, 'Documents'))}]`,
  );
  await until(
    () => evaluate(pageCall(titleOf, plane(peerID) + ' .plane-heading')),
    (value) => value.endsWith('/Documents'),
    'independent peer navigation',
  );
  assert.equal(
    await evaluate(pageCall(titleOf, plane(sourceID) + ' .plane-heading')),
    fixture.files,
  );
  await click(`${plane(peerID)} [aria-label="Close plane"]`);
  await roots(1);
  await paletteCommand('Full Width');
  await settleCamera();
  layout = await folders();
  near(layout.planes[0].width, layout.canvas.width - 16, 'remaining plane full width');
  await paletteCommand('Undo Arrangement');
  await settleCamera();
  near((await folders()).planes[0].width, ordered[0].width, 'Undo full width');
  await paletteCommand('Undo Arrangement');
  await roots(2);
  await paletteCommand('Undo Arrangement');
  await roots(1);
  await paletteCommand('View Stacked');
  await roots(2);
  await settleCamera();
  layout = await folders();
  ordered = layout.planes.toSorted((a, b) => a.y - b.y);
  for (const item of ordered) near(item.width, layout.canvas.width - 16, 'stacked full width');
  near(ordered[0].height, ordered[1].height, 'equal stacked heights');
  near(ordered[1].y - ordered[0].y - ordered[0].height, 12, 'stacked gap');
  const top = plane(ordered[0].id);
  const scrollTop = () =>
    evaluate(
      pageCall(
        (selector: string) => document.querySelector(selector)!.scrollTop,
        top + ' .sidebar-scroll',
      ),
    );
  const point = () =>
    evaluate(
      pageCall((selector: string) => {
        const rect = document.querySelector(selector)!.getBoundingClientRect();
        return { x: rect.x + 60, y: rect.y + 80 };
      }, top + ' .sidebar-scroll'),
    );
  const wheel = async (deltaY: number, modifiers = 0) =>
    pointer.wheel(await point(), { deltaY, modifiers });
  // The palette returned focus to its ⌘K button, outside the space; Escape releases the plane that
  // holds the wheel only from inside it.
  await evaluate(focus(`${top} .folder-explorer`));
  await key('Escape', 'Escape');
  let before = await camera();
  const originalScroll = await scrollTop();
  await wheel(-60);
  await until(camera, (value) => value !== before, 'hover scroll moves camera');
  await settleCamera();
  assert.equal(
    await scrollTop(),
    originalScroll,
    'Hover scroll must not scroll the unselected sidebar',
  );
  await click(`${top} .plane-heading`);
  await until(
    () =>
      evaluate(
        pageCall(
          (selector: string) =>
            document.querySelector<HTMLElement>(selector)!.dataset.scrollSelected === 'true',
          top + ' [data-viewer-plane]',
        ),
      ),
    Boolean,
    'clicked plane owns scrolling',
  );
  before = await camera();
  await wheel(90);
  await until(scrollTop, (value) => value > originalScroll + 50, 'selected sidebar scrolls');
  assert.equal(await camera(), before, 'Selected plane scroll must not move the camera');
  await key('Escape', 'Escape');
  const selectedScroll = await scrollTop();
  before = await camera();
  await wheel(30);
  await until(camera, (value) => value !== before, 'Escape releases plane scrolling');
  await settleCamera();
  assert.equal(await scrollTop(), selectedScroll, 'Released sidebar must not keep scrolling');
  await paletteCommand('Frame Plane');
  await settleCamera();
  await click(`${top} .plane-heading`);
  await paletteCommand('Fill Workspace');
  await settleCamera();
  const note = path.join(fixture.files, 'README.md');
  await click(`${top} ${fileSelector(note)}`);
  await key(' ', 'Space');
  await until(() => evaluate(exists('dialog[open]')), Boolean, 'Space preview');
  before = await camera();
  const previewPoint = await evaluate(pageCall(centreOf, 'dialog[open]'));
  await pointer.wheel(previewPoint, { deltaY: 120, modifiers: 8 });
  await evaluate(animationFrames(2));
  assert.equal(
    await camera(),
    before,
    'Quick Preview must isolate navigation-modified wheel input',
  );
  await closePreview();
  await snapshot('desktop-native-published-plane-input.png');
  console.log(
    'Published Plurid native checks passed: side-by-side and stacked full-width tiling, independent navigation, close/full-width and arrangement Undo, hover/selected/Escape wheel routing, and modal preview isolation.',
  );
}

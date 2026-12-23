/** Copy Path, engineering models and measurement, and files opened as root planes. */
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  captureClipboard,
  clipboardBlocked,
  clipboardStep,
  clipboardText,
  restoreClipboard,
} from '@tests/native/runtime/clipboard';
import { countOf, exists, focus, requiredAttribute, textOf } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import type { SmokeWindow } from '@tests/native/smoke/engine';
import { planeCount } from '@tests/native/smoke/engine';
import { centreOf, fileSelector } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';
import { verifySettingsRefinements } from './refinements-settings';

/** The painted gap between the Name and Date modified labels, in page and plane pixels. */
function headerLabelGap() {
  const first = document.querySelector<HTMLElement>(
    '.file-heading[data-column=name] .column-label',
  )!;
  const next = document.querySelector('.file-heading[data-column=modified] .column-label')!;
  const bounds = first.getBoundingClientRect();
  const scale = bounds.width / first.offsetWidth;
  const painted = next.getBoundingClientRect().left - bounds.right;
  return { painted, local: painted / scale, scale };
}

/** After two frames, whether the row lies inside the file list's scrolled view. */
async function settledRowInView(row: string) {
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  const element = document.querySelector(row);
  const scroll = document.querySelector('.file-scroll')!;
  return (
    !!element &&
    element.getBoundingClientRect().top >= scroll.getBoundingClientRect().top &&
    element.getBoundingClientRect().bottom <= scroll.getBoundingClientRect().bottom
  );
}

/** Copy Path for a file, a folder and the background: replaces the Mac's clipboard, then puts back
 * every item that was on it, unless the person copied something meanwhile. */
async function copyPathsThroughClipboard(smoke: Smoke): Promise<void> {
  const { fixture, command, evaluate, until, click, key, contextMenu, snapshot } = smoke;
  const previousClipboard = await captureClipboard();
  const readme = path.join(fixture.files, 'README.md');
  let copiedText = '';
  try {
    await evaluate(pageCall((file: string) => window.viewer.clipboardWrite([file], true), readme));
    await contextMenu(fileSelector(readme));
    await click('.context-menu [data-menu-id="copy-path"]');
    copiedText = readme;
    await until(
      clipboardText,
      (value) => value === copiedText,
      'Copy path writes the selected file pathname',
    );
    await until(
      () => evaluate(pageCall(() => window.viewer.clipboardRead())),
      (value) => value === null,
      'Copy path clears an earlier cut operation',
    );
    await contextMenu(fileSelector(readme));
    assert.equal(await evaluate(countOf('[data-menu-id="recent.copy-path"]')), 1);
    assert.equal(await evaluate(countOf('[data-menu-id="copy-path"]')), 1);
    await snapshot('desktop-native-additive-recents.png');
    await command('Input.insertText', { text: 'copy path' });
    assert.equal(
      await evaluate(countOf('.context-menu [data-menu-id="copy-path"]')),
      1,
      'Search has one result per command',
    );
    await key('Escape', 'Escape');
    await contextMenu(fileSelector(path.join(fixture.files, 'Models')));
    await click('.context-menu [data-menu-id="copy-path"]');
    copiedText = path.join(fixture.files, 'Models');
    await until(clipboardText, (value) => value === copiedText, 'Copy path writes folder pathname');
    await evaluate(
      pageCall(() =>
        document.querySelector('.file-scroll')!.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: 450,
            clientY: 420,
          }),
        ),
      ),
    );
    await until(
      () => evaluate(exists('.context-menu [data-menu-id="copy-path"]')),
      Boolean,
      'Copy path is available in the current folder menu',
    );
    await click('.context-menu [data-menu-id="copy-path"]');
    copiedText = fixture.files;
    await until(
      clipboardText,
      (value) => value === copiedText,
      'Background menu copies current folder pathname',
    );
  } finally {
    // Restore only our last write; preserve anything the user copied during this check.
    if (copiedText) await restoreClipboard(previousClipboard, copiedText);
  }
}

async function verifyHeaderGutter(smoke: Smoke): Promise<void> {
  const { evaluate, snapshot } = smoke;
  const headerGap = await evaluate(pageCall(headerLabelGap));
  // Four-pixel margins on both labels leave an eight-pixel logical paint gap.
  // Camera projection and fractional layout must not change this layout assertion.
  assert.ok(
    headerGap.local >= 8 - 0.25,
    'Sort-button horizontal insets: ' + JSON.stringify(headerGap),
  );
  await evaluate(focus('.file-heading[data-column=name] .column-label'));
  await snapshot('desktop-native-header-gutter.png');
}

async function verifyEngineeringModels(smoke: Smoke): Promise<void> {
  const { fixture, evaluate, until, pointer, click, preview, closePreview, snapshot } = smoke;
  await preview(path.join(fixture.files, 'Cube.step'), '1 mesh');
  await until(
    () => evaluate(textOf('.model-dimensions')),
    (value) => value === '300 × 300 × 300 mm',
    'Packaged STEP worker renders physical dimensions',
    60000,
  );
  const measure = '.quick-preview-dialog [data-header-item="measure"]';
  await click(measure);
  await until(
    () => evaluate(requiredAttribute(measure, 'aria-pressed')),
    (pressed) => pressed === 'true',
    'enabled surface measurement',
  );
  const center = await evaluate(pageCall(centreOf, '.model-stage canvas'));
  for (const offset of [-20, 20]) await pointer.click({ x: center.x + offset, y: center.y });
  await until(
    () => evaluate(textOf('.model-measurement')),
    (value) => /^Distance: [1-9]/.test(value),
    'Surface-point distance measurement',
  );
  await snapshot('desktop-native-step-measure.png');
  await closePreview();
  await preview(path.join(fixture.files, 'Printed.3mf'), '1 mesh');
  await until(
    () => evaluate(textOf('.model-dimensions')),
    (value) => value === '25.4 × 25.4 × 25.4 mm',
    '3MF inch coordinates normalize to millimeters',
  );
  await snapshot('desktop-native-printing-3mf.png');
  await closePreview();
  await preview(path.join(fixture.files, 'Triangle.ply'), '1 mesh');
  await until(
    () => evaluate(textOf('.model-dimensions')),
    (value) => value === '1 × 1 × 0 units',
    'PLY geometry renders with explicit unknown units',
  );
  await closePreview();
  await preview(path.join(fixture.files, 'Broken.step'), "Can't show this model");
  await closePreview();
  if (process.env.VIEWER_TEST_STEP_FILE) {
    await evaluate(
      pageCall(
        (row: string) => document.querySelector(row)!.scrollIntoView({ block: 'center' }),
        fileSelector(path.join(fixture.files, 'User panel.step')),
      ),
    );
    await preview(path.join(fixture.files, 'User panel.step'), ' mesh');
    await until(
      () => evaluate(textOf('.model-dimensions')),
      (value) => /mm$/.test(value),
      'Read-only copy of the user STEP model renders',
    );
    await snapshot('desktop-native-user-step.png');
    await closePreview();
  }
}

async function verifyTriangleModels(smoke: Smoke): Promise<void> {
  const { fixture, evaluate, until, text, click, preview, closePreview } = smoke;
  await evaluate(
    pageCall(() => {
      document.querySelector('.file-scroll')!.scrollTop = 0;
    }),
  );
  await until(
    () => evaluate(pageCall(settledRowInView, fileSelector(path.join(fixture.files, 'Models')))),
    Boolean,
    'Models row settles after virtual scrolling',
  );
  await click(fileSelector(path.join(fixture.files, 'Models')), 2);
  await until(text, (value) => value.includes('Triangle.glb'), 'Model fixture folder opened');
  for (const extension of ['glb', 'gltf', 'obj', 'stl', 'fbx']) {
    await preview(
      path.join(fixture.files, 'Models', `Triangle.${extension}`),
      '1 mesh · 1 triangle · 3 vertices',
    );
    await closePreview();
  }
}

async function verifyIndependentRoots(smoke: Smoke): Promise<void> {
  const {
    fixture,
    command,
    evaluate,
    until,
    key,
    contextMenu,
    paletteCommand,
    restoredEngine,
    savedState,
  } = smoke;
  await paletteCommand('Parent Folder');
  await contextMenu(fileSelector(path.join(fixture.files, 'Models')));
  await command('Input.insertText', { text: 'Open in Another Plane' });
  await key('Enter', 'Enter');
  await restoredEngine(2);
  await paletteCommand('Dock Plane');
  await until(
    savedState,
    (state) =>
      state.workspaces[0].roots.length === 2 &&
      state.workspaces[0].panes.at(-1)?.path === path.join(fixture.files, 'Models'),
    'Folder opens as an independent root',
  );
  await contextMenu(fileSelector(path.join(fixture.files, 'Models', 'Triangle.stl')));
  await command('Input.insertText', { text: 'Open in Another Plane' });
  await key('Enter', 'Enter');
  await restoredEngine(3);
  await until(
    () => evaluate(pageCall(planeCount)),
    (count) => count === 3,
    'File opens as an independent root',
  );
  assert.equal(
    await evaluate(
      pageCall(() =>
        (window as unknown as SmokeWindow).__qaEngine.tree
          .get()
          .every((node) => !node.children?.length),
      ),
    ),
    true,
  );
}

export async function verifyRefinements(smoke: Smoke): Promise<void> {
  const { paletteCommand, settleCamera } = smoke;
  await paletteCommand('Dock Plane');
  await settleCamera();
  await clipboardStep('Copy Path and restoring the clipboard', () =>
    copyPathsThroughClipboard(smoke),
  );
  await verifyHeaderGutter(smoke);
  await verifyEngineeringModels(smoke);
  await verifyTriangleModels(smoke);
  await verifyIndependentRoots(smoke);
  await verifySettingsRefinements(smoke);
  console.log(
    `Refinements: ${clipboardBlocked() ? '' : 'additive recents, text path clipboard, '}independent roots, STEP/3MF/PLY and measurements, all Settings categories at normal/minimum sizes, toolbar states and separate first-plane preference.`,
  );
}

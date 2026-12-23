/** DXF drawings, measured in Quick Preview and in a linked plane, and the workspace picker. */
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  animationFrames,
  click as clickElement,
  countOf,
  exists,
  patchSettings,
  textOf,
} from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { choiceButton } from '@tests/native/smoke/controls';
import type { SmokeWindow } from '@tests/native/smoke/engine';
import { cameraJSON } from '@tests/native/smoke/engine';
import { activeLabel, bodyText, fileSelector, pageLook } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

/** Where the fixture's 200 by 100 rectangle corners fall on the fitted drawing stage. */
function drawingCorners() {
  const stage = document.querySelector('.dxf-stage')!.getBoundingClientRect(),
    scale = Math.min((stage.width - 80) / 200, (stage.height - 80) / 100);
  return [
    [0, 0],
    [200, 0],
    [200, 100],
    [0, 100],
  ].map(([x, y]) => ({
    x: stage.left + stage.width / 2 + (x - 100) * scale,
    y: stage.top + stage.height / 2 - (y - 50) * scale,
  }));
}

/** Records each label the drawing canvas paints in `window.__qaDrawingLabels`. */
function recordDrawingLabels() {
  const context = document.querySelector<HTMLCanvasElement>('.dxf-stage canvas')!.getContext('2d')!;
  const original = context.fillText.bind(context);
  const page = window as unknown as SmokeWindow;
  page.__qaDrawingLabels = [];
  context.fillText = (value, x, y, ...args) => {
    page.__qaDrawingLabels.push({ value, x, y, width: context.measureText(value).width });
    original(value, x, y, ...args);
  };
  page.__qaDrawingRestore = () => {
    context.fillText = original;
  };
}

/** Whether the area label lies outside the floating readout. */
function areaLabelClear() {
  const readout = document.querySelector<HTMLElement>('.dxf-readout')!;
  const label = (window as unknown as SmokeWindow).__qaDrawingLabels.find(
    (row) => row.value === '31 in²',
  );
  return (
    !!label &&
    (label.x >= readout.offsetLeft + readout.offsetWidth ||
      label.x + label.width <= readout.offsetLeft ||
      label.y - 14 >= readout.offsetTop + readout.offsetHeight ||
      label.y <= readout.offsetTop)
  );
}

/** Whether the draft controls, units and instructions fit the drawing status bar. */
function draftControlsFit() {
  const row = document.querySelector('.dxf-info')!.getBoundingClientRect();
  const finish = document.querySelector<HTMLButtonElement>('.dxf-draft-controls button')!;
  const actions = document.querySelector('.dxf-draft-controls')!.getBoundingClientRect();
  const units = document.querySelector('.dxf-units')!.getBoundingClientRect();
  const instructions = document.querySelector<HTMLElement>('.dxf-guidance > span:first-child')!;
  return (
    !finish.disabled &&
    actions.right <= row.right &&
    actions.top >= row.top &&
    actions.bottom <= row.bottom &&
    units.right <= actions.left &&
    instructions.title.includes('↩') &&
    document.querySelector<HTMLElement>('.dxf-info')!.offsetHeight === 34
  );
}

/** Whether the drawing canvas's corner shows its `--field` colour. */
function paintsFieldColour() {
  const canvas = document.querySelector<HTMLCanvasElement>('.dxf-stage canvas')!;
  const probe = document.createElement('canvas').getContext('2d')!;
  probe.fillStyle = getComputedStyle(canvas).getPropertyValue('--field').trim();
  probe.fillRect(0, 0, 1, 1);
  const expected = probe.getImageData(0, 0, 1, 1).data;
  const pixels = canvas.getContext('2d')!.getImageData(0, 0, 8, 8).data;
  for (let i = 0; i < pixels.length; i += 4)
    if (pixels[i] === expected[0] && pixels[i + 1] === expected[1] && pixels[i + 2] === expected[2])
      return true;
  return false;
}

/** Whether a linked drawing's details and guidance line up before its open action; its plane's
 * header has the name. */
function drawingHeaderAligned() {
  const host = document.querySelector('.preview-host[data-preview-module="dxf"]')!;
  const details = host.querySelector('.preview-file-details')!.getBoundingClientRect();
  const guide = host.querySelector('.dxf-guidance')!.getBoundingClientRect();
  const open = host.querySelector('.preview-info button')!.getBoundingClientRect();
  return (
    !host.querySelector('.preview-filename:not(.preview-info-measure)') &&
    Math.abs(details.left - guide.left) < 1 &&
    details.right < open.left
  );
}

async function checkDrawingToolbar(
  smoke: Smoke,
  selector: string,
  height: number,
  count: number,
): Promise<void> {
  const { evaluate } = smoke;
  const controls = await evaluate(
    pageCall(
      (selector: string) =>
        Array.from(document.querySelectorAll<HTMLElement>(selector), (element) => ({
          height: element.offsetHeight,
          center: element.getBoundingClientRect().top + element.getBoundingClientRect().height / 2,
        })),
      selector,
    ),
  );
  assert.ok(controls.length >= count, 'All drawing tools are present');
  assert.ok(
    controls.every((control) => control.height === height),
    `Drawing buttons and selectors share a ${height}px height: ${JSON.stringify(controls)}`,
  );
  assert.ok(
    Math.max(...controls.map((control) => control.center)) -
      Math.min(...controls.map((control) => control.center)) <
      1,
    'Drawing controls align vertically',
  );
}

async function verifyDrawingMeasurements(smoke: Smoke): Promise<void> {
  const {
    fixture,
    evaluate,
    until,
    pointer,
    click,
    key,
    choose,
    preview,
    resizeWindow,
    restoreWindowSize,
    snapshot,
  } = smoke;
  await preview(path.join(fixture.files, 'Panel.dxf'), 'Click geometry');
  await until(
    () => evaluate(exists('.dxf-viewer[data-dxf-entities="6"]')),
    Boolean,
    'parsed drawing in worker',
  );
  assert.equal(
    await evaluate(
      pageCall(() => document.querySelector<HTMLElement>('.dxf-viewer')!.dataset.dxfUnits),
    ),
    '4',
  );
  await checkDrawingToolbar(smoke, '.quick-preview-tools .preview-toolbar > button', 28, 4);
  assert.equal(
    await evaluate(pageCall(() => document.querySelector<HTMLElement>('.dxf-info')!.offsetHeight)),
    34,
    'Quick Preview retains the compact drawing status bar',
  );
  assert.equal(
    await evaluate(
      pageCall(() => {
        const guide = document
          .querySelector('.dxf-guidance > span:first-child')!
          .getBoundingClientRect();
        const units = document.querySelector('.dxf-units')!.getBoundingClientRect();
        return units.left >= guide.right && units.left - guide.right < 12;
      }),
    ),
    true,
    'Drawing units stay beside the instructions',
  );
  const tool = async (value: string) => {
    await choose('Drawing tool', value);
    await evaluate(animationFrames(2));
  };
  const corners = () => evaluate(pageCall(drawingCorners));
  const pick = async (point: { x: number; y: number }) => {
    assert.equal(
      await evaluate(
        pageCall(
          (x: number, y: number) => document.elementFromPoint(x, y)?.tagName,
          point.x,
          point.y,
        ),
      ),
      'CANVAS',
      'Every measured vertex remains hit-testable, including while an area draft is open',
    );
    await pointer.click(point);
  };
  await tool('distance');
  const points = await corners();
  await pick(points[0]);
  await pick(points[1]);
  await until(
    () => evaluate(textOf('[data-dxf-last-measurement]')),
    (value) => value.includes('200 mm'),
    'snapped model-space distance',
  );
  await tool('angle');
  await pick(points[1]);
  await pick(points[0]);
  await pick(points[3]);
  await until(
    () => evaluate(textOf('[data-dxf-last-measurement]')),
    (value) => value.includes('90.00°'),
    'three-point angle',
  );
  await tool('area');
  for (const point of points) await pick(point);
  await key('Enter', 'Enter');
  await until(
    () => evaluate(textOf('[data-dxf-last-measurement]')),
    (value) => value.includes('20,000 mm²'),
    'closed polygon area',
  );
  await click('[aria-label="Show drawing details"]');
  assert.equal(await evaluate(countOf('.dxf-measurement')), 3);
  await choose('Drawing measurement units', '1');
  await until(
    () => evaluate(textOf('[data-dxf-last-measurement]')),
    (value) => value.includes('31 in²'),
    'square unit conversion',
  );
  // Opening details changes the drawing viewport: fit mode must reframe, not clip geometry.
  await tool('distance');
  const detailPoints = await corners();
  await pick(detailPoints[0]);
  await pick(detailPoints[1]);
  await until(
    () => evaluate(textOf('[data-dxf-last-measurement]')),
    (value) => value.includes('7.874 in'),
    'fitted drawing retains true coordinates after opening details',
  );
  await snapshot('desktop-native-dxf-measurements.png');
  await resizeWindow(780, 560);
  await evaluate(animationFrames(2));
  const compactPoints = await corners();
  await pick(compactPoints[0]);
  await pick(compactPoints[1]);
  await until(
    () => evaluate(countOf('.dxf-measurement')),
    (count) => count === 5,
    'fitted drawing remains measurable after window resize',
  );
  const compactBounds = await evaluate(
    pageCall(() => {
      const viewer = document.querySelector('.dxf-viewer')!;
      return {
        overflow: viewer.scrollWidth > viewer.clientWidth,
        bottom: viewer.getBoundingClientRect().bottom,
      };
    }),
  );
  assert.equal(compactBounds.overflow, false);
  assert.ok(compactBounds.bottom <= 560);
  // Observe actual canvas text placements rather than duplicating its placement calculation.
  await evaluate(pageCall(recordDrawingLabels));
  await click('[aria-label="Fit drawing"]');
  await evaluate(animationFrames(2));
  assert.equal(
    await evaluate(pageCall(areaLabelClear)),
    true,
    'The complete area annotation stays outside the floating readout in the minimum window',
  );
  await evaluate(pageCall(() => (window as unknown as SmokeWindow).__qaDrawingRestore()));
  await snapshot('desktop-native-dxf-minimum.png');
  await tool('area');
  for (const point of compactPoints.slice(0, 3)) await pick(point);
  assert.equal(
    await evaluate(pageCall(draftControlsFit)),
    true,
    'Area instructions, units and enabled draft controls fit in the minimum window',
  );
  await snapshot('desktop-native-dxf-draft-minimum.png');
  await click('[aria-label="Cancel measurement"]');
  await tool('distance');
  await restoreWindowSize();
}

async function verifyDrawingLooks(smoke: Smoke): Promise<void> {
  const { evaluate, until, click, key, settleCamera, closePreview, snapshot } = smoke;
  const setLook = async (look: 'dark' | 'light') => {
    await evaluate(patchSettings({ path: 'settings.appearance', value: look }));
    await until(
      () => evaluate(pageCall(pageLook)),
      (value) => value === look,
      'drawing appearance update',
    );
    await until(
      () => evaluate(pageCall(paintsFieldColour)),
      Boolean,
      `canvas painted the live ${look} palette`,
    );
  };
  await setLook('light');
  await snapshot('desktop-native-dxf-light.png');
  await setLook('dark');
  await settleCamera();
  const camera = await evaluate(pageCall(cameraJSON));
  await click('.dxf-stage canvas');
  await key('ArrowRight', 'ArrowRight', 8);
  assert.equal(
    await evaluate(pageCall(cameraJSON)),
    camera,
    'Drawing keys do not rotate the Plurid camera',
  );
  await evaluate(clickElement('.dxf-layer input'));
  await click('[aria-label="Fit drawing"]');
  await evaluate(clickElement('.dxf-layer input'));
  await closePreview();
}

async function verifyLinkedDrawing(smoke: Smoke): Promise<void> {
  const {
    fixture,
    evaluate,
    until,
    click,
    paletteCommand,
    settleCamera,
    preview,
    closePreview,
    snapshot,
  } = smoke;
  await preview(path.join(fixture.files, 'Broken.dxf'), "Can't show this drawing");
  await closePreview();
  // Exercise the same module in an actual linked Plurid plane with header controls.
  await click(fileSelector(path.join(fixture.files, 'Panel.dxf')), 2);
  await settleCamera();
  await until(
    () => evaluate(exists('.plane-module-controls [aria-label="Drawing tool"]')),
    Boolean,
    'drawing tools in plane header',
  );
  // the plane's Essential header leaves the drawing grid to "…"
  await checkDrawingToolbar(smoke, '.plane-module-controls .preview-toolbar > button', 28, 4);
  await paletteCommand('Measure Distance');
  await until(
    () => evaluate(textOf(choiceButton('Drawing tool'))),
    (value) => value === 'Distance',
    'searchable preview measurement command',
  );
  assert.equal(
    await evaluate(pageCall(drawingHeaderAligned)),
    true,
    'Linked drawing type and size line up with its guidance before the external-open action',
  );
  await snapshot('desktop-native-dxf-plane.png');
  if (process.env.VIEWER_TEST_DXF_FILE) {
    await paletteCommand('Close Plane');
    await preview(path.join(fixture.files, 'User panel.dxf'), 'Click geometry');
    await until(
      () => evaluate(exists('.dxf-viewer[data-dxf-entities="5"]')),
      Boolean,
      'user drawing geometry',
    );
    await click('[aria-label="Show drawing details"]');
    await snapshot('desktop-native-dxf-user-panel.png');
    await closePreview();
  }
}

async function verifyWorkspacePicker(smoke: Smoke): Promise<void> {
  const {
    command,
    evaluate,
    until,
    key,
    paletteCommand,
    resizeWindow,
    restoreWindowSize,
    snapshot,
  } = smoke;
  await paletteCommand('Change Workspace');
  await until(
    () => evaluate(pageCall(activeLabel)),
    (value) => value === 'Search workspaces',
    'workspace picker focus',
  );
  assert.deepEqual(
    await evaluate(
      pageCall(() =>
        Array.from(document.querySelectorAll('.command-result'), (row) => row.textContent.trim()),
      ),
    ).then((value) =>
      value
        // offered only where VS Code’s Project Manager keeps a list on this Mac
        .filter((row) => !row.startsWith('Use VS Code Project Manager'))
        .map((row) =>
          row.includes('Engineering') ? 'Engineering' : row.includes('Studio') ? 'Studio' : row,
        ),
    ),
    ['Studio', 'Engineering'],
  );
  await snapshot('desktop-native-workspace-picker.png');
  await resizeWindow(780, 560);
  const pickerBounds = await evaluate(
    pageCall(() => {
      const picker = document.querySelector('.command-palette')!;
      return {
        bottom: picker.getBoundingClientRect().bottom,
        overflow: picker.scrollWidth > picker.clientWidth,
      };
    }),
  );
  assert.ok(pickerBounds.bottom <= 560);
  assert.equal(pickerBounds.overflow, false);
  await snapshot('desktop-native-workspace-picker-minimum.png');
  await restoreWindowSize();
  await key('Escape', 'Escape');
  await until(
    () => evaluate(pageCall(activeLabel)),
    (value) => value === 'Search commands',
    'workspace picker Escape returns to commands',
  );
  await command('Input.insertText', { text: 'Engineering' });
  await key('Enter', 'Enter');
  await until(
    () =>
      evaluate(
        pageCall(
          () =>
            document.querySelector('.workspace-menu-button')?.textContent ||
            document.body.innerText,
        ),
      ),
    (value) => value.includes('Engineering'),
    'direct name switches workspace',
  );
  await paletteCommand('Change Workspace');
  await until(
    () => evaluate(pageCall(activeLabel)),
    (value) => value === 'Search workspaces',
    'workspace picker after switch',
  );
  await command('Input.insertText', { text: 'Studio' });
  await key('Enter', 'Enter');
  await until(
    () => evaluate(pageCall(bodyText)),
    (value) => value.includes('Studio'),
    'filtered workspace restores original planes',
  );
}

export async function verifyDrawingsAndWorkspaces(smoke: Smoke): Promise<void> {
  await verifyDrawingMeasurements(smoke);
  await verifyDrawingLooks(smoke);
  await verifyLinkedDrawing(smoke);
  await verifyWorkspacePicker(smoke);
  console.log(
    'Drawing and workspace checks: worker parsing, snapped distance/angle/area, units, layers, gesture isolation, linked header commands, invalid files, and workspace picker/direct name switching.',
  );
}

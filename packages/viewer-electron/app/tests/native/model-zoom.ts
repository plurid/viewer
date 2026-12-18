/** A 3D model in a plane zooms from the wheel, a pinch and its Zoom commands, once it is clicked. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { SavedState } from '../../src/domain/contracts';
import { CURRENT_STATE_VERSION } from '../../src/domain/contracts';
import { normalizePreferences } from '../../src/domain/preferences/ui';
import { defaultSettings } from '../../src/domain/services';
import { temporaryRoot } from '../../tools/temporary';
import { ownedApp, until } from '../owned-app';
import { NativeInteractions } from './runtime/interactions';
import { animationFrames, textOf } from './runtime/page';
import { pageCall } from './runtime/page-function';

assert.equal(process.env.VIEWER_TEST_PRESERVE, '1');
assert.equal(process.env.VIEWER_TEST_NO_REMOVAL, '1');
assert.ok(process.env.VIEWER_TEST_BINARY);
const require = createRequire(import.meta.url);
const sample = path.join(
  path.dirname(require.resolve('occt-import-js/package.json')),
  'test/testfiles/simple-basic-cube/cube.stp',
);
const root = await realpath(await temporaryRoot('viewer-model-zoom-'));
const profile = path.join(root, 'Profile');
const folder = path.join(root, 'Files');
await Promise.all([profile, folder].map((file) => mkdir(file, { recursive: true })));
const step = path.join(folder, 'Part.step');
await writeFile(step, await readFile(sample), { flag: 'wx' });
const settings = defaultSettings(folder);
settings.providers = [];
settings.hotkey.enabled = false;
settings.agents.enabled = false;
const ui = normalizePreferences();
ui.sidebar.visible = false;
const state: SavedState = {
  version: CURRENT_STATE_VERSION,
  activeWorkspace: 'models',
  look: 'dark',
  favorites: [],
  recents: [],
  workspaces: [
    {
      id: 'models',
      name: 'Model zoom',
      roots: ['model'],
      activePane: 'model',
      arrangement: {},
      panes: [{ id: 'model', type: 'preview', path: step }],
    },
  ],
};
await writeFile(path.join(profile, 'config.jsonc'), JSON.stringify({ version: 1, settings, ui }), {
  flag: 'wx',
});
await writeFile(path.join(profile, 'viewer-state-v1.json'), JSON.stringify(state), { flag: 'wx' });
const app = await ownedApp(process.env.VIEWER_TEST_BINARY, profile);
const main = await app.connect();
const result: Record<string, unknown> = { root, binary: process.env.VIEWER_TEST_BINARY };
const checks: unknown[] = [];
result.checks = checks;
const actions = new NativeInteractions({ ...main, until });
/** Control, as `Input.dispatchMouseEvent` counts modifiers. Chromium sends a trackpad pinch as a
 * wheel event with Control set, while no Control key is down. */
const control = 2;
/** One wheel notch zooms a model by this much, as + and - do. */
const notch = 1.1;

/** Where the plane stands in the window: it changes when the space's camera moves. */
function planeGeometry() {
  const plane = document
    .querySelector('[data-viewer-plane="model"]')
    ?.closest('[data-plurid-plane]');
  if (!plane || document.querySelector('[data-plurid-motion]')) return null;
  const rect = plane.getBoundingClientRect();
  return [rect.x, rect.y, rect.width, rect.height].map((value) => Math.round(value * 100) / 100);
}
function canvasCenter() {
  const canvas = document.querySelector('.model-stage canvas');
  if (!canvas) throw new Error('Model canvas unavailable');
  const rect = canvas.getBoundingClientRect();
  return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
}
/** A point of the space that no plane or control covers. */
function backdropPoint() {
  for (const x of [12, innerWidth - 12]) {
    for (const y of [120, innerHeight - 40]) {
      const target = document.elementFromPoint(x, y);
      if (
        target?.closest('[data-plurid-entity="PluridView"]') &&
        !target.closest('[data-plurid-plane], [data-plurid-overlay], button')
      )
        return { x, y };
    }
  }
  throw new Error('No unobstructed backdrop');
}
/** The plane's place once the space's camera has come to rest. */
function space() {
  let last = '';
  let stable = 0;
  return until(
    () => main.evaluate(pageCall(planeGeometry)),
    (value) => {
      const current = JSON.stringify(value);
      stable = value && current === last ? stable + 1 : 0;
      last = current;
      return stable >= 3;
    },
    'Space camera settled',
  );
}
/** How far the model's camera stands from what it looks at, as the profile remembers it. A model
 * nobody has moved has no remembered camera. */
async function savedDistance(): Promise<number | undefined> {
  const saved = JSON.parse(
    await readFile(path.join(profile, 'viewer-state-v1.json'), 'utf8'),
  ) as SavedState;
  const camera = saved.previewStates?.['models:model']?.['model.camera'] as
    { position: number[]; target: number[] } | undefined;
  if (!camera) return undefined;
  return Math.hypot(...camera.position.map((value, index) => value - camera.target[index]!));
}
/** The remembered distance once the app has written a new one and it has stopped changing. The
 * preview remembers its camera a quarter of a second after it moves, and the profile is saved
 * after that. */
function moved(previous: number | undefined) {
  let last: number | undefined;
  let stable = 0;
  return until(
    savedDistance,
    (value) => {
      stable = value === last ? stable + 1 : 0;
      last = value;
      return value !== undefined && value !== previous && stable >= 5;
    },
    'Model camera moved',
  );
}
/** The remembered distance after two seconds in which the app wrote no other. */
function unmoved() {
  let last: number | undefined;
  let stable = 0;
  return until(
    savedDistance,
    (value) => {
      stable = value === last ? stable + 1 : 0;
      last = value;
      return stable >= 20;
    },
    'Model camera at rest',
  );
}
async function wheel(
  point: { x: number; y: number },
  deltaY: number,
  count: number,
  modifiers = 0,
) {
  for (let index = 0; index < count; index += 1) {
    await main.command('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      ...point,
      deltaX: 0,
      deltaY,
      modifiers,
    });
    await main.evaluate(animationFrames(2));
  }
}
async function press(point: { x: number; y: number }) {
  for (const type of ['mousePressed', 'mouseReleased'])
    await main.command('Input.dispatchMouseEvent', {
      type,
      button: 'left',
      buttons: type === 'mousePressed' ? 1 : 0,
      clickCount: 1,
      ...point,
    });
  await main.evaluate(animationFrames(4));
}
/** The model camera's distance after the last step. */
let current: number | undefined;
/** Runs `action` and asserts that it brought the model's camera `factor` times closer. */
async function zooms(label: string, factor: number, action: () => Promise<void>) {
  const before = current;
  await action();
  current = await moved(before);
  assert.ok(before && current, label + ': the model has a remembered camera');
  assert.ok(Math.abs(before / current / factor - 1) < 1e-6, `${label}: ${before} to ${current}`);
  checks.push({ label, before, after: current });
}

try {
  await main.command('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await until(
    () => main.evaluate(textOf('.model-statistics')),
    (text) => /\d+ mesh/.test(text),
    'Loaded model',
  );
  const model = await main.evaluate(pageCall(canvasCenter));

  // A plane nobody clicked leaves the wheel and the pinch to the space.
  const rest = await space();
  await wheel(model, -100, 2);
  const wheeled = await space();
  assert.notDeepEqual(wheeled, rest, 'A wheel over an unclicked model moves the space');
  await wheel(model, -6, 4, control);
  const pinched = await space();
  assert.notDeepEqual(pinched, wheeled, 'A pinch over an unclicked model zooms the space');
  assert.equal(await unmoved(), undefined, 'The unclicked model stays where it was');
  checks.push({ label: 'Unclicked plane', rest, wheeled, pinched });
  // Back out about the same point, so the backdrop shows beside the plane again.
  await wheel(model, 6, 4, control);
  await wheel(model, 100, 2);

  // Clicked, the model takes both, and the space stays where it is.
  const point = await main.evaluate(pageCall(canvasCenter));
  await press(point);
  const held = await space();
  await wheel(point, -100, 1);
  current = await moved(undefined);
  await zooms('Two wheel notches in', notch ** 2, () => wheel(point, -100, 2));
  await zooms('Two wheel notches out', notch ** -2, () => wheel(point, 100, 2));

  // A pinch sends -100 ln(scale) pixels: four events of -6 px are a pinch out to 1.27 times.
  await zooms('A pinch out zooms the model in', Math.exp(0.24), () => wheel(point, -6, 4, control));
  await zooms('A pinch in zooms the model out', Math.exp(-0.24), () => wheel(point, 6, 4, control));
  assert.deepEqual(await space(), held, 'The space stays put while the model has the wheel');

  // The toolbar and the palette zoom two notches a press, whatever the pointer is.
  await zooms('Zoom in button', notch ** 2, () => actions.click('button[aria-label="Zoom in"]'));
  await zooms('Zoom out button', notch ** -2, () => actions.click('button[aria-label="Zoom out"]'));
  await zooms('Zoom In command', notch ** 2, () => actions.palette('Zoom In'));
  await zooms('Zoom Out command', notch ** -2, () => actions.palette('Zoom Out'));
  await actions.capture(path.join(root, 'model-plane.png'));

  // A click on the backdrop gives the wheel back to the space.
  await press(await main.evaluate(pageCall(backdropPoint)));
  const released = await space();
  await wheel(point, -6, 4, control);
  assert.notDeepEqual(await space(), released, 'A pinch zooms the space again after a release');
  assert.equal(await unmoved(), current, 'The released model keeps its zoom');
  checks.push({ label: 'Released plane' });
  result.status = 'passed';
} catch (error) {
  result.status = 'failed';
  result.error = String(error);
  const picture = await main.command<{ data: string }>('Page.captureScreenshot', { format: 'png' });
  await writeFile(path.join(root, 'failure.png'), Buffer.from(picture.data, 'base64'), {
    flag: 'wx',
  });
  throw error;
} finally {
  await writeFile(path.join(root, 'result.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
  console.log(root);
  await app.close(main);
}

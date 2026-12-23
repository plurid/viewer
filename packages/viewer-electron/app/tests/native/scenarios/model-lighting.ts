/** CAD faces stay readable while a model turns, in both looks and a small window. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  animationFrames,
  exists,
  requiredAttribute,
  requiredText,
} from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { cameraJSON } from '@tests/native/smoke/engine';
import { fileSelector } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

function modelCanvasBounds() {
  const rect = document.querySelector('.model-stage canvas')!.getBoundingClientRect();
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, scale: 1 };
}

/** Counts the pixels of a screenshot crop that differ from its first pixel, and the black ones. */
async function geometryStats(
  data: string,
  bounds: { x: number; y: number; width: number; height: number },
) {
  const image = new Image();
  image.src = 'data:image/png;base64,' + data;
  await image.decode();
  const scale = image.width / innerWidth;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bounds.width * scale);
  canvas.height = Math.round(bounds.height * scale);
  const context = canvas.getContext('2d')!;
  context.drawImage(
    image,
    bounds.x * scale,
    bounds.y * scale,
    bounds.width * scale,
    bounds.height * scale,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const background = pixels.slice(0, 3);
  let geometry = 0,
    black = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const rgb = pixels.slice(i, i + 3);
    if (Math.max(...rgb.map((value, index) => Math.abs(value - background[index]))) > 18) {
      geometry++;
      if (Math.max(...rgb) < 24) black++;
    }
  }
  return { geometry, blackFraction: geometry ? black / geometry : 1 };
}

/** Where a model plane's Frame model went: its header, or "…", which it leads once it gave way. */
type ModelFramePlace = 'header' | 'menu';

/**
 * Frames the previewed model as a person would: with the header's button, or, where a narrow
 * header gave the button way (DESIGN.md Header Spill Rule), with its row at the top of "…".
 */
export async function frameModel(smoke: Smoke): Promise<ModelFramePlace> {
  const { evaluate, until, click } = smoke;

  const button = '[aria-label="Frame model"]';
  const away = `${button}[data-spilled]`;
  if (!(await evaluate(exists(away)))) {
    await click(button);
    return 'header';
  }
  await click(`[data-plurid-plane]:has(${away}) [aria-label="Preview actions"]`);
  await until(
    () => evaluate(requiredAttribute('.context-menu [data-menu-id]', 'data-menu-id')),
    (id) => id === 'preview.model-frame',
    'Frame model leads "…"',
  );
  await click('.context-menu [data-menu-id="preview.model-frame"]');
  return 'menu';
}

export async function verifyModelLighting(smoke: Smoke): Promise<void> {
  const {
    fixture,
    command,
    evaluate,
    until,
    text,
    pointer,
    click,
    paletteCommand,
    preview,
    closePreview,
    appearance,
    resizeWindow,
    restoreWindowSize,
    snapshot,
  } = smoke;

  await paletteCommand('Dock Plane');
  await click(fileSelector(path.join(fixture.files, 'Models')), 2);
  await until(text, (value) => value.includes('Lighting.step'), 'Lighting fixture folder');
  const observations: { look: string; view: number; geometry: number; blackFraction: number }[] =
    [];
  for (const look of ['dark', 'light'] as const) {
    await appearance(look);
    await preview(path.join(fixture.files, 'Models', 'Lighting.step'), '1 mesh');
    const dimensions = await until(
      () => evaluate(requiredText('.model-dimensions')),
      (value) => /mm$/.test(value),
      'STEP conversion and model framing complete',
    );
    await frameModel(smoke);
    await evaluate(animationFrames(2));
    const worldCamera = await evaluate(pageCall(cameraJSON));
    for (let view = 0; view < 5; view++) {
      if (view === 4) {
        await resizeWindow(780, 560);
        await evaluate(animationFrames(2));
        await frameModel(smoke);
        await evaluate(animationFrames(2));
      }
      const bounds = await evaluate(pageCall(modelCanvasBounds));
      if (view > 0 && view < 4) {
        const [dx, dy] = [
          [0.5, 0],
          [0, -0.28],
          [0.2, 0.2],
        ][view - 1];
        const start = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
        const end = { x: start.x + dx * bounds.height, y: start.y + dy * bounds.height };
        await pointer.drag(start, end, 16);
        await delay(600);
      }
      // Cropped CDP captures temporarily resize offscreen WebGL surfaces. Capture
      // the settled viewport, then crop its bitmap without touching the renderer.
      const { data } = await command<{ data: string }>('Page.captureScreenshot', { format: 'png' });
      const stats = await evaluate(pageCall(geometryStats, data, bounds));
      observations.push({ look, view, ...stats });
      console.log('Model lighting:', observations.at(-1));
      assert.ok(stats.geometry > 500, 'Lighting check contains rendered geometry');
      assert.equal(await evaluate(requiredText('.model-dimensions')), dimensions);
      if (view < 4)
        assert.equal(
          await evaluate(pageCall(cameraJSON)),
          worldCamera,
          'Model orbit does not rotate the Plurid camera',
        );
      if (view === 0 || view === 2 || view === 4)
        await snapshot(`desktop-native-model-lighting-${look}-${view}.png`);
    }
    await restoreWindowSize();
    await closePreview();
  }
  for (const observation of observations)
    assert.ok(
      observation.blackFraction < 0.01,
      `CAD faces remain readable while orbiting: ${JSON.stringify(observation)}`,
    );
  for (const extension of ['glb', 'stl']) {
    await preview(
      path.join(fixture.files, 'Models', `Triangle.${extension}`),
      '1 mesh · 1 triangle · 3 vertices',
    );
    await closePreview();
  }
}

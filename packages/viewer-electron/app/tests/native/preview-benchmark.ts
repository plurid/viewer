/** Open linked planes in the packaged app. Keep the profile, permissioned copies and result together. */
import { decodePNG } from '@tools/review/png';
import { selectRow } from './runtime/select-row';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { constants, open, readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CURRENT_STATE_VERSION, type SavedState } from '@/domain/contracts';
import { defaultSettings } from '@/domain/services';
import { normalizePreferences } from '@/domain/preferences/ui';
import { localSamples } from '@tools/playground/catalog';
import { scorePreviews, type ViewingResult } from '@tools/qualification/preview-coverage';
import {
  viewingTasks,
  trialManifest,
  type PreviewTrial,
  type Check,
} from '@tools/qualification/viewing-tasks';
import { temporaryRoot } from '@tools/temporary';
import { ownedApp, until } from '@tests/owned-app';
import { buttonState, click, exists, pressButton } from './runtime/page';
import { pageCall } from './runtime/page-function';
assert.equal(process.env.VIEWER_TEST_PRESERVE, '1');
assert.equal(process.env.VIEWER_TEST_NO_REMOVAL, '1');
const binary = process.env.VIEWER_TEST_BINARY;
assert.ok(binary);

const external = process.env.VIEWER_VIEWING_MANIFEST;
const manifest = external
  ? trialManifest.parse(JSON.parse(await readFile(external, 'utf8')))
  : undefined;
const plan: PreviewTrial[] = manifest?.tasks ?? viewingTasks;
scorePreviews(plan, []);
// its results are in the folder
process.env.VIEWER_TEST_KEEP = '1';
const root = await temporaryRoot('viewer-preview-benchmark-'),
  files = path.join(root, 'Files'),
  profile = path.join(root, 'Profile');
await Promise.all([mkdir(files), mkdir(profile)]);
const hashes: Record<string, string> = Object.create(null);
const samples = manifest ? [] : await localSamples();

async function load(task: PreviewTrial) {
  if (!task.file || !external) return samples.find((s) => s.formats.includes(task.format))?.bytes;
  const handle = await open(
    path.resolve(path.dirname(external), task.file),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 256 * 1024 * 1024) return;
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}
let remaining = 2 * 1024 ** 3;
const fixture = (task: PreviewTrial) =>
  path.join(files, [task.id, task.innerExtension, task.format].filter(Boolean).join('.'));
for (const task of plan) {
  const bytes = await load(task).catch(() => undefined);
  if (bytes === undefined || Buffer.byteLength(bytes) > remaining) continue;
  await writeFile(fixture(task), bytes, { flag: 'wx', mode: 0o600 });
  remaining -= Buffer.byteLength(bytes);
  hashes[task.id] = createHash('sha256').update(bytes).digest('hex');
}
const settings = defaultSettings(files),
  ui = normalizePreferences();
settings.hotkey.enabled = false;
settings.providers = [];
ui.sidebar.inNewPlanes = false;
ui.space.opening = 'dock';
const state: SavedState = {
  version: CURRENT_STATE_VERSION,
  look: 'dark',
  activeWorkspace: 'formats',
  favorites: [],
  recents: [],
  ui,
  workspaces: [
    {
      id: 'formats',
      name: 'Format samples',
      roots: ['folder'],
      activePane: 'folder',
      arrangement: {},
      panes: [
        {
          id: 'folder',
          type: 'folder',
          path: files,
          mode: 'list',
          sort: 'name',
          descending: false,
          showHidden: false,
          history: [files],
          historyIndex: 0,
        },
      ],
    },
  ],
};
await writeFile(path.join(profile, 'config.jsonc'), JSON.stringify({ version: 1, settings, ui }), {
  flag: 'wx',
});
await writeFile(path.join(profile, 'viewer-state-v1.json'), JSON.stringify(state), { flag: 'wx' });

const header = '.plane-controls[data-viewer-plane]:not([data-viewer-plane="folder"])';
function act(header: string, label: string) {
  const plane = document.querySelector(header)?.closest('[data-plurid-plane]');
  const button = Array.from(plane?.querySelectorAll<HTMLButtonElement>('button') ?? []).find(
    (b) =>
      !b.disabled &&
      (b.getAttribute('aria-label') === label ||
        b.textContent?.trim() === label ||
        (b.matches('.archive-row') && b.title === label)),
  );
  if (!button) return false;
  button.click();
  return true;
}

function read(header: string, check: Check) {
  const plane = document.querySelector(header)?.closest('[data-plurid-plane]');
  const el = plane?.querySelector<HTMLElement>(check.selector);
  if (!el || !el.getClientRects().length) return { rendered: false, verified: false };
  let verified = check.text?.every((t) => el.innerText.includes(t)) ?? true;
  if (check.pixels === 'model') {
    const stage = plane?.querySelector('.model-stage');
    const canvas = stage?.querySelector('canvas');
    const bounds = canvas?.getBoundingClientRect();
    if (
      !canvas ||
      !bounds ||
      bounds.width < 128 ||
      bounds.height < 128 ||
      !plane?.querySelector('.model-dimensions')?.textContent
    )
      return { rendered: false, verified: false };
    // Read the composited frame. The GPU can discard its own drawing buffer after presentation.
    const clip = {
      x: Math.ceil(bounds.x + bounds.width * 0.1),
      y: Math.ceil(bounds.y + bounds.height * 0.1),
      width: Math.floor(bounds.width * 0.8),
      height: Math.floor(bounds.height * 0.6),
      scale: 1,
    };
    return { rendered: true, verified, clip };
  }
  if (check.pixels === 'image') {
    verified &&=
      el instanceof HTMLImageElement &&
      el.complete &&
      el.naturalWidth > 0 &&
      (!check.width || el.naturalWidth === check.width) &&
      (!check.height || el.naturalHeight === check.height);
    if (verified && check.sample && el instanceof HTMLImageElement) {
      const [x, y, ...wanted] = check.sample;
      const copy = document.createElement('canvas');
      copy.width = copy.height = 1;
      const context = copy.getContext('2d');
      if (!context) return { rendered: true, verified: false };
      context.drawImage(el, x, y, 1, 1, 0, 0, 1, 1);
      const pixel = context.getImageData(0, 0, 1, 1).data;
      verified = wanted.every((v, i) => Math.abs(v - pixel[i]!) <= 2);
    }
  }
  if (check.pixels === 'plot') {
    const plot = el.querySelector('svg[aria-label="Data series"]');
    const line = plot?.querySelector('path');
    if (!(plot instanceof SVGSVGElement) || !line?.getClientRects().length)
      return { rendered: false, verified: false };
    const points = line.getAttribute('d')?.match(/[ML]/gu)?.length ?? 0;
    verified &&=
      points > 1 &&
      line.getTotalLength() > 0 &&
      (!check.width || (plot.viewBox.baseVal.width === check.width && points === check.width));
  }
  if (check.pixels === 'page' || check.pixels === 'array') {
    const canvas = el.querySelector('canvas'),
      ctx = canvas?.getContext('2d');
    const minimum = check.pixels === 'page' ? 64 : 1;
    if (!canvas || !ctx || canvas.width < minimum || canvas.height < minimum)
      return { rendered: false, verified: false };
    const copy = document.createElement('canvas');
    copy.width = 128;
    copy.height = 128;
    const sample = copy.getContext('2d')!;
    sample.drawImage(canvas, 0, 0, 128, 128);
    const bytes = sample.getImageData(0, 0, 128, 128).data;
    let changed = 0;
    for (let i = 4; i < bytes.length; i += 4)
      if (Math.abs(bytes[i]! - bytes[0]!) > 10 && bytes[i + 3]! > 0) changed++;
    verified &&= changed > 5;
  }
  if (check.pixels === 'video' || check.pixels === 'audio') {
    if (
      !(el instanceof HTMLMediaElement) ||
      !Number.isFinite(el.duration) ||
      el.duration <= 0 ||
      el.readyState < 2
    )
      return { rendered: false, verified: false };
    el.pause();
    el.muted = true;
    const target = el.duration * 0.65;
    if (!el.dataset.trialSeek) {
      el.dataset.trialSeek = 'true';
      el.currentTime = target;
      return { rendered: true, verified: false };
    }
    verified &&= !el.seeking && Math.abs(el.currentTime - target) < Math.min(0.1, el.duration / 5);
    if (check.pixels === 'video')
      verified &&=
        el instanceof HTMLVideoElement &&
        el.videoWidth > 0 &&
        el.videoHeight > 0 &&
        (!check.width || el.videoWidth === check.width) &&
        (!check.height || el.videoHeight === check.height);
  }
  return { rendered: true, verified };
}

const observations: ViewingResult[] = [];
const app = await ownedApp(binary, profile, { label: 'preview-benchmark' });
let connection: Awaited<ReturnType<typeof app.connect>> | undefined;
try {
  connection = await app.connect();
  const { evaluate, command } = connection;
  const checkFrame = async (check: Check) => {
    const status = await evaluate(pageCall(read, header, check));
    if (!status.verified || !status.clip) return status;
    const frame = await command<{ data: string }>('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
    });
    const { pixels, width, height } = decodePNG(Buffer.from(frame.data, 'base64'));
    const clip = status.clip;
    if (clip.x < 0 || clip.y < 0 || clip.x + clip.width > width || clip.y + clip.height > height)
      return { rendered: false, verified: false };
    const origin = (clip.y * width + clip.x) * 4;
    let different = 0;
    for (let y = clip.y; y < clip.y + clip.height; y++) {
      for (let x = clip.x; x < clip.x + clip.width; x++) {
        const i = (y * width + x) * 4;
        if (
          Math.abs(pixels[i]! - pixels[origin]!) +
            Math.abs(pixels[i + 1]! - pixels[origin + 1]!) +
            Math.abs(pixels[i + 2]! - pixels[origin + 2]!) >
          30
        )
          different++;
      }
    }
    return { rendered: true, verified: different >= 128 };
  };
  await command('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 940,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await until(() => evaluate(exists('.folder-explorer .file-scroll')), Boolean, 'Benchmark folder');
  for (const task of plan) {
    if (!hashes[task.id]) continue;
    for (let attempt = 1; attempt <= task.repetitions; attempt++) {
      let rendered = false,
        verified = false;
      const started = Date.now();
      let step = 'open';
      const wait = () => Math.max(500, task.maxMs + started - Date.now());
      try {
        assert.ok(await evaluate(selectRow(fixture(task))));
        for (const type of ['keyDown', 'keyUp'])
          await command('Input.dispatchKeyEvent', {
            type,
            key: ' ',
            code: 'Space',
            windowsVirtualKeyCode: 32,
          });
        await until(
          () => evaluate(buttonState('Open Linked Plane', '.quick-preview-dialog')),
          (s) => s === 'enabled',
          step,
          wait(),
        );
        await evaluate(pressButton('Open Linked Plane', '.quick-preview-dialog'));
        await until(() => evaluate(exists(header)), Boolean, step, wait());
        if (attempt > 1 && task.restored) {
          const last = task.checks.at(-1)!;
          step = 'Restored ' + last.selector;
          await until(
            () => evaluate(pageCall(read, header, last)),
            (value) => {
              rendered = value.rendered;
              return value.verified;
            },
            step,
            wait(),
          );
          await until(
            () => evaluate(pageCall(act, header, task.restored!)),
            Boolean,
            'Return to start',
            wait(),
          );
        }
        for (const check of task.checks) {
          if (check.button) {
            step = check.button;
            await until(
              () => evaluate(pageCall(act, header, check.button!)),
              Boolean,
              step,
              wait(),
            );
          }
          step = check.selector;
          await until(
            () => checkFrame(check),
            (value) => {
              rendered = value.rendered;
              return value.verified;
            },
            step,
            wait(),
          );
        }
        verified = true;
      } catch {
        console.warn('Failed check', task.id, step);
      } finally {
        const trial = { id: task.id, attempt, elapsedMs: Date.now() - started, rendered, verified };
        observations.push(trial);
        console.log(verified ? 'Read' : 'Failed', task.id, attempt, trial.elapsedMs + ' ms');
        if (await evaluate(exists(header))) {
          await evaluate(click(header + ' [aria-label="Close plane"]'));
          await until(
            () => evaluate(exists(header)),
            (v) => !v,
            'Plane closes',
          );
        } else if (await evaluate(exists('.quick-preview-dialog'))) {
          for (const type of ['keyDown', 'keyUp'])
            await command('Input.dispatchKeyEvent', {
              type,
              key: 'Escape',
              code: 'Escape',
              windowsVirtualKeyCode: 27,
            });
        }
      }
    }
  }
} finally {
  await app.close(connection);
  const result = {
    source: manifest?.source ?? 'Generated regression samples',
    weights: manifest?.weights ?? 'Test priorities only',
    hashes,
    plan: plan.map(({ id, audience, format, weight, maxMs, repetitions }) => ({
      id,
      audience,
      format,
      weight,
      maxMs,
      repetitions,
    })),
    ...scorePreviews(plan, observations),
  };
  await writeFile(path.join(root, 'result.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
  console.table(result.groups);
  console.log('Retained preview trials', root);
  if (result.tasks.some((t) => t.verdict !== 'pass')) process.exitCode = 1;
}

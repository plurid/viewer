/** What a scenario drives: the workspace window, Settings, the fixture and the running app. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, readlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { SavedState } from '@/domain/contracts';
import { animationFrames, exists } from '@tests/native/runtime/page';
import { PageConnection } from '@tests/native/runtime/page-connection';
import { pageCall } from '@tests/native/runtime/page-function';
import { smokeControls } from './controls';
import { findEngine, inspectedPlaneCount, planeIDs, type SmokeWindow } from './engine';
import type { SmokeLaunch } from './launch';
import { activateApp, assertInBackground, debugTargets, untilWhileRunning } from './native-app';
import { bodyText } from './page-functions';
import { settingsWindow } from './settings-window';

export type Smoke = Awaited<ReturnType<typeof openSmoke>>;

/** A new document replaced the one `reloadPage` marked, and it shows planes. */
function reloaded() {
  return (
    !(window as unknown as SmokeWindow).__qaReloadPending &&
    document.readyState === 'complete' &&
    !!document.querySelector('[data-plurid-plane]')
  );
}

/** Every file, folder and link under `folder`, each file with its hash. */
async function folderInventory(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const lines = await Promise.all(
    entries.map(async (entry) => {
      const file = path.join(entry.parentPath, entry.name);
      const relative = path.relative(folder, file);
      if (entry.isDirectory()) return `${relative}/`;
      if (entry.isSymbolicLink()) return `${relative} -> ${await readlink(file)}`;
      const hash = createHash('sha256')
        .update(await readFile(file))
        .digest('hex');
      return `${relative}: ${hash}`;
    }),
  );
  return lines.sort();
}

/** Connects to the launched app's workspace window. */
export async function openSmoke(launch: SmokeLaunch) {
  const { app, fixture, options, stateFile, screenshots } = launch;
  const { foreground } = options;
  const until = untilWhileRunning(app);
  const targets = await until(
    () => debugTargets(app),
    (targets) => targets.some((target) => target.type === 'page'),
    'packaged application startup',
  );
  const page = await PageConnection.open(
    targets.find((target) => target.type === 'page')!.webSocketDebuggerUrl,
    { window: 'Viewer', userGesture: true },
  );
  const command: PageConnection['command'] = (method, params) => page.command(method, params);
  const evaluate: PageConnection['evaluate'] = (expression) => page.evaluate(expression);
  const settings = settingsWindow(app, { evaluate, until });
  const { settingsShown, settingsCommand, settingsEvaluate } = settings;

  async function activateTestWindow(): Promise<void> {
    if (!foreground) return;
    await command('Page.bringToFront');
    await until(
      () => activateApp(app),
      Boolean,
      'native test window registration and activation',
      5000,
    );
  }

  async function verifyBackgroundApp(): Promise<void> {
    if (!foreground && process.platform === 'darwin') await assertInBackground(app, until);
  }

  const controls = smokeControls({
    command,
    evaluate,
    until,
    settings,
    settingsClosed: async () => {
      await activateTestWindow();
      await verifyBackgroundApp();
    },
  });

  async function reloadPage(): Promise<void> {
    await evaluate(
      pageCall(() => {
        (window as unknown as SmokeWindow).__qaReloadPending = true;
      }),
    );
    await command('Page.reload');
    await until(() => evaluate(pageCall(reloaded)), Boolean, 'new document after reload');
    await activateTestWindow();
  }

  /** Reads the public application ref from React's test-only fiber; never exposed in production. */
  async function captureEngine(): Promise<void> {
    assert.equal(await evaluate(pageCall(findEngine)), true);
  }

  async function restoredEngine(count: number): Promise<void> {
    await until(() => evaluate(exists('[data-viewer-plane]')), Boolean, 'restored plane controls');
    await captureEngine();
    await until(
      () => evaluate(pageCall(inspectedPlaneCount)),
      (value) => value === count,
      'restored engine topology, including culled planes',
    );
  }

  /** The visible text of Settings while it is shown, else of the workspace. */
  const text = () =>
    settingsShown() ? settingsEvaluate(pageCall(bodyText)) : evaluate(pageCall(bodyText));

  /** Keeps a picture of the shown window with the run's evidence; answers its hash. */
  async function snapshot(name: string): Promise<string> {
    await evaluate(animationFrames(2));
    const capture = settingsShown() ? settingsCommand : command;
    const { data } = await capture<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    const picture = Buffer.from(data, 'base64');
    await writeFile(path.join(screenshots, name), picture);
    return createHash('sha256').update(picture).digest('hex');
  }

  /** What the app last wrote of its workspaces. */
  const savedState = async () => JSON.parse(await readFile(stateFile, 'utf8')) as SavedState;

  return {
    ...settings,
    ...controls,
    ...options,
    app,
    fixture,
    profile: launch.profile,
    stateFile,
    screenshots,
    exceptions: page.exceptions,
    rendererLog: page.log,
    command,
    evaluate,
    until,
    text,
    snapshot,
    activateTestWindow,
    verifyBackgroundApp,
    reloadPage,
    captureEngine,
    restoredEngine,
    savedState,
    enginePlaneIDs: () => evaluate(pageCall(planeIDs)),
    inventory: () => folderInventory(fixture.files),
    connected: () => page.isOpen,
    disconnect: () => {
      settings.disconnectSettings();
      page.close();
    },
  };
}

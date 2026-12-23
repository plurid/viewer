/** What must hold before any scenario: the packaged page loads its planes, isolated and indexed. */
import assert from 'node:assert/strict';
import { exists } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { reactCommitProbe } from '@tests/react-commits';
import { epubCount, indexStatus } from './page-functions';
import type { Smoke } from './session';

/** Loads the workspace again with the probes in place and waits until its planes rest. */
export async function prepareWorkspace(smoke: Smoke): Promise<void> {
  const { foreground, command, evaluate, until, text, reloadPage, settleCamera } = smoke;
  await command('Runtime.enable');
  await command('Page.enable');
  await until(
    () => evaluate(pageCall(() => document.readyState)),
    (state) => state === 'complete',
    'initial document before diagnostic reload',
  );
  await until(
    () => evaluate(exists('.folder-explorer')),
    Boolean,
    'initial renderer before diagnostic reload',
  );
  // Count production React commits only in this disposable diagnostic renderer.
  await command('Page.addScriptToEvaluateOnNewDocument', { source: reactCommitProbe });
  await reloadPage();
  // The user's other windows can legitimately take native focus during this
  // isolated run. Keep browser focus deterministic without activating their app.
  await command('Emulation.setFocusEmulationEnabled', { enabled: true });
  await smoke.activateTestWindow();
  if (foreground)
    await until(
      () => evaluate(pageCall(() => document.visibilityState)),
      (value) => value === 'visible',
      'visible native window',
    );
  await smoke.verifyBackgroundApp();
  console.log(
    foreground
      ? 'Native QA: foreground profiling.'
      : 'Native QA: hidden background windows; native focus unchanged.',
  );
  await until(text, (value) => value.includes('Reference files.zip'), 'initial fixture folder');
  await settleCamera();
}

/** The utility index holds the fixture, and a query finds its one book. */
export async function verifyIndexedFixture(smoke: Smoke): Promise<void> {
  const { fixture, evaluate, until } = smoke;
  await until(
    () => evaluate(pageCall(indexStatus)),
    (status) => !status.running && status.count > 10,
    'packaged SQLite utility index',
  );
  assert.equal(await evaluate(pageCall(epubCount, fixture.files)), 1);
}

/** The page has only the bridge, and the index is ready; answers the files as they are now. */
export async function verifyStartup(smoke: Smoke): Promise<string[]> {
  const { evaluate, snapshot, inventory, captureEngine } = smoke;
  assert.equal(await evaluate(pageCall(() => location.protocol)), 'viewer-app:');
  assert.deepEqual(
    await evaluate(
      pageCall(() => ({
        require: typeof (window as unknown as { require?: unknown }).require,
        process: typeof (window as unknown as { process?: unknown }).process,
        bridge: typeof window.viewer,
      })),
    ),
    { require: 'undefined', process: 'undefined', bridge: 'object' },
  );
  await snapshot('desktop-native-initial.png');
  const untouched = await inventory();
  await verifyIndexedFixture(smoke);
  await captureEngine();
  return untouched;
}

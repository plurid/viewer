/** The app while its own file-services worker is stopped: sizes finish, and Quit quits. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { requiredText } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { fileServicesWorker } from '@tests/native/smoke/native-app';
import { fileSelector, openSettings } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

/** Runs `step` while this instance's own worker is stopped, and always lets the worker go on. */
async function whileWorkerStalls(smoke: Smoke, step: () => Promise<void>): Promise<void> {
  const worker = await fileServicesWorker(smoke.app);
  assert.ok(worker, 'The owned file-services worker must be running');
  process.kill(worker, 'SIGSTOP');
  try {
    await step();
  } finally {
    try {
      process.kill(worker, 'SIGCONT');
    } catch (error) {
      // the app may have quit, and its worker with it
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  }
}

export async function verifyIndependentSizeCalculation(smoke: Smoke): Promise<void> {
  const { fixture, command, evaluate, until, click, key, contextMenu, snapshot } = smoke;
  const models = fileSelector(path.join(fixture.files, 'Models'));
  await whileWorkerStalls(smoke, async () => {
    await click(models);
    await contextMenu(models);
    await command('Input.insertText', { text: 'cs' });
    await key('Enter', 'Enter');
    await until(
      () => evaluate(requiredText('.selection-size')),
      (label) => /KB|MB|GB/.test(label),
      'Calculate Size completes while the index worker is stalled',
      8000,
    );
    await snapshot('desktop-native-independent-folder-size.png');
  });
}

/** A slow filesystem or extraction must not leave an interactive window without its IPC bridge. */
export async function verifyShutdown(smoke: Smoke): Promise<void> {
  const { app, command, evaluate, until, exceptions } = smoke;
  await evaluate(pageCall(openSettings));
  await smoke.openSettingsProbe();
  smoke.leaveSettings();
  await whileWorkerStalls(smoke, async () => {
    void command('Browser.close').catch(() => undefined);
    await delay(500);
    if (app.child.exitCode === null && smoke.connected()) {
      const reply = await evaluate(
        pageCall(() =>
          window.viewer.jobs().then(
            () => 'available',
            (error: Error) => error.message,
          ),
        ),
      ).catch(() => 'Window closed');
      assert.ok(!reply.includes('No handler registered'), reply);
    }
    await until(
      async () => app.child.exitCode,
      (code) => code === 0,
      'quit with an unresponsive file-services worker',
      8000,
    );
  });
  assert.deepEqual(exceptions, []);
  console.log('Shutdown: the owned stalled worker cannot strand a window without its IPC bridge.');
}

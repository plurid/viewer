/** Workspaces: made, deleted, recovered, switched, and restored after a native quit. */
import assert from 'node:assert/strict';
import { countOf, exists, textOf } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { activeLabel, pageLook, viewerJobs } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

export async function verifyWorkspaceDeletion(smoke: Smoke): Promise<void> {
  const {
    fixture,
    command,
    evaluate,
    until,
    text,
    click,
    key,
    paletteCommand,
    snapshot,
    savedState,
    inventory,
  } = smoke;
  // Verify real workspace switching without sharing an engine adapter.
  await paletteCommand('New Workspace');
  await command('Input.insertText', { text: 'Second workspace' });
  await click('dialog .primary');
  await until(
    () =>
      evaluate(
        pageCall(
          () =>
            !document.querySelector('.name-dialog[open]') &&
            document.querySelector('.workspace-switcher')?.textContent?.trim() ===
              'Second workspace' &&
            document.querySelectorAll('[data-viewer-plane]').length === 1,
        ),
      ),
    Boolean,
    'new workspace',
  );
  const filesBeforeDelete = await inventory();
  const jobsBeforeDelete = await evaluate(pageCall(viewerJobs));
  await paletteCommand('Delete Workspace');
  await until(
    text,
    (value) => value.includes('Second workspace') && value.includes('1 open plane'),
    'workspace deletion confirmation',
  );
  await snapshot('workspace-delete-native.png');
  await click('dialog [aria-label="Close"]');
  await paletteCommand('Delete Workspace');
  await click('dialog .danger');
  await until(
    () => evaluate(exists('dialog[open]')),
    (open) => !open,
    'workspace dialog closed',
  );
  await until(
    () => evaluate(textOf('.workspace-switcher')),
    (value) => value.trim() === fixture.state.workspaces[0].name,
    'layout-only deletion switches workspace',
  );
  assert.deepEqual(
    await inventory(),
    filesBeforeDelete,
    'Workspace deletion must preserve every fixture file, folder and symlink',
  );
  assert.deepEqual(
    await evaluate(pageCall(viewerJobs)),
    jobsBeforeDelete,
    'Workspace deletion must preserve file jobs',
  );
  await paletteCommand('Undo Workspace Deletion');
  await until(
    () => evaluate(textOf('.workspace-switcher')),
    (value) => value.trim() === 'Second workspace',
    'workspace recovery',
  );
  assert.deepEqual(await inventory(), filesBeforeDelete, 'Recovery must preserve fixture contents');
  // A recent folder shares the workspace name. Search workspaces to choose the layout explicitly.
  await paletteCommand('Change Workspace');
  await until(
    () => evaluate(pageCall(activeLabel)),
    (value) => value === 'Search workspaces',
    'workspace picker after recovery',
  );
  await command('Input.insertText', { text: fixture.state.workspaces[0].name });
  await until(
    () => evaluate(textOf('.command-result[aria-selected=true]')),
    (value) => value.includes(fixture.state.workspaces[0].name),
    'original workspace in the picker',
  );
  await key('Enter', 'Enter');
  await until(
    () => evaluate(countOf('[data-viewer-plane]')),
    (count) => count === 2,
    'switched workspace restored',
  );
  await until(
    savedState,
    (state) => state.activeWorkspace === fixture.state.activeWorkspace,
    'workspace switch persisted',
  );
}

export async function verifyReloadAndQuit(smoke: Smoke): Promise<void> {
  const {
    app,
    exceptions,
    command,
    evaluate,
    until,
    appearance,
    reloadPage,
    savedState,
    verifyBackgroundApp,
  } = smoke;
  await reloadPage();
  await until(
    () => evaluate(countOf('[data-plurid-plane]')),
    (count) => count === 2,
    'restored planes after reload',
  );
  const state = await savedState();
  assert.equal(state.workspaces[0].panes.length, 2);
  assert.ok(
    Object.keys(state.workspaces[0].arrangement).length > 0,
    'Engine arrangement must be persisted',
  );
  assert.deepEqual(exceptions, []);
  // A native application quit exercises the renderer/main flush handshake, even
  // when the 400ms persistence debounce has not fired.
  await appearance('light');
  assert.equal(await evaluate(pageCall(pageLook)), 'light');
  await verifyBackgroundApp();
  // Electron's renderer window.close() bypasses BrowserWindow's native close
  // event. Browser.close drives app.quit(), including before-quit and close.
  void command('Browser.close').catch(() => undefined);
  await until(savedState, (state) => state.look === 'light', 'flush on native window close');
  await until(
    async () => app.child.exitCode,
    (code) => code === 0,
    'native application quit',
  );
}

/** The Store build's thread-backed file services, and folders whose permission is taken away. */
import assert from 'node:assert/strict';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { exists, textOf } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { fileServicesWorker } from '@tests/native/smoke/native-app';
import { fileSelector, openSettings } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';
import { trashTemporary } from '@tools/temporary';
import { verifyServiceWorkflows } from './services';

const readResource = (id: string) => window.viewer.read(id);

const revokeAccess = (folder: string) => window.viewer.fileAccessRevoke(folder);

const previewShowsNotes = () =>
  document.querySelector('.quick-preview')?.textContent.includes('A wider view');

/** The error code a document read reports for an unreadable file. */
async function documentFailure(file: string) {
  const resource = await window.viewer.resource(file);
  try {
    return await window.viewer.document(resource.id).then(
      () => ({ code: 'UNEXPECTED_SUCCESS' }),
      (error: { code: string; message: string }) => ({
        code: error.code,
        message: error.message,
      }),
    );
  } finally {
    await window.viewer.release(resource.id);
  }
}

async function verifyIndependentPreviewRevocation(smoke: Smoke): Promise<void> {
  const {
    fixture,
    evaluate,
    until,
    click,
    paletteCommand,
    preview,
    closePreview,
    snapshot,
    settingsEvaluate,
    openSettingsProbe,
    settingsShown,
  } = smoke;

  const documents = path.join(fixture.files, 'Documents');
  const images = path.join(fixture.files, 'Images');
  const file = path.join(documents, 'Project notes.md');
  const resource = await evaluate(pageCall((file: string) => window.viewer.resource(file), file));
  const original = await evaluate(pageCall(readResource, resource.id));
  await click(fileSelector(documents), 2);
  await preview(file, 'A wider view');
  await evaluate(pageCall(openSettings));
  await openSettingsProbe();
  try {
    await settingsEvaluate(pageCall(revokeAccess, images));
    assert.deepEqual(
      await evaluate(pageCall(readResource, resource.id)),
      original,
      'Revoking Images must preserve an existing Documents resource',
    );
    assert.ok(await evaluate(pageCall(previewShowsNotes)));
    // Ordinary-runtime permission denial is sufficient to detect stale decoded
    // UI bytes. Genuine PowerBox authorization is a separate signed scenario.
    await chmod(documents, 0o000);
    assert.ok(await evaluate(pageCall(previewShowsNotes)));
    await settingsEvaluate(pageCall(revokeAccess, documents));
    await until(
      () => evaluate(textOf('.quick-preview')),
      (value) => value.includes('Can’t show this file') && !value.includes('A wider view'),
      'revoked preview disposes its decoded text and shows the access error',
    );
    await click('dialog [aria-label="Close"]');
    await snapshot('desktop-native-preview-access-revoked.png');
  } finally {
    await chmod(documents, 0o700);
    if (settingsShown()) await click('dialog [aria-label="Close"]');
    await evaluate(pageCall((id: string) => window.viewer.release(id), resource.id));
    await closePreview();
    await paletteCommand('Parent Folder');
  }
  console.log(
    'Preview permissions: unrelated resources/decoded UI remain usable; revoked text is disposed through the real Settings API.',
  );
}

export async function verifyStoreFileServices(smoke: Smoke): Promise<void> {
  const {
    app,
    fixture,
    exceptions,
    evaluate,
    until,
    text,
    click,
    paletteCommand,
    snapshot,
    verifyBackgroundApp,
  } = smoke;

  await verifyIndependentPreviewRevocation(smoke);
  const task = await evaluate(
    pageCall(
      (folder: string) => window.viewer.folderSizeStart([folder]),
      path.join(fixture.files, 'Models'),
    ),
  );
  const measured = await until(
    () => evaluate(pageCall((id: string) => window.viewer.folderSizeGet(id), task.id)),
    (value) => value.status === 'completed',
    'thread-backed recursive size calculation',
  );
  assert.ok(measured.bytes > 0);
  const deniedPDF = path.join(fixture.root, 'Denied reader.pdf');
  await writeFile(
    deniedPDF,
    await readFile(path.join(fixture.files, 'Documents', 'Project brief.pdf')),
  );
  try {
    await chmod(deniedPDF, 0o000);
    const failure = await evaluate(pageCall(documentFailure, deniedPDF));
    assert.ok(
      ['EACCES', 'EPERM'].includes(failure.code),
      'Reader permissions survive the worker and IPC boundaries: ' + JSON.stringify(failure),
    );
  } finally {
    await chmod(deniedPDF, 0o600);
  }
  await verifyServiceWorkflows(smoke);
  assert.equal(
    await fileServicesWorker(app),
    undefined,
    'Store file services use main-process threads, not a separate Node utility process',
  );
  const restricted = path.join(fixture.files, 'Access required');
  await mkdir(restricted);
  try {
    await chmod(restricted, 0o000);
    await until(
      () => evaluate(exists(fileSelector(restricted))),
      Boolean,
      'new permission fixture appears in the watched folder',
    );
    await click(fileSelector(restricted), 2);
    await until(
      () =>
        evaluate(
          pageCall(() =>
            // the unreadable folder's empty state holds the access button
            [...document.querySelectorAll('.empty-state button')].some((button) =>
              /allow folder access/i.test(button.textContent),
            ),
          ),
        ),
      Boolean,
      'actionable native folder access control',
    );
    assert.ok((await text()).includes('Viewer needs your permission to open this folder.'));
    assert.ok(!(await text()).includes('This folder is empty'));
    await snapshot('desktop-native-folder-access.png');
    await chmod(restricted, 0o700);
    await evaluate(pageCall(() => window.dispatchEvent(new Event('viewer:refresh'))));
    await until(
      text,
      (value) => !value.includes('Viewer needs your permission to open this folder.'),
      'granted folder reloads',
    );
    await delay(500);
    const recovered = path.join(restricted, 'Recovered.txt');
    await writeFile(recovered, 'Generated watcher recovery fixture.');
    await until(
      () => evaluate(exists(fileSelector(recovered))),
      Boolean,
      'watch resumes after folder permission recovery',
    );
    await snapshot('desktop-native-folder-access-recovered.png');
  } finally {
    await chmod(restricted, 0o700);
    await paletteCommand('Parent Folder');
    await trashTemporary(restricted);
  }
  await verifyBackgroundApp();
  assert.deepEqual(exceptions, []);
  console.log(
    'Store reader strategy verified on the ordinary runtime: real thread-backed SQLite/indexing, recursive sizes, PDF/EPUB extraction, OCR over stdin, reviewed actions/Undo, and permission-error UI. Apple security-scoped bookmarks still require the signed MAS development runtime.',
  );
}

/** File jobs, conflicts and Undo, and the four folder views. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { OperationJob, RendererOperationRequest } from '@/domain/contracts';
import { countOf, exists, textOf } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import { verifyResourceBoundaries } from '@tests/native/scenarios/resources';
import { fileSelector, viewerJobs } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

const operate = (request: RendererOperationRequest) => window.viewer.operate(request);

const surfaceWidth = () => document.querySelector('.workspace-surface')!.clientWidth;

const collisionAction = (label: string) =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('.collision-actions button'))
    .find((button) => button.textContent === label)!
    .click();

/** Runs a file operation and answers its finished job. */
async function runJob(smoke: Smoke, request: RendererOperationRequest): Promise<OperationJob> {
  const { evaluate, until } = smoke;

  const id = await evaluate(
    pageCall((request: RendererOperationRequest) => window.viewer.operate(request), request),
  );
  return until(
    () => evaluate(pageCall(viewerJobs)),
    (jobs) =>
      jobs.some(
        (job) => job.id === id && ['completed', 'failed', 'cancelled'].includes(job.status),
      ),
    'file operation',
  ).then((jobs) => jobs.find((job) => job.id === id)!);
}

export async function verifyFileJobs(smoke: Smoke): Promise<void> {
  const { fixture, evaluate, until, text, click, paletteCommand, snapshot } = smoke;
  const source = path.join(fixture.files, 'README.md'),
    destination = path.join(fixture.files, 'Transfers');
  assert.equal(
    (await runJob(smoke, { kind: 'copy', sources: [source], destination })).status,
    'completed',
  );
  const workspaceWidth = await evaluate(pageCall(surfaceWidth));
  const collisionID = await evaluate(
    pageCall(operate, { kind: 'copy', sources: [source], destination }),
  );
  await until(
    () => evaluate(pageCall(viewerJobs)),
    (jobs) => jobs.some((job) => job.id === collisionID && job.status === 'collision'),
    'pending collision',
  );
  await until(
    () => evaluate(exists('.operations-button')),
    (value) => value,
    'conditional operations control',
  );
  await until(
    () => evaluate(exists('.operations-panel .collision')),
    Boolean,
    'collision automatically opens File operations',
  );
  await click('.operations-button');
  await until(
    () => evaluate(exists('.operations-panel')),
    (open) => !open,
    'operations control closes the automatic popover',
  );
  await click('.operations-button');
  await until(text, (value) => value.includes('already exists.'), 'collision popover');
  assert.equal(
    await evaluate(pageCall(surfaceWidth)),
    workspaceWidth,
    'Operations must not reduce workspace width',
  );
  await snapshot('operations-native.png');
  await evaluate(pageCall(collisionAction, 'Replace'));
  await until(text, (value) => value.includes('Replace existing item?'), 'protected replacement');
  await click('dialog [aria-label="Close"]');
  await evaluate(pageCall(collisionAction, 'Skip'));
  await until(
    () => evaluate(countOf('.operations-panel .operation-completed')),
    (count) => count >= 2,
    'the manually reopened panel keeps both finished jobs',
  );
  await click('[aria-label="Close operations"]');
  await until(
    () => evaluate(exists('.operations-button, .operations-panel')),
    (value) => !value,
    'operations control removed after completion',
  );
  await paletteCommand('File Operations');
  await until(
    () => evaluate(textOf('.operations-panel .operation-completed .operation-title')),
    (value) => value.includes('Done'),
    'explicit operation history',
  );
  await click('[aria-label="Close operations"]');
  const renamed = await runJob(smoke, {
    kind: 'rename',
    sources: [path.join(destination, 'README.md')],
    name: 'Copied notes.md',
  });
  assert.equal(renamed.undoable, true);
  await evaluate(pageCall((id: string) => window.viewer.undo(id), renamed.id));
  assert.equal(
    await readFile(path.join(destination, 'README.md'), 'utf8'),
    '# Studio\n\nSynthetic files for local Viewer verification.\n',
  );
  await verifyResourceBoundaries(smoke, source);
}

export async function verifyFolderViews(smoke: Smoke): Promise<void> {
  const { fixture, evaluate, until, text, click, paletteCommand, preview, closePreview } = smoke;
  const source = path.join(fixture.files, 'README.md');
  await paletteCommand('Grid View');
  assert.equal(
    await evaluate(pageCall(() => document.querySelectorAll('.file-tile').length > 0)),
    true,
  );
  await paletteCommand('Columns View');
  await click(fileSelector(path.join(fixture.files, 'Documents')));
  await until(text, (value) => value.includes('Project brief.pdf'), 'column child folder');
  await preview(path.join(fixture.files, 'Documents', 'Project notes.md'), 'A wider view');
  await closePreview();
  await paletteCommand('Gallery View');
  await until(
    () => evaluate(exists(fileSelector(path.join(fixture.files, 'Documents', 'Project notes.md')))),
    Boolean,
    'view switch retains the browsed column folder',
  );
  await paletteCommand('Parent Folder');
  await until(
    () => evaluate(exists(fileSelector(source))),
    Boolean,
    'parent folder returns to Studio before gallery inspection',
  );
  // The parent restores its own Columns view. Select a file there before switching its view.
  await until(() => evaluate(exists('.columns-view')), Boolean, 'restored parent column layout');
  await click(fileSelector(source));
  await paletteCommand('Gallery View');
  await until(
    () => evaluate(exists('.gallery-strip ' + fileSelector(source))),
    Boolean,
    'the parent folder in Gallery',
  );
  await click('.gallery-strip ' + fileSelector(source));
  await until(
    () => evaluate(textOf('.gallery-preview')),
    (value) => value.includes('Synthetic files for local Viewer verification.'),
    'gallery preview',
  );
}

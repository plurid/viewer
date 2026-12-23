/** Everyday file work: New Folder, Trash, sizes, columns, docking and Quick Preview sizes. */
import assert from 'node:assert/strict';
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { formatBytes } from '@/domain/files/entries';
import { exists, focus, requiredText } from '@tests/native/runtime/page';
import { pageCall } from '@tests/native/runtime/page-function';
import type { SmokeWindow } from '@tests/native/smoke/engine';
import {
  collectFolderSizes,
  dockFirstPlane,
  dockedPlane,
  folderSizes,
  planeCount,
} from '@tests/native/smoke/engine';
import { fileSelector, viewerJobs } from '@tests/native/smoke/page-functions';
import type { Smoke } from '@tests/native/smoke/session';

const columnPreviewPath = () =>
  document.querySelector<HTMLElement>('.column-preview')?.dataset.previewPath || '';

const columnStripPlace = () => document.querySelector('.columns-view')!.scrollLeft;

/** The Quick Preview image's size beside its stage's. */
function quickPreviewImageFit() {
  const image = document
      .querySelector('.quick-preview-dialog .image-stage img')!
      .getBoundingClientRect(),
    stage = document.querySelector('.quick-preview-dialog .image-stage')!.getBoundingClientRect();
  return {
    imageWidth: image.width,
    imageHeight: image.height,
    stageWidth: stage.width,
    stageHeight: stage.height,
  };
}

function quickPreviewSize() {
  const rect = document.querySelector('.quick-preview-dialog')!.getBoundingClientRect();
  return {
    width: rect.width,
    height: rect.height,
    viewportWidth: innerWidth,
    viewportHeight: innerHeight,
  };
}

function secondPlaneSize() {
  const id = (window as unknown as SmokeWindow).__qaEngine.tree.get()[1].planeID;
  const rect = document
    .querySelector('[data-plurid-plane=' + JSON.stringify(id) + ']')!
    .getBoundingClientRect();
  return {
    width: rect.width,
    height: rect.height,
    viewportWidth: innerWidth,
    viewportHeight: innerHeight,
  };
}

async function verifyNewFolderKeys(smoke: Smoke): Promise<void> {
  const { evaluate, until, key } = smoke;
  await evaluate(focus('.folder-explorer'));
  await key('Shift', 'ShiftLeft', 12);
  await key('Meta', 'MetaLeft', 12);
  assert.equal(
    await evaluate(exists('dialog[open]')),
    false,
    'Command + Shift alone must not create a folder',
  );
  await key('N', 'KeyN', 12);
  await until(
    () =>
      evaluate(
        pageCall(
          () => document.querySelector('dialog[open]')?.getAttribute('aria-label') === 'New Folder',
        ),
      ),
    Boolean,
    'actual New Folder binding',
  );
  await key('Escape', 'Escape');
}

/** Move to Trash asks, or not, as Settings says; a refused or undone move keeps the file. */
async function verifyTrashConfirmation(smoke: Smoke): Promise<void> {
  const { fixture, removalBlocked, evaluate, until, click, key, snapshot, setting, tab } = smoke;
  const note = path.join(fixture.files, 'README.md');
  const content = await readFile(note);
  const trashConfirmation = '.trash-confirmation[open]';
  const trashJobs = () => evaluate(pageCall(viewerJobs));
  const trashNote = async (confirm: boolean) => {
    const prior = new Set((await trashJobs()).map((job) => job.id));
    await click(fileSelector(note));
    await key('Backspace', 'Backspace', 4);
    if (confirm) {
      await until(() => evaluate(exists(trashConfirmation)), Boolean, 'Trash confirmation');
      assert.deepEqual(
        await evaluate(
          pageCall(() =>
            Array.from(document.querySelectorAll('.trash-confirmation footer button'), (button) =>
              button.getAttribute('aria-keyshortcuts'),
            ),
          ),
        ),
        ['Escape', 'Enter'],
      );
      assert.equal(await evaluate(exists('.trash-confirmation kbd')), false, 'No keycaps shown');
      assert.equal(
        await evaluate(pageCall(() => document.activeElement?.textContent)),
        'Move to Trash',
      );
      await snapshot('desktop-native-trash-keyboard.png');
      await key('Enter', 'Enter');
    } else assert.equal(await evaluate(exists(trashConfirmation)), false);
    const job = await until(
      trashJobs,
      (jobs) =>
        jobs.some(
          (job) =>
            !prior.has(job.id) &&
            job.kind === 'trash' &&
            ['completed', 'failed'].includes(job.status),
        ),
      'native Trash result',
    ).then((jobs) => jobs.find((job) => !prior.has(job.id) && job.kind === 'trash')!);
    if (removalBlocked) {
      assert.equal(job.status, 'failed');
      assert.match(job.errors[0]?.message ?? '', /^Automated native tests cannot move /);
      assert.ok((await readFile(note)).equals(content), 'A refused Trash move keeps the file');
      return;
    }
    assert.equal(job.status, 'completed', JSON.stringify(job.errors));
    await assert.rejects(lstat(note), { code: 'ENOENT' });
    await evaluate(pageCall((id: string) => window.viewer.undo(id), job.id));
    await until(
      async () => {
        try {
          return (await readFile(note)).equals(content);
        } catch {
          return false;
        }
      },
      Boolean,
      'Trash Undo contents',
    );
    await until(() => evaluate(exists(fileSelector(note))), Boolean, 'restored file row');
  };
  await click(fileSelector(note));
  await key('Backspace', 'Backspace', 4);
  await until(() => evaluate(exists(trashConfirmation)), Boolean, 'cancelable Trash dialog');
  await key('Escape', 'Escape');
  assert.ok((await readFile(note)).equals(content), 'Escape preserves the file');
  await trashNote(true);
  await tab('Browsing');
  await setting('Confirm before moving to Trash');
  await click('dialog [aria-label="Close"]');
  await trashNote(false);
  await tab('Browsing');
  await setting('Confirm before moving to Trash');
  await click('dialog [aria-label="Close"]');
}

async function verifySelectedSizes(smoke: Smoke): Promise<void> {
  const { fixture, evaluate, until, click, paletteCommand, snapshot } = smoke;
  const note = path.join(fixture.files, 'README.md');
  const models = path.join(fixture.files, 'Models');
  await click(fileSelector(models));
  await evaluate(pageCall(collectFolderSizes));
  await paletteCommand('Calculate Size');
  const measured = await until(
    () => evaluate(pageCall(folderSizes)),
    (tasks) => tasks.some((task) => task.status === 'completed'),
    'folder size',
  ).then((tasks) => tasks.find((task) => task.status === 'completed')!);
  await until(
    () =>
      evaluate(
        pageCall(
          (row: string) =>
            document.querySelector(row)?.querySelector('[data-column="size"]')?.textContent || '',
          fileSelector(models),
        ),
      ),
    (value) => value === formatBytes(measured.bytes),
    'folder size in Size column',
  );
  await click(fileSelector(note), 1, 4);
  const noteEntry = await evaluate(pageCall((file: string) => window.viewer.stat(file), note));
  await until(
    () => evaluate(requiredText('.folder-status .selection-size')),
    (value) => value === formatBytes(measured.bytes + noteEntry.size),
    'mixed-selection measured total',
  );
  await snapshot('desktop-native-measured-selection.png');
  await evaluate(pageCall(() => (window as unknown as SmokeWindow).__qaSizeOff()));
}

async function verifyColumnPreviews(smoke: Smoke): Promise<void> {
  const { fixture, evaluate, until, click, paletteCommand, snapshot } = smoke;
  const models = path.join(fixture.files, 'Models');
  const note = path.join(fixture.files, 'README.md');
  await paletteCommand('Columns View');
  await click(fileSelector(note));
  await until(
    () => evaluate(pageCall(columnPreviewPath)),
    (value) => value === note,
    'root-column inline preview',
  );
  await until(
    () =>
      evaluate(
        pageCall(
          () =>
            document.querySelector<HTMLElement>('.column-preview .preview-host')?.dataset
              .previewModule || '',
        ),
      ),
    (value) => value === 'text',
    'inline Markdown renderer',
  );
  await snapshot('desktop-native-column-preview.png');
  await click(fileSelector(models));
  assert.equal(
    await evaluate(exists('.column-preview')),
    false,
    'Selecting a folder removes the old preview',
  );
  const children = await evaluate(pageCall((folder: string) => window.viewer.list(folder), models));
  const child = children.entries.find((file) => !file.directory && file.path.endsWith('.obj'))!;
  await until(() => evaluate(exists(fileSelector(child.path))), Boolean, 'child column');
  const place = await evaluate(pageCall(columnStripPlace));
  await click(fileSelector(child.path));
  await until(
    () => evaluate(pageCall(columnPreviewPath)),
    (value) => value === child.path,
    'nested-column inline preview',
  );
  assert.equal(
    await evaluate(pageCall(columnStripPlace)),
    place,
    'A preview that opens leaves the strip where it was, so a second click finds the same row',
  );
  await until(() => evaluate(exists('.column-preview canvas')), Boolean, 'nested 3D model preview');
  await snapshot('desktop-native-column-model.png');
}

async function verifySidebarKeepsDocking(smoke: Smoke): Promise<void> {
  const { fixture, evaluate, until, click, key, settleCamera } = smoke;
  const note = path.join(fixture.files, 'README.md');
  await evaluate(pageCall(dockFirstPlane));
  await settleCamera();
  const docked = await evaluate(pageCall(dockedPlane));
  await click(
    `.location-sidebar [data-location-path=${JSON.stringify(path.join(fixture.files, 'Documents'))}]`,
  );
  await until(
    () =>
      evaluate(
        pageCall(
          () => document.querySelector('.folder-explorer')?.getAttribute('aria-label') || '',
        ),
      ),
    (value) => value === 'Folder ' + path.join(fixture.files, 'Documents'),
    'sidebar folder navigation',
  );
  await settleCamera();
  assert.equal(
    await evaluate(pageCall(dockedPlane)),
    docked,
    'Sidebar navigation must retain docking',
  );
  await key('ArrowUp', 'ArrowUp', 4);
  await until(() => evaluate(exists(fileSelector(note))), Boolean, 'return to fixture parent');
  await settleCamera();
  assert.equal(await evaluate(pageCall(dockedPlane)), docked);
}

async function verifyLargeDisplay(smoke: Smoke): Promise<void> {
  const {
    fixture,
    evaluate,
    until,
    click,
    key,
    paletteCommand,
    settleCamera,
    resizeWindow,
    snapshot,
  } = smoke;
  const note = path.join(fixture.files, 'README.md');
  await resizeWindow(2560, 1440);
  await settleCamera();
  const wideImage = path.join(fixture.files, 'Images', 'Wide.png');
  await click(fileSelector(path.join(fixture.files, 'Images')));
  await until(
    () => evaluate(exists(fileSelector(wideImage))),
    Boolean,
    'generated large image column',
  );
  await click(fileSelector(wideImage));
  await key(' ', 'Space');
  await until(
    () =>
      evaluate(
        pageCall(
          () =>
            document.querySelector<HTMLImageElement>('.quick-preview-dialog .image-stage img')
              ?.naturalWidth === 2048,
        ),
      ),
    Boolean,
    'large image decode',
  );
  const imageFit = await evaluate(pageCall(quickPreviewImageFit));
  assert.ok(
    imageFit.imageWidth / imageFit.stageWidth >= 0.8 ||
      imageFit.imageHeight / imageFit.stageHeight >= 0.8,
    'Large image uses its preview area: ' + JSON.stringify(imageFit),
  );
  await snapshot('desktop-native-large-image-preview.png');
  await key('Escape', 'Escape');
  await click(fileSelector(note));
  await key(' ', 'Space');
  await until(
    () => evaluate(exists('.quick-preview-dialog[open]')),
    Boolean,
    'large-display Quick Preview',
  );
  const bounds = await evaluate(pageCall(quickPreviewSize));
  assert.ok(
    bounds.width / bounds.viewportWidth >= 0.85 && bounds.height / bounds.viewportHeight >= 0.83,
    JSON.stringify(bounds),
  );
  await snapshot('desktop-native-large-quick-preview.png');
  await key('Escape', 'Escape');
  await key('n', 'KeyN', 4);
  await until(
    () => evaluate(pageCall(planeCount)),
    (count) => count === 2,
    'large-display new plane',
  );
  await settleCamera();
  const newPlane = await evaluate(pageCall(secondPlaneSize));
  assert.ok(
    newPlane.width / newPlane.viewportWidth >= 0.75 &&
      newPlane.height / newPlane.viewportHeight >= 0.75,
    'New plane must use the large display: ' + JSON.stringify(newPlane),
  );
  await snapshot('desktop-native-large-plane.png');
  await paletteCommand('Close Plane');
  await until(
    () => evaluate(pageCall(planeCount)),
    (count) => count === 1,
    'closed generated root',
  );
  await evaluate(pageCall(dockFirstPlane));
  await settleCamera();
}

async function verifySmallDisplay(smoke: Smoke): Promise<void> {
  const { fixture, evaluate, until, click, key, resizeWindow, restoreWindowSize, snapshot } = smoke;
  const note = path.join(fixture.files, 'README.md');
  await click(fileSelector(note));
  await resizeWindow(800, 600);
  await key(' ', 'Space');
  await until(
    () => evaluate(exists('.quick-preview-dialog[open]')),
    Boolean,
    'small-display Quick Preview',
  );
  assert.equal(
    await evaluate(
      pageCall(() => {
        const rect = document.querySelector('.quick-preview-dialog')!.getBoundingClientRect();
        return (
          rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight
        );
      }),
    ),
    true,
  );
  await snapshot('desktop-native-small-quick-preview.png');
  await key('Escape', 'Escape');
  await restoreWindowSize();
}

export async function verifyDailyFileWork(smoke: Smoke): Promise<void> {
  const { removalBlocked } = smoke;
  await verifyNewFolderKeys(smoke);
  await verifyTrashConfirmation(smoke);
  await verifySelectedSizes(smoke);
  await verifyColumnPreviews(smoke);
  await verifySidebarKeepsDocking(smoke);
  await verifyLargeDisplay(smoke);
  await verifySmallDisplay(smoke);
  console.log(
    'Daily file work: exact shortcut keys, Trash preference/Enter/Escape/' +
      (removalBlocked ? 'refusal in automated runs' : 'Undo') +
      ', shared folder sizes, inline column previews, retained docking and responsive Quick Preview.',
  );
}

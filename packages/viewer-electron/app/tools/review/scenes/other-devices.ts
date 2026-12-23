/** What comes from outside Viewer: phones and cameras, other apps, and an administrator's folder. */
import { chmod, mkdir } from 'node:fs/promises';
import { sampleFiles, sampleFolders } from '@tools/review/samples';
import type { ReviewArea, Scene } from '@tools/review/types';
import { coverageVariants } from '@tools/review/variants';
import { pageCall } from '@tests/native/runtime/page-function';

const samples = sampleFolders.samples;
const dialog = 'dialog[open].camera-import';

const importReady: Scene = {
  id: 'camera-import',
  title: 'Import from Phone or Camera with photos chosen',
  mustBeTrue: [
    'The newest photo is first, and each photo has its name under it on one line.',
    'The chosen photos are filled, and the bar says how many and how large they are.',
    'The import button says how many items it will import.',
    'The device, the count and Select All share one line; the folder and its Choose… button share another.',
  ],
  setup: { folder: samples, view: 'list', cameras: true },
  variants: coverageVariants,
  covers: { commands: ['import-from-camera'], dialogs: ['CameraImport'] },
  focus: [dialog],
  async steps(page) {
    await page.palette('Import from Phone or Camera…');
    await page.waitFor(dialog + ' .camera-import-picture img');
    await page.click(dialog + ' .camera-import-item[title^="IMG_2163"]');
    await page.click(dialog + ' .camera-import-item[title^="IMG_2161"]');
    await page.waitFor(dialog + ' .camera-import-item[aria-selected="true"]');
  },
};

const importDone: Scene = {
  id: 'camera-import-done',
  title: 'Import from Phone or Camera after an import',
  mustBeTrue: [
    'The result says how many items were imported, with Show in Folder beside it.',
    'Nothing is chosen any more, so Import is off.',
  ],
  setup: { folder: sampleFolders.copies, view: 'list', cameras: true },
  variants: coverageVariants,
  covers: { dialogs: ['CameraImport'] },
  focus: [dialog],
  async steps(page, variant) {
    await page.palette('Import from Phone or Camera…');
    await page.waitFor(dialog + ' .camera-import-picture img');
    // the captures share the folder: each imports a photo of its own
    const photo = 2158 + coverageVariants.findIndex(({ id }) => id === variant.id);
    await page.click(dialog + ` .camera-import-item[title^="IMG_${photo}"]`);
    await page.click(dialog + ' footer button.primary');
    await page.waitFor(dialog + ' .camera-import-result');
  },
};

const administrator: Scene = {
  id: 'operations-administrator',
  title: 'A refused copy that an administrator could make',
  mustBeTrue: [
    'The job says it failed and why, and offers Copy as Administrator…',
    'The error and the button do not overlap, and the paths show from ~.',
  ],
  setup: { folder: samples, view: 'list' },
  variants: coverageVariants,
  covers: { dialogs: ['OperationsPanel'] },
  focus: ['.operations-panel'],
  async steps(page) {
    const locked = page.path('Shared Fonts');
    await mkdir(locked, { recursive: true });
    await chmod(locked, 0o555);
    page.afterCapture.push(() => chmod(locked, 0o755));
    await page.evaluate(
      pageCall(
        (source: string, destination: string) =>
          window.viewer.operate({ kind: 'copy', sources: [source], destination }),
        page.path(samples, sampleFiles.pdf),
        locked,
      ),
    );
    await page.until(
      () => page.evaluate(pageCall(() => window.viewer.jobs())),
      (jobs) => jobs.some((job) => !!job.refused?.length),
      'The copy was refused',
    );
    await page.palette('File Operations');
    await page.waitFor('.operations-panel .operation-failed');
  },
};

export const otherDevices: ReviewArea = {
  id: 'devices',
  title: 'Phones, other apps and shared folders',
  scenes: [importReady, importDone, administrator],
};

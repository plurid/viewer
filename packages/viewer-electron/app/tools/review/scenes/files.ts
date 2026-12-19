/** File windows: the Trash and file information. */
import { pageCall } from '../../../tests/native/runtime/page-function';
import {
  codeSample,
  deepFolder,
  diskImageSample,
  longName,
  sampleFiles,
  sampleFolders,
} from '../samples';
import { coverageVariants } from '../variants';
import type { ReviewArea, Scene } from '../types';

const trash: Scene = {
  id: 'trash',
  title: 'The Trash',
  mustBeTrue: [
    'One title and no Back button at the top level.',
    'The sample items load and Put Back remains reachable alongside Quick Look.',
    'Column headings line up with their rows and sort when pressed.',
    'A long name keeps its extension; original locations show from ~ with the folder’s own name.',
    'An unknown origin says so plainly.',
    'The count, Empty Trash in the center and Refresh and Done at the right stay on one line.',
    'The original-location strip keeps its height whatever is selected; Quick Look and Put Back never move.',
  ],
  setup: { folder: sampleFolders.samples, view: 'list' },
  covers: { dialogs: ['Trash'] },
  nameCells: ['.trash-filename > span:not(.file-icon)'],
  // Only a build whose QA runtime keeps the Trash to the sample home's own .Trash may open it:
  // elsewhere it lists every mounted volume's Trash (src/desktop/operations/trash.ts).
  requires: [{ qaHooks: true }],
  focus: ['dialog[open]'],
  async steps(page) {
    await page.palette('Trash');
    await page.waitFor('dialog[open] .trash-row[data-trash-id]');
    await page.expectText('Put Back', 'Put Back is visible beside Quick Look');
    await page.settle(800);
  },
};

const info: Scene = {
  id: 'file-information',
  title: 'File information for a long name in a deep folder',
  mustBeTrue: [
    'The name keeps its extension; the full name is in the tooltip.',
    'The location shows the folder’s own name (3D) and its path from ~, shortened from the left.',
    'Labels and values line up in two columns; values may wrap, labels never do.',
  ],
  setup: { folder: deepFolder, view: 'list' },
  covers: { commands: ['info'], dialogs: ['FileInformation'] },
  focus: ['dialog[open]'],
  async steps(page) {
    await page.select(page.path(deepFolder, longName('txt')));
    await page.palette('Get info…');
    await page.waitFor('dialog[open]');
    await page.settle(800);
  },
};

const shortInfo: Scene = {
  id: 'file-information-short',
  title: 'File information for a short name',
  mustBeTrue: info.mustBeTrue,
  setup: { folder: sampleFolders.samples, view: 'list' },
  covers: { commands: ['info'], dialogs: ['FileInformation'] },
  focus: ['dialog[open]'],
  async steps(page) {
    await page.select(page.path(sampleFolders.samples, sampleFiles.picture));
    await page.palette('Get info…');
    await page.waitFor('dialog[open]');
    await page.settle(800);
  },
};

const diskImage: Scene = {
  id: 'disk-image-created',
  title: 'A disk image made from a folder',
  mustBeTrue: [
    'The new image stands beside its folder under the folder’s name, with .dmg.',
    'The folder is still there, unchanged, and no temporary item shows in the list.',
  ],
  // The scene adds a file to the samples, so it has a folder of its own and runs once.
  setup: { folder: diskImageSample.folder, view: 'list' },
  variants: coverageVariants.slice(0, 1),
  covers: { commands: ['new-disk-image'], dialogs: ['DiskImageDialog'] },
  async steps(page) {
    const folder = page.path(diskImageSample.folder, diskImageSample.name);
    await page.select(folder);
    await page.palette('New Disk Image from Folder…');
    await page.waitFor('dialog[open].disk-image-dialog');
    await page.button('Create', '.disk-image-dialog');
    // the real job: macOS's own tool writes the image, and the list shows it when it is published
    await page.waitFor(page.row(folder + '.dmg'), 1, 60000);
    await page.expectPresent(page.row(folder), 'The folder the image was made from is listed.');
    await page.expectNone('[data-file-path*=".viewer-disk-image-"]', 'No stage folder is listed.');
    // The image is listed as soon as it is published, a moment before its job has recorded its
    // Undo. A job still running at Quit would open a native question.
    await page.until(
      () => page.evaluate(pageCall(() => window.viewer.jobs())),
      (jobs) => jobs.some(({ kind, status }) => kind === 'disk-image' && status === 'completed'),
      'Disk image job completed',
      60000,
    );
    await page.settle(800);
  },
};

const codeMade: Scene = {
  id: 'qr-code-created',
  title: 'A QR code file made in a folder',
  mustBeTrue: [
    'The new file stands in the folder under the name typed, with the format’s extension.',
    'The picture already there is still listed, and no temporary item shows in the list.',
  ],
  // The scene adds a file to the samples, so it has a folder of its own and runs once.
  setup: { folder: codeSample.folder, view: 'list' },
  variants: coverageVariants.slice(0, 1),
  covers: { commands: ['new-qr-code'], dialogs: ['CodeDialog'] },
  async steps(page) {
    await page.palette('New QR Code…');
    await page.waitFor('dialog[open].code-dialog');
    await page.type('.code-dialog-text textarea', codeSample.labels[0]);
    await page.waitFor('.code-dialog-drawing svg path');
    await page.button('Create', '.code-dialog');
    // the real path: the desktop draws the code, macOS reads it back, and a job writes the file
    const made = page.path(codeSample.folder, codeSample.made);
    await page.waitFor(page.row(made), 1, 60000);
    await page.gone('dialog[open].code-dialog');
    await page.expectPresent(
      page.row(page.path(codeSample.folder, codeSample.picture)),
      'The picture that was there is listed.',
    );
    await page.expectNone('[data-file-path*=".viewer-image-"]', 'No stage folder is listed.');
    // a job still running at Quit would open a native question
    await page.until(
      () => page.evaluate(pageCall(() => window.viewer.jobs())),
      (jobs) => jobs.some(({ kind, status }) => kind === 'mkfile' && status === 'completed'),
      'New file job completed',
      60000,
    );
    await page.settle(800);
  },
};

export const files: ReviewArea = {
  id: 'files',
  title: 'Trash, information, disk images and codes',
  scenes: [trash, info, shortInfo, diskImage, codeMade],
};

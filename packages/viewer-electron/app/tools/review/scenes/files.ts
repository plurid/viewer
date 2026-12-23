/** File windows: the Trash and file information. */
import path from 'node:path';
import { pageCall } from '@tests/native/runtime/page-function';
import {
  archiveSample,
  codeSample,
  deepFolder,
  diskImageSample,
  longName,
  sampleFiles,
  sampleFolders,
  cloudSample,
  splitSample,
  tagSample,
} from '@tools/review/samples';
import type { ViewMode } from '@/domain/contracts';
import { coverageVariants } from '@tools/review/variants';
import type { ReviewArea, Scene } from '@tools/review/types';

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
    'The title names the item, and the name is not repeated as a heading under it.',
    'On disk, Owner and Group are rows of the same two columns; Save Changes waits for a change.',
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
    await page.click('.information-checksum button');
    await page.waitFor('.information-checksum code');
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

const archiveExtracted: Scene = {
  id: 'archive-password',
  title: 'A locked archive made and opened again',
  mustBeTrue: [
    'The dialog names the archive, has one field and says the password is not saved.',
    'A wrong password is said under the field, which keeps the focus.',
  ],
  // The scene adds files to the samples, so it runs once.
  setup: { folder: archiveSample.folder, view: 'list' },
  variants: coverageVariants.slice(0, 1),
  covers: { commands: ['compress-as', 'extract'], dialogs: ['ArchivePasswordDialog'] },
  async steps(page) {
    const jobs = (kind: string) =>
      page.until(
        () => page.evaluate(pageCall(() => window.viewer.jobs())),
        (all) => all.some((job) => job.kind === kind && job.status === 'completed'),
        `The ${kind} job completed`,
        30000,
      );
    await page.select(page.path(archiveSample.folder, archiveSample.papers));
    await page.palette('Compress As…');
    await page.waitFor('dialog[open].archive-dialog');
    await page.button('7-Zip', '.archive-dialog');
    await page.type('.archive-passwords label:nth-of-type(1) input', 'two words');
    await page.type('.archive-passwords label:nth-of-type(2) input', 'two words');
    await page.button('Compress', '.archive-dialog footer');
    const made = page.path(archiveSample.folder, archiveSample.papers + '.7z');
    await page.waitFor(page.row(made), 1, 30000);
    await jobs('compress');
    const sealed = page.path(archiveSample.folder, archiveSample.sealed);
    await page.select(sealed);
    await page.palette('Extract Here');
    await page.waitFor('dialog[open].archive-dialog');
    await page.type('.archive-dialog input', archiveSample.password);
    await page.button('Extract', '.archive-dialog');
    await page.waitFor(page.row(sealed.replace('.7z', '')), 1, 30000);
    await jobs('extract');
    // asked again, for the picture, with a password that is wrong
    await page.select(made);
    await page.palette('Extract Here');
    await page.waitFor('dialog[open].archive-dialog');
    await page.type('.archive-dialog input', 'three words');
    await page.button('Extract', '.archive-dialog');
    await page.waitFor('.archive-dialog [role="alert"]');
    await page.settle(600);
  },
};

const splitJoined: Scene = {
  id: 'archive-split-extracted',
  title: 'A split archive and a compressed file, extracted',
  mustBeTrue: [
    'The three parts gave one folder, named after the archive without a part’s number.',
    'The compressed file gave the one file it holds, beside it, not a folder.',
    'The parts and the compressed file are still listed, and no temporary item shows.',
  ],
  // The scene adds items to its folder, so it runs once.
  setup: { folder: splitSample.folder, view: 'list' },
  variants: coverageVariants.slice(0, 1),
  covers: { commands: ['extract'] },
  async steps(page) {
    const at = (name: string) => page.path(splitSample.folder, name);
    await page.select(at(splitSample.archive + '.002'));
    await page.palette('Extract Here');
    await page.waitFor(page.row(at(splitSample.made)), 1, 30000);
    await page.select(at(splitSample.compressed));
    await page.palette('Extract Here');
    await page.waitFor(page.row(at(splitSample.expanded)), 1, 30000);
    await page.until(
      () => page.evaluate(pageCall(() => window.viewer.jobs())),
      (jobs) =>
        jobs.filter(({ kind, status }) => kind === 'extract' && status === 'completed').length ===
        2,
      'Both extractions completed',
      30000,
    );
    for (let part = 1; part <= splitSample.parts; part++)
      await page.expectPresent(
        page.row(at(`${splitSample.archive}.00${part}`)),
        'The part stays where it was.',
      );
    await page.expectNone('[data-file-path*=".viewer-archive-"]', 'No stage folder is listed.');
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

const tagRules = [
  'Each tagged item shows its Finder tags as dots: one a tag, in the tag’s color.',
  'A tag without a color is a ring; an item with four tags shows three dots.',
  'An item without tags shows none, and names keep their extension.',
];
const tagDots = (view: Extract<ViewMode, 'list' | 'grid' | 'columns'>): Scene => ({
  id: 'folder-tags-' + view,
  shows: ['tags'],
  title: 'Finder tags in ' + { list: 'List', grid: 'Grid', columns: 'Columns' }[view],
  mustBeTrue: [
    ...tagRules,
    view === 'grid'
      ? 'The dots sit before the size or kind, under the name, centred with it.'
      : 'The dots sit at the end of the name, before any other mark.',
  ],
  setup: { folder: tagSample.folder, view },
  variants: coverageVariants,
  async steps(page) {
    await page.waitFor('.folder-explorer [data-file-path]', Object.keys(tagSample.items).length);
    await page.waitFor('.folder-explorer .file-tags', 5);
    const dots = await page.evaluate(
      pageCall(() =>
        [...document.querySelectorAll('.folder-explorer [data-file-path]')].map((row) => [
          row.getAttribute('data-file-path')!.split('/').pop()!,
          row.querySelectorAll('.file-tags .tag-dot').length,
          // the names alone: the word before them is in the interface's language
          row.querySelector('.file-tags')?.getAttribute('aria-label')?.split(': ')[1] ?? '',
        ]),
      ),
    );
    const shown = Object.fromEntries(dots.map(([name, count, label]) => [name, [count, label]]));
    const expected: Record<string, [number, string]> = {
      'Survey plan.txt': [1, 'Red'],
      'Site photographs': [1, 'Green'],
      'Costs 2026.csv': [2, 'Blue, Orange'],
      'Field notes.md': [1, 'Field work'],
      'Final report.md': [3, 'Purple, Yellow, Gray, Reviewed'],
      'Untagged draft.txt': [0, ''],
    };
    for (const [name, value] of Object.entries(expected))
      if (JSON.stringify(shown[name]) !== JSON.stringify(value))
        throw new Error(
          `${name} shows ${JSON.stringify(shown[name])}, not ${JSON.stringify(value)}.`,
        );
    await page.settle(600);
  },
});

const tagsFound: Scene = {
  id: 'folder-tags-search',
  title: 'Finder tags in search results',
  mustBeTrue: [
    'Each result shows its tags as dots at the end of its name, as its folder does.',
    'A result without tags shows none.',
  ],
  setup: { folder: tagSample.folder, view: 'list' },
  variants: coverageVariants,
  async steps(page) {
    await page.waitFor('.folder-explorer .file-tags', 5);
    await page.palette('Find File…');
    await page.type('input[aria-label="Find file by name"]', 'is:file');
    await page.button('Open Results');
    await page.waitFor('.search-explorer [data-file-path$="Final report.md"] .tag-dot', 3);
    await page.waitFor('.search-explorer [data-file-path$="Survey plan.txt"] .tag-dot', 1);
    await page.expectNone(
      '.search-explorer [data-file-path$="Untagged draft.txt"] .tag-dot',
      'A result without tags has no dot.',
    );
    await page.settle(600);
  },
};

const notDownloaded = (view: 'list' | 'grid'): Scene => ({
  id: 'not-downloaded-' + view,
  title: 'Files that are not on this Mac, in ' + (view === 'list' ? 'List' : 'Grid'),
  mustBeTrue: ['Each file has a small cloud beside its name or size, in line with it.'],
  setup: { folder: cloudSample, view },
  async steps(page) {
    await page.waitFor('.folder-explorer .not-downloaded', 2);
    await page.settle(600);
  },
});
const notDownloadedPreview: Scene = {
  id: 'not-downloaded-preview',
  title: 'The preview of a file that is not on this Mac',
  mustBeTrue: [
    'It says the file is not downloaded and offers Download Now; no file content shows.',
  ],
  setup: { folder: cloudSample, view: 'list' },
  covers: { dialogs: ['QuickPreview'] },
  async steps(page) {
    await page.select(page.path(cloudSample, 'Budget 2027.txt'));
    await page.palette('Quick Preview');
    await page.expectText('Not downloaded to this Mac', 'The preview reads nothing');
    await page.expectText('Download Now', 'The way to read it');
    await page.settle(600);
  },
};

const tagMenu: Scene = {
  id: 'file-menu-tags',
  title: 'The colors in the menu of a file tagged Red',
  mustBeTrue: [
    'Seven colors sit in one row between the search field and the list, in Finder’s order.',
    'Red is ringed: the file already has that tag. The other six are not.',
    'The list below has no row for a color; Tags and Comments… stays in its group.',
  ],
  setup: { folder: tagSample.folder, view: 'list' },
  variants: coverageVariants,
  covers: { commands: ['tag-red'] },
  focus: ['.context-menu'],
  async steps(page) {
    const file = page.path(tagSample.folder, tagSample.red);
    await page.select(file);
    await page.evaluate(
      pageCall((target: string) => {
        const row = [...document.querySelectorAll<HTMLElement>('[data-file-path]')].find(
          (item) => item.dataset.filePath === target,
        )!;
        const { x, y } = row.getBoundingClientRect();
        row.dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, clientX: x + 40, clientY: y + 8 }),
        );
      }, file),
    );
    await page.waitFor('.context-menu-swatches button', 7);
    await page.waitFor('.context-menu-swatch[aria-pressed="true"]', 1);
    await page.expectFullyVisible('.context-menu-swatches', 'The row of colors');
    await page.settle(600);
  },
};

const tagAdded: Scene = {
  id: 'file-menu-tag-added',
  title: 'A file after Blue is chosen in its menu',
  mustBeTrue: [
    'The menu has closed, and the file shows one blue dot at the end of its name.',
    'The file is still selected.',
  ],
  // The scene tags a sample, so it has a file of its own and runs once.
  setup: { folder: path.dirname(path.join(tagSample.folder, tagSample.changed)), view: 'list' },
  variants: coverageVariants.slice(0, 1),
  covers: { commands: ['tag-blue'] },
  async steps(page) {
    const file = page.path(tagSample.folder, tagSample.changed);
    await page.select(file);
    await page.expectNone('.folder-explorer .file-tags', 'The file starts without tags.');
    await page.evaluate(
      pageCall((target: string) => {
        const row = [...document.querySelectorAll<HTMLElement>('[data-file-path]')].find(
          (item) => item.dataset.filePath === target,
        )!;
        const { x, y } = row.getBoundingClientRect();
        row.dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, clientX: x + 40, clientY: y + 8 }),
        );
      }, file),
    );
    await page.click('.context-menu-swatch[aria-label="Add Blue Tag"]');
    // the folder is listed again once Finder's storage has the tag
    await page.waitFor(page.row(file) + ' .file-tags[aria-label$=": Blue"]', 1);
    await page.expectNone('.context-menu', 'The menu closed.');
    const stored = await page.evaluate(
      pageCall(async (target: string) => (await window.viewer.fileInformation(target)).tags, file),
    );
    if (JSON.stringify(stored) !== JSON.stringify([{ name: 'Blue', color: 4 }]))
      throw new Error('The file’s stored tags are ' + JSON.stringify(stored) + '.');
    await page.settle(600);
  },
};

export const files: ReviewArea = {
  id: 'files',
  title: 'Trash, information, disk images and codes',
  scenes: [
    trash,
    info,
    shortInfo,
    diskImage,
    archiveExtracted,
    splitJoined,
    codeMade,
    tagDots('list'),
    tagDots('grid'),
    tagDots('columns'),
    tagsFound,
    notDownloaded('list'),
    notDownloaded('grid'),
    notDownloadedPreview,
    tagMenu,
    tagAdded,
  ],
};

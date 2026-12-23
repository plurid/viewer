/** Previews: the Columns preview's toolbar and footer, Quick Preview and the main preview kinds. */
import { planeInView } from '@tools/review/checks';
import type { ReviewPage } from '@tools/review/page';
import {
  archiveSample,
  codeSample,
  dataSample,
  longName,
  sampleFiles,
  sampleFolders,
} from '@tools/review/samples';
import type { ReviewArea, Scene } from '@tools/review/types';
import { across } from '@tools/review/variants';

const samples = sampleFolders.samples;

/** The Columns preview column, by its role and name. */
const previewColumn = '[role="region"][aria-label="File preview" i]';

/** The preview bar and identity rules every preview keeps. */
const previewRules = [
  'The preview toolbar is one line of fixed height; labels never wrap, they turn into icons or go into “…”.',
  'Picture dimensions stay on one line.',
  'The footer is one line. In its own plane, whose header has the name, it shows only the facts; in Columns the name comes first, cut at most once, in its middle, and keeps its extension.',
];

/** Opens a file as its own preview plane, in view. */
async function openPreviewPlane(page: ReviewPage, file: string): Promise<void> {
  await page.select(file);
  await page.palette('Open linked plane');
  await page.waitFor('.preview-host');
  await page.settle(800);
}

const columnsPreview: Scene = {
  id: 'columns-preview-bar',
  title: 'Columns preview toolbar and footer, short and long names',
  shows: ['view-columns'],
  mustBeTrue: [
    ...previewRules,
    'Selecting the file does not move the column strip or resize the preview column.',
  ],
  setup: { folder: samples, view: 'columns', sidebar: false },
  variants: across('name', ['short', 'long']),
  covers: { previews: ['image'] },
  focus: [previewColumn],
  async steps(page, variant) {
    const name = variant.data.name === 'long' ? longName('jpg') : sampleFiles.picture;
    await page.layoutShift(() => page.select(page.path(samples, name)));
    await page.waitFor(previewColumn + ' img, ' + previewColumn + ' canvas');
    await page.settle(600);
  },
};

const quickPreview: Scene = {
  id: 'quick-preview',
  title: 'Quick Preview of a picture',
  mustBeTrue: [
    'The window shows the picture whole, with the file name in its title.',
    'The title bar is one line: the name, which keeps its extension, Rotate left, Rotate right, “…” and Close.',
    'Under the picture are its facts, Open in Preview and Open Linked Plane, and nothing else.',
  ],
  setup: { folder: samples, view: 'list' },
  variants: across('name', ['short', 'long']),
  covers: { commands: ['quick-preview'], previews: ['image'], dialogs: ['QuickPreview.tsx'] },
  focus: ['dialog[open]'],
  async steps(page, variant) {
    const name = variant.data.name === 'long' ? longName('jpg') : sampleFiles.picture;
    await page.select(page.path(samples, name));
    await page.key(' ', 'Space');
    const dialog = 'dialog[open][aria-label=' + JSON.stringify(name) + ']';
    await page.waitFor(dialog + ' img, ' + dialog + ' canvas');
    await page.settle(600);
  },
};

const quickPreviewFolder: Scene = {
  id: 'quick-preview-folder',
  title: 'Space on a folder',
  mustBeTrue: [
    'The card says the folder’s size, how many items it holds, where it is, and when it was changed and made.',
    'The path has a button that copies it, beside its end.',
    'Under a line is what is inside: icons, names and sizes in three straight columns.',
    'The folder’s name is in the title bar and nowhere else; the footer offers Open and Open Linked Plane.',
  ],
  // the sample home, whose folders these are
  setup: { folder: '.', view: 'list' },
  variants: across('folder', [sampleFolders.projects, sampleFolders.kinds]),
  covers: { commands: ['quick-preview'] },
  focus: ['.quick-preview-dialog'],
  async steps(page, variant) {
    await page.select(page.path(String(variant.data.folder)));
    await page.key(' ', 'Space');
    await page.waitFor('.quick-preview-dialog[open] .folder-card-contents');
    await page.settle(900);
    await page.expectPresent('.folder-card [aria-label="Copy path"]', 'The path can be copied');
    await page.expectNone('.folder-card-size button', 'The size is calculated without asking');
  },
};

/** Opens Quick Preview on the sample picture. */
async function quickPicture(page: ReviewPage): Promise<void> {
  await page.select(page.path(samples, sampleFiles.picture));
  await page.key(' ', 'Space');
  await page.waitFor('.quick-preview-dialog[open] img');
  await page.settle(600);
}

const quickPreviewPalette: Scene = {
  id: 'quick-preview-palette',
  title: '⌘K over Quick Preview',
  mustBeTrue: [
    'With nothing typed, the first rows are the picture’s own, under “This preview”: Rotate Left, Rotate Right, Fit Image and the zoom.',
    '“rotate” finds Rotate Left and Rotate Right before the commands that save a turned copy.',
    'The line at the bottom names the picture, not the folder behind it.',
  ],
  setup: { folder: samples, view: 'list' },
  variants: across('query', ['', 'rotate']),
  covers: { commands: ['palette'], dialogs: ['CommandPalette'] },
  focus: ['dialog[open]:has([aria-label="Search commands"])'],
  async steps(page, variant) {
    await quickPicture(page);
    await page.key('k', 'KeyK', 4);
    await page.waitFor('[aria-label="Search commands"]');
    if (variant.data.query)
      await page.type('[aria-label="Search commands"]', String(variant.data.query));
    await page.settle(400);
    await page.expectText('Rotate Left', 'The picture’s own commands are listed');
  },
};

const quickPreviewMenu: Scene = {
  id: 'quick-preview-more',
  title: 'The “…” of Quick Preview, after a turn',
  mustBeTrue: [
    'The picture stands turned to the right, whole, with its margin.',
    'The menu hangs from “…”, inside the window, and lists the picture’s commands with their keys, then the tools for the file.',
  ],
  setup: { folder: samples, view: 'list' },
  covers: { commands: ['quick-preview'] },
  focus: ['.quick-preview-dialog'],
  async steps(page) {
    await quickPicture(page);
    await page.click('.quick-preview-dialog [aria-label="Rotate right"]');
    await page.settle(300);
    await page.click('.quick-preview-dialog > header [aria-label="More actions"]');
    await page.waitFor('[role="dialog"][aria-label="Preview actions"]');
    await page.settle(300);
    // the file's own tools are listed too, further down in a small window
    await page.waitFor('[role="dialog"] [data-menu-id="optimize-files"]');
  },
};

async function together(page: ReviewPage) {
  await page.select(page.path(samples, sampleFiles.picture));
  await page.addToSelection(page.path(samples, sampleFiles.pdf));
  await page.addToSelection(page.path(samples, sampleFiles.text));
  await page.palette('Preview Together');
  await page.waitFor('.comparison-cell .preview-host', 3);
  await page.settle(650);
}
const previewTogether: Scene = {
  id: 'preview-together',
  title: 'Preview three different files together',
  setup: { folder: samples, view: 'list' },
  covers: { commands: ['preview-together'] },
  focus: ['dialog[open]'],
  mustBeTrue: [
    'The three names are visible and each file has its own reading area.',
    'Done and Keep in Space stay in reach when the grid scrolls.',
  ],
  async steps(page) {
    await together(page);
    await page.key('Escape', 'Escape');
    await page.gone('.comparison-dialog');
    await page.palette('Preview Together');
    await page.waitFor('.comparison-cell .preview-host', 3);
    await page.settle(650);
  },
};
const resumeLayout: Scene = {
  id: 'resume-layout',
  title: 'Return to a folder after keeping and closing a comparison',
  setup: { folder: samples, view: 'list', spatial: 'resume' },
  mustBeTrue: [
    'The files plane offers to resume the four planes for Drawings.',
    'The notice offers Undo.',
  ],
  async steps(page) {
    await together(page);
    await page.button('Keep in Space', '.comparison-dialog');
    await page.gone('.comparison-dialog');
    await page.waitFor('.preview-host', 3);
    await page.settle();
    await page.palette('Close Workspace');
    await page.waitFor('[data-insight="workspace.open"]');
    await page.expectText('Resume 4 planes', 'Resume the folder and all three previews');
  },
};
const findBranch: Scene = {
  id: 'overview-search',
  title: 'Find a related group among fifty planes',
  setup: { folder: samples, spatial: 'fifty' },
  covers: { commands: ['overview', 'frame-branch', 'previous-view', 'next-view'] },
  mustBeTrue: ['The map and search results fit together.', 'Only matching planes are highlighted.'],
  async steps(page) {
    await page.palette('Overview');
    await page.type('.overview-search input', 'Drawing 8');
    await page.clickFirst('.overview-results button:not([data-result])');
    await page.settle(600);
    await page.palette('Previous View');
    await page.settle(600);
    await page.palette('Next View');
    await page.settle(600);
    await page.palette('Overview');
    await page.type('.overview-search input', 'Drawing 8');
    await page.waitFor('[data-search-hit="true"]');
  },
};
const picture: Scene = {
  id: 'picture-preview',
  title: 'A picture in its own plane',
  mustBeTrue: [...previewRules, 'The picture fits the plane and stays sharp.'],
  setup: { folder: samples, view: 'list' },
  covers: { previews: ['image'] },
  focus: [planeInView],
  async steps(page) {
    await openPreviewPlane(page, page.path(samples, sampleFiles.picture));
    await page.waitFor('.preview-body img, .preview-body canvas');
  },
};

const pdf: Scene = {
  id: 'pdf-preview',
  title: 'A PDF in its own plane',
  mustBeTrue: [
    ...previewRules,
    'Page number, page count and zoom stay together on one line.',
    'The page is centred and fits the plane.',
  ],
  setup: { folder: samples, view: 'list' },
  covers: { previews: ['pdf'] },
  focus: [planeInView],
  async steps(page) {
    await openPreviewPlane(page, page.path(samples, sampleFiles.pdf));
    await page.waitFor('.pdf-viewer canvas', 1, 30000);
    await page.settle(800);
  },
};

const text: Scene = {
  id: 'text-preview',
  title: 'A text file in its own plane',
  mustBeTrue: [
    ...previewRules,
    'Text uses the reading font and size; lines do not run under the plane edge.',
  ],
  setup: { folder: samples, view: 'list' },
  covers: { previews: ['text'] },
  focus: [planeInView],
  async steps(page) {
    await openPreviewPlane(page, page.path(samples, sampleFiles.text));
  },
};

const dataTree: Scene = {
  id: 'data-tree',
  title: 'A JSON file as a tree and as its source',
  mustBeTrue: [
    ...previewRules,
    'Tree and Source stand in the same place in both views, the one shown marked.',
    'The tree shows its keys and values; the source shows the file’s text with line numbers.',
  ],
  setup: { folder: dataSample.folder, view: 'list' },
  variants: across('view', ['tree', 'source']),
  covers: { previews: ['text'] },
  focus: [planeInView],
  async steps(page, variant) {
    await openPreviewPlane(page, page.path(dataSample.folder, dataSample.name));
    await page.waitFor('.structured-viewer');
    if (variant.data.view === 'source') {
      await page.palette('Show Source');
      await page.waitFor('.text-viewer:not(:has(.structured-viewer))');
    }
    await page.settle(400);
  },
};

const model: Scene = {
  id: 'model-preview',
  title: 'An STL model with the view cube',
  mustBeTrue: [
    ...previewRules,
    'The model is centred and lit; the view cube sits in a corner without covering the toolbar.',
    'Shading and view controls stay on one line.',
  ],
  setup: { folder: samples, view: 'list' },
  covers: { previews: ['model'] },
  focus: [planeInView],
  async steps(page) {
    await openPreviewPlane(page, page.path(samples, sampleFiles.model));
    await page.waitFor('.preview-body canvas', 1, 30000);
    await page.settle(1500);
  },
};

const pictureCodes: Scene = {
  id: 'picture-codes',
  title: 'The codes in a picture of four labels',
  mustBeTrue: [
    'Each label is outlined on the picture with its number at its first corner.',
    'The list beside the picture has one entry a label, in reading order, under the same numbers.',
    'The Wi-Fi password shows as dots until Show; nothing opened by being read.',
    'The picture stays whole beside the list; the toolbar stays one line.',
  ],
  setup: { folder: codeSample.folder, view: 'list' },
  covers: { previews: ['image'] },
  focus: [planeInView],
  async steps(page) {
    await openPreviewPlane(page, page.path(codeSample.folder, codeSample.picture));
    await page.waitFor('.preview-body .image-stage img');
    await page.palette('Show Codes');
    // the real reader: macOS Vision in its helper, on the picture the preview shows
    await page.waitFor('.image-codes .image-code', codeSample.labels.length, 30000);
    await page.waitFor('.image-codes-overlay polygon', codeSample.labels.length);
    await page.expectText('Field office', 'The Wi-Fi network is named');
    await page.expectText('••••••••', 'The Wi-Fi password is masked');
    if (await page.shows('river-levels-2026'))
      throw new Error('The Wi-Fi password is shown before Show was pressed.');
    await page.expectFullyVisible('.image-stage img', 'The picture, whole beside the list');
    await page.expectFullyVisible('.image-codes > header', 'The list’s heading');
    await page.settle(600);
  },
};

const archiveClosed: Scene = {
  id: 'archive-closed',
  title: 'An archive with encrypted, oversize and unreadable files',
  mustBeTrue: [
    ...previewRules,
    'A line above the list says how many files are encrypted and that Extract Here asks for the password, with a button for it.',
    'Each closed row says why in place of its size: Encrypted, Over 32 MB, Unsupported compression.',
    'The rows that open keep their size.',
  ],
  setup: { folder: archiveSample.folder, view: 'list' },
  covers: { previews: ['archive'] },
  focus: [planeInView],
  async steps(page) {
    await openPreviewPlane(page, page.path(archiveSample.folder, archiveSample.closed));
    await page.waitFor('.archive-row', 6);
    await page.expectText('2 of 6 files are encrypted', 'The line above the list');
    await page.expectText('Encrypted', 'An encrypted row');
    await page.expectText('Over 32 MB', 'The oversize row');
    await page.expectText('Unsupported compression', 'The row in another compression');
    await page.expectFullyVisible('.archive-closed', 'The line above the list');
    await page.settle(600);
  },
};

const archiveSealed: Scene = {
  id: 'archive-sealed',
  title: 'An archive whose list of files is encrypted',
  mustBeTrue: [
    ...previewRules,
    'One sentence says the list is encrypted too, and Extract Here… is the first way on.',
  ],
  setup: { folder: archiveSample.folder, view: 'list' },
  covers: { previews: ['archive'] },
  focus: [planeInView],
  async steps(page) {
    await openPreviewPlane(page, page.path(archiveSample.folder, archiveSample.sealed));
    await page.until(
      () => page.shows('This archive needs a password'),
      (shown) => shown,
      'The title shows',
    );
    await page.expectText('Extract Here…', 'The way on');
    await page.settle(600);
  },
};

const archivePart: Scene = {
  id: 'archive-split-part',
  title: 'One part of a split archive',
  mustBeTrue: [
    'The file is named as a part of a split archive, with its number.',
    'One sentence says Extract Here puts the parts together, and the button for it comes first.',
    'No Show as button is offered.',
  ],
  setup: { folder: archiveSample.folder, view: 'list' },
  covers: { previews: ['text'] },
  focus: [planeInView],
  async steps(page) {
    await openPreviewPlane(page, page.path(archiveSample.folder, archiveSample.part));
    await page.waitFor('.unknown-file-summary');
    await page.expectText('Part 2 of a split 7-Zip archive', 'What the file is');
    await page.expectText('Extract Here puts the parts together', 'What opens it');
    await page.expectText('Extract Here…', 'The way on');
    if (await page.shows('Show as')) throw new Error('A part of a split archive offers Show as.');
    await page.settle(600);
  },
};

export const previews: ReviewArea = {
  id: 'previews',
  title: 'Previews',
  scenes: [
    columnsPreview,
    quickPreview,
    quickPreviewFolder,
    quickPreviewPalette,
    quickPreviewMenu,
    previewTogether,
    findBranch,
    resumeLayout,
    picture,
    pictureCodes,
    archiveClosed,
    archiveSealed,
    archivePart,
    pdf,
    text,
    dataTree,
    model,
  ],
};

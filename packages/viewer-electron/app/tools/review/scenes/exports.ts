/**
 * The six output dialogs, each opened on a 180-character name inside the folder twenty levels
 * deep, so the name field and the destination meet their hardest case.
 */
import { planeInView } from '@tools/review/checks';
import {
  deepFolder,
  deepLevels,
  longName,
  sampleFolders,
  sampleFiles,
} from '@tools/review/samples';
import type { ReviewArea, Scene } from '@tools/review/types';

/** The Output Form Rule (DESIGN.md) and the owner's standards for every output form. */
const outputForm = [
  'Labels sit above their fields; fields fill their row to the dialog’s edge.',
  'The file name field shows the end of the long name and keeps its fixed format suffix visible.',
  'Save in leads with the folder’s own name (3D), then its path from ~ shortened from the left.',
  'No label or button wraps; the footer actions stay on one line and in reach.',
  'Help text states facts about this export only.',
];

const deep = (...parts: string[]) => [deepFolder, ...parts];

const imageTools: Scene = {
  id: 'image-tools',
  title: 'Image tools with a long name and a deep folder',
  mustBeTrue: [...outputForm, 'Source dimensions sit beside the size fields on one line.'],
  setup: { folder: deepFolder, view: 'list' },
  covers: { commands: ['image-tools'], dialogs: ['ImageToolsDialog'] },
  focus: ['dialog[open]'],
  async steps(page) {
    await page.select(page.path(...deep(longName('jpg'))));
    await page.palette('Image tools…');
    await page.waitFor('dialog[open][aria-label^="image tools" i]');
    await page.settle(800);
    await page.expectFullyVisible(
      '.image-tools-dialog footer button.primary',
      'Export Image stays visible beside the preview.',
    );
  },
};

const optimize: Scene = {
  id: 'optimize',
  title: 'Optimize one picture with a long name in a deep folder',
  mustBeTrue: [
    'Every option is one row: what it is and one line about it at the left, one control at the right; the controls share both edges.',
    'Under the options one line says the size now, the size after and how much smaller, with Compare at its end.',
    'The footer is one line: Recipes at the left, Cancel and one filled button at the right.',
    'Save in names the folder (3D) in its control, its path from ~ under the label.',
  ],
  setup: { folder: deepFolder, view: 'list' },
  covers: { commands: ['optimize-files'], dialogs: ['OptimizeDialog'] },
  focus: ['dialog[open]'],
  async steps(page) {
    await page.select(page.path(...deep(longName('jpg'))));
    await page.palette('Optimize…');
    await page.waitFor('dialog[open][aria-label^="optimize" i]');
    await page.waitFor('.optimize-result:is([data-outcome="smaller"], [data-outcome="compact"])');
    await page.expectFullyVisible('.optimize-result', 'The result shows without scrolling.');
    await page.expectFullyVisible(
      '.optimize-dialog footer button.primary',
      'Save Smaller Copy is in reach.',
    );
    await page.settle(400);
  },
};

const optimizeSeveral: Scene = {
  id: 'optimize-several',
  title: 'Optimize a picture and a PDF under a size limit',
  mustBeTrue: [
    'The options keep one row each and one control edge, with Lowest quality under Size limit.',
    'The table lines up: names from the left, Now and After at their right edge, the result, then its button.',
    'The footer says how much smaller the copies are in all; the filled button counts the ticked files.',
  ],
  setup: { folder: sampleFolders.samples, view: 'list' },
  covers: { commands: ['optimize-files'], dialogs: ['OptimizeDialog'] },
  focus: ['dialog[open]'],
  async steps(page) {
    await page.select(page.path(sampleFolders.samples, longName('jpg')));
    for (const name of [sampleFiles.picture, sampleFiles.pdf])
      await page.addToSelection(page.path(sampleFolders.samples, name));
    await page.palette('Optimize…');
    await page.waitFor('dialog[open][aria-label^="optimize" i]');
    await page.click('.optimize-dialog [aria-label="Size limit"]');
    await page.waitFor('[data-menu-id="choice:200000"]');
    await page.click('[data-menu-id="choice:200000"]');
    await page.waitFor(
      '.optimize-results tr:is([data-outcome="smaller"], [data-outcome="compact"])',
      3,
    );
    await page.settle(400);
  },
};

const mediaExport: Scene = {
  id: 'media-export',
  title: 'Media export with a long name and a deep folder',
  mustBeTrue: [
    ...outputForm,
    'Checkbox text stays beside its checkbox.',
    'Counts agree with their nouns: 1 segment, 2 segments.',
  ],
  setup: { folder: deepFolder, view: 'list' },
  covers: { commands: ['edit-media'], previews: ['media'] },
  focus: [planeInView],
  async steps(page) {
    await page.select(page.path(...deep(longName('mp4'))));
    await page.palette('Edit media…');
    await page.waitFor('[role="group"][aria-label^="/media/"]');
    await page.settle(1500);
    await page.expectFullyVisible(
      '.media-export-options button.primary',
      'Export Sequence stays in view while editing.',
    );
    await page.scrollIntoView('.media-export-options .destination-field');
    await page.expectFullyVisible(
      '.media-editor-player',
      'The player stays visible while changing the destination.',
    );
  },
};

const pdfTools: Scene = {
  id: 'pdf-tools',
  title: 'PDF tools with a long name and a deep folder',
  mustBeTrue: [...outputForm, 'Page thumbnails line up; page controls stay on one line.'],
  setup: { folder: deepFolder, view: 'list' },
  covers: { commands: ['pdf-tools'], dialogs: ['PDFToolsDialog'] },
  focus: ['dialog[open]'],
  async steps(page) {
    await page.select(page.path(...deep(longName('pdf'))));
    await page.addToSelection(page.path(...deep(sampleFiles.pdf)));
    await page.palette('PDF tools…');
    await page.waitFor('dialog[open][aria-label="pdf tools" i]');
    await page.waitFor('.pdf-tools-row[draggable="true"]', 2);
    await page.settle(1200);
    await page.expectFullyVisible(
      '.pdf-tools-dialog footer button.primary',
      'Save PDF stays visible beside the current page.',
    );
    await page.expectFullyVisible(
      '.pdf-tools-split input',
      'The option to save each page stays in view.',
    );
    await page.expectFullyVisible(
      '.pdf-tools-export > p.muted',
      'The warning about features lost in the copy stays in view.',
    );
  },
};

const layout: Scene = {
  id: 'layout-contact-sheet',
  title: 'Contact sheet output in a deep folder',
  setup: { folder: deepFolder, view: 'list' },
  covers: { commands: ['lay-out'] },
  focus: [planeInView],
  mustBeTrue: [
    'The file name, fixed suffix and destination share the panel width.',
    'The save button stays in view while the settings scroll.',
  ],
  async steps(page) {
    await page.select(page.path(...deep(longName('jpg'))));
    await page.palette('Lay Out…');
    await page.waitFor('.layout-modes');
    await page.button('Contact sheet', '.layout-modes');
    await page.waitFor('.layout-section .file-name-control');
    await page.scrollIntoView('.layout-section .destination-field');
    await page.expectFullyVisible(
      '.layout-stage .layout-sheet',
      'The preview stays in view while editing the destination.',
    );
    await page.expectFullyVisible(
      '.layout-save button.primary:not(:disabled)',
      'A valid contact sheet can be saved.',
    );
  },
};
const nesting: Scene = {
  id: 'layout-nesting',
  title: 'Checked sheet and editable stock and price',
  setup: { folder: sampleFolders.drawings, view: 'list' },
  covers: { commands: ['nest-parts'] },
  focus: [planeInView],
  mustBeTrue: [
    'The part controls and sheet quantities fit their rows.',
    'Stock and price have visible labels, and Save is available after the check.',
  ],
  async steps(page) {
    await page.select(page.path(sampleFolders.drawings, 'Bracket with holes.dxf'));
    await page.palette('Nest for Cutting…');
    await page.waitFor('.nesting-status button.primary:not(:disabled)');
    await page.scrollIntoView('.nesting-formats');
    await page.expectFullyVisible(
      '.nesting-status button.primary:not(:disabled)',
      'The checked sheet can be saved while editing stock.',
    );
    await page.expectFullyVisible(
      '.nesting-format [role="cell"] input.number-field',
      'The price field sits inside its table cell.',
    );
  },
};

const cutValues: Scene = {
  id: 'fabrication-cut-values',
  title: 'Review missing quantity and thickness in a saved check',
  setup: { folder: sampleFolders.drawings, cutSheetReview: true },
  covers: { commands: ['check-laser-job'] },
  focus: [planeInView],
  mustBeTrue: [
    'A saved check reopens beside the drawing without asking a model.',
    'The fields start empty. A complete choice enables Prepare Cut Sheets and keeps export on hold.',
  ],
  async steps(page) {
    await page.select(page.path(sampleFolders.drawings, 'Bracket with holes.dxf'));
    await page.palette('Check Laser Job…');
    await page.waitFor('.check-cut-values');
    await page.expectNone(
      '.check-cut-values input:not([value=""])',
      'Viewer does not guess the missing values.',
    );
    await page.type('.check-cut-values input[inputmode="numeric"]', '4');
    await page.type('.check-cut-values input[inputmode="decimal"]', '3.5');
    await page.scrollIntoView('.check-parts + button');
    await page.expectFullyVisible(
      '.check-parts + button:enabled',
      'Preparing the reviewed sheets is available.',
    );
  },
};

const projectFolders: Scene = {
  id: 'project-folders',
  title: 'Project folders with a deep outside folder',
  mustBeTrue: [
    'Each folder choice leads with the folder’s own name, then its path from ~, beside Choose….',
    'Rows fill the dialog’s width; nothing wraps.',
    'The note under the title states what choosing a folder does, once.',
  ],
  setup: {
    folder: sampleFolders.samples,
    view: 'list',
    project: {
      root: sampleFolders.samples,
      bindings: { 'external-1': deepFolder, 'external-2': sampleFolders.projects },
    },
  },
  covers: { commands: ['project-*'], dialogs: ['ProjectControls: *'] },
  focus: ['dialog[open]'],
  async steps(page) {
    await page.palette('Project folders…');
    await page.waitFor('dialog[open][aria-label="project folders" i]');
    await page.settle(600);
  },
};

const copyTo: Scene = {
  id: 'copy-to-folder',
  title: 'Copy to folder from a deep folder, long name (Move to folder is the same dialog)',
  mustBeTrue: [
    'The name of what is copied keeps its extension.',
    'The destination leads with the folder’s own name (' +
      deepLevels.at(-1) +
      ') and its path from ~.',
    'Place buttons wrap as whole buttons; their labels never break.',
    'Copy and Cancel stay on one line.',
  ],
  setup: { folder: deepFolder, view: 'list' },
  covers: { commands: ['copy-to', 'move-to'], dialogs: ['DestinationDialog'] },
  focus: ['dialog[open]'],
  async steps(page) {
    await page.select(page.path(...deep(longName('txt'))));
    await page.palette('Copy to…');
    await page.waitFor('dialog[open][aria-label^="copy to" i]');
    await page.settle(600);
  },
};

export const exports: ReviewArea = {
  id: 'exports',
  title: 'Output dialogs',
  scenes: [
    imageTools,
    optimize,
    optimizeSeveral,
    mediaExport,
    pdfTools,
    layout,
    nesting,
    cutValues,
    projectFolders,
    copyTo,
  ],
};

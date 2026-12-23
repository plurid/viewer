/** Comparisons whose files change while they are open. */
import { rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pageCall } from '@tests/native/runtime/page-function';
import type { ReviewPage } from '@tools/review/page';
import { changingSample, type ChangingScene } from '@tools/review/samples';
import type { ReviewArea, Scene } from '@tools/review/types';
import { standardVariants } from '@tools/review/variants';

const quote = (price: number, note = '') =>
  [
    'Quote for the garden shed',
    '',
    `Timber ${price}`,
    'Screws 18',
    'Paint 42',
    '',
    'Delivery in two weeks',
    ...(note ? [note] : []),
    '',
  ].join('\n');

const changing = (scene: ChangingScene) => ({
  folder: changingSample(scene, standardVariants[0]!.id),
  folderFor: (variant: { id: string }) => changingSample(scene, variant.id),
  view: 'list' as const,
});

/** Opens two quotes side by side; answers where they are. */
async function compareQuotes(page: ReviewPage, scene: ChangingScene) {
  const folder = page.path(changingSample(scene, page.variant.id));
  const left = path.join(folder, 'Quote May.txt');
  const right = path.join(folder, 'Quote June.txt');
  await writeFile(left, quote(310));
  await writeFile(right, quote(290));
  await page.select(left);
  await page.addToSelection(right);
  await page.palette('Compare Files');
  await page.waitFor('.diff-plane .cm-editor', 2);
  await page.settle(700);
  return { left, right };
}

/** Types into the right file, which leaves its edits unsaved. */
const editRight = (page: ReviewPage) =>
  page.evaluate(
    pageCall(() => {
      const editors = document.querySelectorAll<HTMLElement>('.diff-plane .cm-content');
      editors[editors.length - 1]!.focus();
      document.execCommand('insertText', false, 'Checked. ');
    }),
  );

const refreshed: Scene = {
  id: 'comparison-refreshed',
  title: 'A comparison shows its file’s new version',
  setup: changing('comparison-refreshed'),
  focus: ['.diff-plane'],
  mustBeTrue: [
    'Both sides show their newest text, and the line under the changed price is marked.',
    'The end of the toolbar says which file changed and when, in quiet text on one line.',
    'No bar asks for anything.',
  ],
  async steps(page) {
    const { left } = await compareQuotes(page, 'comparison-refreshed');
    await writeFile(left, quote(335, 'Prices hold until July'));
    await page.waitFor('.diff-refreshed');
    await page.settle();
    await page.expectText('335', 'The left side shows the new version.');
  },
};

const outdated: Scene = {
  id: 'comparison-outdated',
  title: 'A changed file beside unsaved edits',
  setup: changing('comparison-outdated'),
  covers: { commands: ['compare-files'] },
  shows: ['refresh-comparison'],
  focus: ['.diff-plane'],
  mustBeTrue: [
    'One line says which file changed and that Refresh keeps the unsaved edits.',
    'Refresh is its only button, and the left side still shows the older text.',
  ],
  async steps(page) {
    const { left } = await compareQuotes(page, 'comparison-outdated');
    await editRight(page);
    await page.settle(600);
    await writeFile(left, quote(335));
    await page.waitFor('.diff-plane > .editing-bar button');
    await page.settle();
  },
};

const missing: Scene = {
  id: 'comparison-file-missing',
  title: 'A compared file that was moved away',
  setup: changing('comparison-file-missing'),
  focus: ['.diff-plane'],
  mustBeTrue: [
    'One line names the file and says it was moved, renamed or deleted, or its disk isn’t connected.',
    'Both texts stay readable.',
  ],
  async steps(page) {
    const { left } = await compareQuotes(page, 'comparison-file-missing');
    await rename(left, path.join(path.dirname(path.dirname(left)), 'Quote May.txt'));
    await page.waitFor('.diff-plane > .editing-bar button');
    await page.settle();
  },
};

const locations: Scene = {
  id: 'locations-outdated',
  title: 'Compare Locations after a file changed',
  setup: changing('locations-outdated'),
  covers: { commands: ['compare-locations'], dialogs: ['ComparisonControls'] },
  focus: ['dialog[open]'],
  mustBeTrue: [
    'One line over the results says they can be out of date and that Refresh keeps the ticks.',
    'Refresh is its only button, and it does not wrap.',
  ],
  async steps(page) {
    const folder = page.path(changingSample('locations-outdated', page.variant.id));
    await page.palette('Compare Locations…');
    await page.type('[aria-label="Left location"]', folder);
    await page.type('[aria-label="Right location"]', path.dirname(folder));
    await page.button('Compare', 'dialog[open]');
    await page.waitFor('.comparison-row');
    await page.settle(600);
    await writeFile(path.join(folder, 'Added later.txt'), 'New\n');
    await page.waitFor('.comparison-body > .editing-bar button');
    await page.settle();
  },
};

export const comparisons: ReviewArea = {
  id: 'comparisons',
  title: 'Comparisons',
  scenes: [refreshed, outdated, missing, locations],
};

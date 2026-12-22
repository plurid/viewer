/** Help: the guides and the reference, read from the build in a plane of their own. */
import { planeInView } from '@tools/review/checks';
import { sampleFolders } from '@tools/review/samples';
import type { ReviewArea, Scene, SceneSetup } from '@tools/review/types';

const setup: SceneSetup = { folder: sampleFolders.samples, view: 'list' };

const contents: Scene = {
  id: 'help-contents',
  title: 'Help opens at the list of guides',
  mustBeTrue: [
    'The plane is named Help and lists the guides in a table that stays inside it.',
    'Back, Forward and Contents are greyed out: nothing has been read yet, and this is the contents.',
    'Links are underlined in the accent color.',
  ],
  setup,
  covers: { commands: ['help'] },
  focus: [planeInView],
  async steps(page) {
    await page.palette('Viewer Help');
    await page.waitFor('.help-plane .markdown h1');
    await page.expectText('Each guide is a set of steps', 'The list of guides is shown.');
    await page.expectPresent(
      '.help-toolbar button[aria-label="Back"]:disabled',
      'Back has nothing to go back to.',
    );
  },
};

const guide: Scene = {
  id: 'help-guide',
  title: 'A guide in Help, reached by a link',
  mustBeTrue: [
    'The guide reads as a page: one column of text, no wider than is comfortable to read.',
    'Its picture ships with Viewer and shows inside the column.',
    'Back and Contents are available after following a link; Forward is greyed out.',
  ],
  setup,
  covers: { commands: ['help-getting-started'] },
  focus: [planeInView],
  async steps(page) {
    await page.palette('Viewer Help');
    await page.waitFor('.help-plane .markdown h1');
    await page.button('Your first five minutes', '.help-plane');
    await page.waitFor('.help-plane .markdown-image');
    await page.expectText('Start here once Viewer is installed', 'The guide is shown.');
    await page.expectPresent(
      '.help-toolbar button[aria-label="Back"]:not(:disabled)',
      'Back returns to the list of guides.',
    );
    await page.scrollIntoView('.help-plane .markdown-image');
  },
};

const shortcuts: Scene = {
  id: 'help-shortcuts',
  title: 'The keyboard shortcuts page in Help',
  mustBeTrue: [
    'Each table of keys stays inside the plane; a wide one scrolls sideways by itself.',
    'Keys read as keys: ⌘K, ⇧⌘O.',
  ],
  setup,
  covers: { commands: ['help-keyboard-shortcuts'] },
  focus: [planeInView],
  async steps(page) {
    await page.palette('Keyboard Shortcuts');
    await page.waitFor('.help-plane .markdown table');
  },
};

export const help: ReviewArea = {
  id: 'help',
  title: 'Help',
  scenes: [contents, guide, shortcuts],
};

/** Features reached by a menu, a search or a name typed in ⌘K, for the feature map. */
import { changingSample, lensSample, sampleFiles, sampleFolders } from '@tools/review/samples';
import type { ReviewArea, Scene } from '@tools/review/types';
import { standardVariants } from '@tools/review/variants';
import { commandScene } from './commands';

const { picture, text } = sampleFiles;
const files = '.folder-explorer [data-file-path]';
const palette = '[aria-label="Search commands"]';

/** A setting as ⌘K lists it, by a part of its name: its value now, and what choosing it does. */
const setting = (id: string, name: string, query: string, shows: readonly string[]): Scene =>
  commandScene({
    id,
    title: name,
    mustBeTrue: 'The setting is listed with its value now and what choosing it does.',
    run: [],
    then: (page) => page.openPalette(query),
    waitFor: palette,
    shows,
  });

const searchFor = (id: string, title: string, mustBeTrue: string, last?: string): Scene =>
  commandScene({
    id,
    title,
    mustBeTrue,
    run: ['Find File…'],
    async then(page) {
      await page.type('input[aria-label="Find file by name"]', 'ext:jpg size>10kb');
      await page.button('Open Results');
      await page.waitFor('.search-explorer [data-file-path]');
      if (last) await page.palette(last);
    },
    waitFor: '[data-file-path]',
  });

export const moreFeatureScenes: ReviewArea = {
  id: 'more-features',
  title: 'Features found by a menu, a search or a name',
  scenes: [
    searchFor(
      'search-with-filters',
      'A search with filters',
      'Only JPEG files over 10 KB are found.',
    ),
    searchFor(
      'search-kept-as-folder',
      'A search kept as a smart folder',
      'The plane is a smart folder with the search as its rule.',
      'Save as Smart Folder',
    ),
    commandScene({
      id: 'suggested-actions',
      title: 'Actions suggested for the selection',
      mustBeTrue: 'The first actions are for a picture.',
      select: [picture],
      run: [],
      then: (page) => page.openPalette(),
      waitFor: palette,
    }),
    commandScene({
      id: 'plane-by-name',
      title: 'An open plane found by its name',
      mustBeTrue: 'The open file is listed as a plane to go to.',
      select: [text],
      run: ['Open Linked Plane'],
      then: (page) => page.openPalette('Notes.txt'),
      waitFor: palette,
    }),
    commandScene({
      id: 'related-planes',
      title: 'The planes related to this one',
      mustBeTrue:
        'The menu names the file’s plane as the child, with its path from the home folder.',
      select: [text],
      run: ['Open Linked Plane'],
      then: (page) => page.clickFirst('.plane-related button, button.plane-related'),
      waitFor: '[role="listbox"], [role="menu"]',
    }),
    commandScene({
      id: 'lens-groups-collapsed',
      title: 'A lens with its groups collapsed',
      mustBeTrue: 'Each group is one line with its count.',
      setup: { folder: lensSample.folder },
      run: [`Group by “${lensSample.name}”`, 'Collapse All Groups'],
      waitFor: '.folder-explorer',
      shows: ['lens.expand-all'],
    }),
    commandScene({
      id: 'plane-in-root',
      title: 'A file in a plane of its own',
      mustBeTrue: 'The file’s plane has no line to the folder.',
      select: [text],
      run: ['Open in Another Plane', 'Frame All Planes'],
      waitFor: '.preview-host',
    }),
    commandScene({
      id: 'files-plane-new',
      title: 'A new files plane',
      mustBeTrue: 'The new plane shows a folder and is the active one.',
      run: ['New Files Plane', 'Frame All Planes'],
      waitFor: '.folder-explorer',
      count: 2,
    }),
    commandScene({
      id: 'text-revert-asked',
      title: 'Go back to the saved text',
      mustBeTrue: 'The question names the file and says what is lost.',
      setup: {
        folder: changingSample('file-duplicated', standardVariants[0]!.id),
      },
      select: [text],
      run: ['Edit Text'],
      async then(page) {
        await page.waitFor('.cm-content');
        await page.evaluate("document.querySelector('.cm-content').focus()" as never);
        await page.command('Input.insertText', { text: 'A line not saved yet. ' });
        await page.settle();
        await page.palette('Revert to Saved…');
      },
      waitFor: 'dialog[open]',
      shows: ['save-all'],
    }),
    commandScene({
      id: 'plane-turned-back',
      title: 'An arrangement undone',
      mustBeTrue: 'The planes are where they were before they were put in a column.',
      select: [text],
      run: [
        'Open Linked Plane',
        'Arrange Planes Vertically',
        'Undo Arrangement',
        'Frame All Planes',
      ],
      waitFor: '.preview-host',
      shows: ['redo-arrangement'],
    }),
    commandScene({
      id: 'default-folder-view',
      title: 'The folder’s view used everywhere',
      mustBeTrue: 'The window says that new folders open in this view.',
      setup: { folder: sampleFolders.samples },
      run: ['Use as Default Folder View'],
      waitFor: files,
      shows: ['reset-folder-view'],
    }),
    setting('setting-git-status', 'Git badges, as ⌘K lists them', 'Show Git status', [
      'setting.settings.git.enabled',
    ]),
    setting('setting-ignored-files', 'Files Git ignores, as ⌘K lists them', 'Git ignores', [
      'setting.settings.search.includeIgnored',
    ]),
    setting('setting-model-suggestions', 'Model suggestions, as ⌘K lists them', 'Let the model', [
      'setting.settings.browsing.modelSuggestions',
    ]),
    setting('setting-confirm-trash', 'Asking before the Trash, as ⌘K lists it', 'Confirm before', [
      'setting.settings.browsing.confirmTrash',
    ]),
    setting(
      'setting-restore-session',
      'Reopening at launch, as ⌘K lists it',
      'Restore the previous',
      ['setting.settings.browsing.restoreSession'],
    ),
    setting('setting-quit-warning', 'The second ⌘Q, as ⌘K lists it', 'Warn before quitting', [
      'setting.settings.quit.warnShortcut',
    ]),
    setting('setting-global-key', 'One key from anywhere, as ⌘K lists it', 'Global shortcut', [
      'setting.settings.hotkey.enabled',
    ]),
    setting('setting-minimap-corner', 'The minimap’s corner, as ⌘K lists it', 'Minimap corner', [
      'setting.ui.space.minimapCorner=automatic',
    ]),
    setting('setting-space-controls', 'The space’s controls, as ⌘K lists them', 'space toolbar', [
      'setting.ui.space.toolbar',
    ]),
    setting('setting-this-workspace', 'A setting for this workspace', 'This workspace', [
      'setting.<path>@workspace',
    ]),
  ],
};

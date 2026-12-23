/** Screens one or two commands lead to: each shows what its commands do, for the feature map. */
import { pageCall } from '@tests/native/runtime/page-function';
import { lensSample, sampleFiles, sampleFolders } from '@tools/review/samples';
import type { ReviewPage } from '@tools/review/page';
import type { ReviewArea, Scene, SceneSetup } from '@tools/review/types';
import { coverageVariants } from '@tools/review/variants';

export interface CommandScene {
  id: string;
  title: string;
  mustBeTrue: string;
  /** The commands it runs, by their labels, in order. */
  run: readonly string[];
  /** Files selected first, in the scene's folder. */
  select?: readonly string[];
  setup?: Partial<SceneSetup>;
  /** What must be on the page at the end. */
  waitFor: string;
  count?: number;
  shows?: readonly string[];
  then?: (page: ReviewPage) => Promise<void>;
}

export const commandScene = (item: CommandScene): Scene => ({
  id: item.id,
  title: item.title,
  mustBeTrue: [item.mustBeTrue],
  setup: { folder: sampleFolders.samples, view: 'list', ...item.setup },
  variants: coverageVariants,
  ...(item.shows ? { shows: item.shows } : {}),
  async steps(page, variant) {
    const folder = item.setup?.folderFor?.(variant) ?? item.setup?.folder ?? sampleFolders.samples;
    const [first, ...others] = item.select ?? [];
    if (first) await page.select(page.path(folder, first));
    for (const file of others) await page.addToSelection(page.path(folder, file));
    for (const label of item.run) await page.palette(label);
    await item.then?.(page);
    await page.waitFor(item.waitFor, item.count);
    // the camera’s flight to new planes
    await page.settle(1200);
  },
});

const { picture, text } = sampleFiles;

export const commandScenes: ReviewArea = {
  id: 'commands',
  title: 'What commands lead to',
  scenes: [
    commandScene({
      id: 'side-by-side',
      title: 'Two planes on one folder',
      mustBeTrue: 'Both planes show the folder whole, beside each other.',
      run: ['View Side by Side'],
      waitFor: '.folder-explorer',
      count: 2,
    }),
    commandScene({
      id: 'grouped-by-kind',
      title: 'A folder grouped by kind',
      mustBeTrue: 'Each kind has one heading with its files under it.',
      run: ['Group by Kind'],
      waitFor: '.folder-explorer [data-file-path]',
    }),
    commandScene({
      id: 'grouped-by-lens',
      title: 'A folder grouped by a lens',
      mustBeTrue: 'The lens’s group has a heading with its count, and its file under it.',
      setup: { folder: lensSample.folder },
      run: [`Group by “${lensSample.name}”`],
      waitFor: '.folder-explorer [data-file-path]',
    }),
    commandScene({
      id: 'select-by-pattern',
      title: 'Select by a name pattern',
      mustBeTrue: 'The field has the focus and says what a pattern looks like.',
      run: ['Select by Pattern…'],
      waitFor: 'dialog[open] input',
    }),
    commandScene({
      id: 'everything-selected',
      title: 'Everything selected',
      mustBeTrue: 'Every row is selected and the count and size are below the list.',
      run: ['Select All Files'],
      waitFor: '.folder-explorer [aria-selected="true"]',
      count: 3,
    }),
    commandScene({
      id: 'planes-tiled',
      title: 'Planes tiled face-on',
      mustBeTrue: 'The tiles fill the window with even gaps and none is cut off.',
      select: [text],
      run: ['Open Linked Plane', 'Tile the Planes in View'],
      waitFor: '.preview-host',
    }),
    commandScene({
      id: 'every-plane-in-view',
      title: 'Every plane in view',
      mustBeTrue: 'The folder and its file are in view, with the line that links them.',
      select: [text],
      run: ['Open Linked Plane', 'Frame All Planes'],
      waitFor: '.preview-host',
    }),
    commandScene({
      id: 'folder-exploded',
      title: 'A folder’s subfolders as linked planes',
      mustBeTrue: 'Each subfolder has a plane of its own, linked to the folder.',
      setup: { folder: sampleFolders.projects },
      run: ['Explode Folder', 'Frame All Planes'],
      waitFor: '.folder-explorer',
      count: 2,
    }),
    commandScene({
      id: 'focus-mode',
      title: 'Focus Mode',
      mustBeTrue: 'The files have the window; the title bar and the space’s controls are away.',
      run: ['Focus Mode'],
      waitFor: '.folder-explorer',
    }),
    commandScene({
      id: 'command-line',
      title: 'The command line',
      mustBeTrue: 'The line is ready to type in and says what it takes.',
      run: ['Command Line…'],
      waitFor: 'dialog[open] input',
    }),
    commandScene({
      id: 'settings-search-palette',
      title: 'Find a setting in ⌘K',
      mustBeTrue: 'Settings are listed with their present values.',
      run: ['Search Settings…'],
      waitFor: 'dialog[open] input',
    }),
    commandScene({
      id: 'key-sequences',
      title: 'What each prefix key does',
      mustBeTrue: 'Every key has its command beside it, on one line.',
      run: ['Show Key Sequences'],
      waitFor: '.which-key-list li',
    }),
    commandScene({
      id: 'scratch-plane',
      title: 'A scratch plane',
      mustBeTrue: 'The plane is an empty editor with the cursor in it.',
      run: ['New Scratch Plane'],
      waitFor: '.cm-editor',
    }),
    commandScene({
      id: 'text-editing',
      title: 'Edit a text file',
      mustBeTrue: 'Each line number is level with its line; Save and Done are in the header.',
      select: [text],
      run: ['Edit Text'],
      waitFor: '.cm-lineNumbers .cm-gutterElement',
      count: 5,
      async then(page) {
        await page.waitFor('.cm-line', 4);
        await page.settle(1200);
        const apart = await page.evaluate(
          pageCall(() => {
            const top = (item: Element) => item.getBoundingClientRect().top;
            const lines = [...document.querySelectorAll('.cm-line')].map(top);
            // the first gutter element is the hidden one that sets the width
            const numbers = [...document.querySelectorAll('.cm-lineNumbers .cm-gutterElement')]
              .slice(1)
              .map(top);
            return Math.max(...lines.map((line, index) => Math.abs(line - (numbers[index] ?? 0))));
          }),
        );
        if (apart > 3) throw new Error(`A line number is ${apart} px from its line.`);
      },
    }),
    commandScene({
      id: 'checklist-plane',
      title: 'A new checklist',
      mustBeTrue: 'The checklist asks for its first item.',
      run: ['New Checklist Plane'],
      waitFor: 'input, textarea',
    }),
    commandScene({
      id: 'hex-view',
      title: 'A file’s bytes in hex',
      mustBeTrue: 'Offsets, bytes and their characters line up in columns.',
      select: [picture],
      run: ['Open Linked Plane', 'Show as Hex'],
      waitFor: '.preview-host',
    }),
    commandScene({
      id: 'images-for-web',
      title: 'Web copies of images',
      mustBeTrue: 'The dialog names the picture, its settings and where the copy goes.',
      select: [picture],
      run: ['Images for web…'],
      waitFor: 'dialog[open]',
    }),
    commandScene({
      id: 'action-tasks',
      title: 'Proposals waiting for review',
      mustBeTrue: 'The list says that nothing waits, and how a proposal gets here.',
      run: ['Action Tasks…'],
      waitFor: 'dialog[open], .plane',
    }),
    commandScene({
      id: 'tool-library',
      title: 'The Tool Library',
      mustBeTrue: 'The library says it has no tools and how to make one.',
      run: ['Tool Library'],
      waitFor: '.tool-library',
    }),
    commandScene({
      id: 'terminal-plane',
      title: 'A shell in the folder',
      mustBeTrue: 'The shell’s prompt is in the sample folder.',
      run: ['Open Terminal Plane'],
      waitFor: '.xterm',
    }),
    commandScene({
      id: 'task-area',
      title: 'A task area',
      mustBeTrue: 'The dialog asks for a name and says what the task holds.',
      run: ['New Task Area…'],
      waitFor: 'dialog[open]',
    }),
    commandScene({
      id: 'plane-sidebar-hidden',
      title: 'The files plane without its sidebar',
      mustBeTrue: 'The files use the width the sidebar had.',
      setup: { sidebar: true },
      run: ['Hide Plane Navigation'],
      waitFor: '.folder-explorer',
    }),
  ],
};

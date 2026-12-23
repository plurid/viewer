/** What everyday commands do: a file made, a plane moved, a setting changed. For the feature map. */
import { execFile } from 'node:child_process';
import { mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { processorFolder } from '@/desktop/native/assets';
import {
  changingSample,
  gitSample,
  iconSample,
  sampleFiles,
  sampleFolders,
  tagSample,
} from '@tools/review/samples';
import type { ChangingScene } from '@tools/review/samples';
import type { ReviewArea, Scene, SceneSetup } from '@tools/review/types';
import { standardVariants } from '@tools/review/variants';
import { commandScene } from './commands';
import type { CommandScene } from './commands';

const { picture, text, pdf, movie } = sampleFiles;
const files = '.folder-explorer [data-file-path]';

/** A scene that changes its folder's files, in a folder of its own for each capture. */
const changing = (id: ChangingScene, item: Omit<CommandScene, 'id' | 'setup'>): Scene =>
  commandScene({
    ...item,
    id,
    setup: {
      folder: changingSample(id, standardVariants[0]!.id),
      folderFor: (variant) => changingSample(id, variant.id),
    },
  });

const opened = ['Open Linked Plane'] as const;
/** A folder and one of its files, each in a plane. */
const pair = (item: Omit<CommandScene, 'select' | 'waitFor'> & { waitFor?: string }): Scene =>
  commandScene({
    waitFor: '.preview-host',
    ...item,
    select: [text],
    run: [...opened, ...item.run],
  });
const inFolder = (folder: string): Partial<SceneSetup> => ({ folder });

export const everydayScenes: ReviewArea = {
  id: 'everyday',
  title: 'What everyday commands do',
  scenes: [
    commandScene({
      id: 'folder-own-icon',
      title: 'A folder with an icon given in Finder',
      mustBeTrue: 'Coast trips has its picture as its icon; Plain folder has the usual one.',
      setup: inFolder(iconSample.folder),
      run: [],
      waitFor: '.file-icon img',
    }),
    commandScene({
      id: 'folder-path',
      title: 'The folder’s path',
      mustBeTrue: 'The path is written whole, from the home folder.',
      run: ['Show Folder Path'],
      waitFor: files,
    }),
    commandScene({
      id: 'parent-folder',
      title: 'The parent folder',
      mustBeTrue: 'The folder above shows, with the folder it came from selected.',
      setup: inFolder(gitSample),
      run: ['Parent Folder'],
      waitFor: files,
      shows: ['back', 'forward'],
    }),
    commandScene({
      id: 'folder-in-favorites',
      title: 'A folder added to Favorites',
      mustBeTrue: 'The folder is listed under Favorites in the sidebar.',
      setup: { sidebar: true },
      run: ['Add Folder to Favorites'],
      waitFor: files,
    }),
    commandScene({
      id: 'hidden-files',
      title: 'Hidden files shown',
      mustBeTrue: 'The .git folder is listed, dimmed.',
      setup: inFolder(gitSample),
      run: ['Show Hidden Files'],
      waitFor: '[data-file-path$="/.git"]',
    }),
    commandScene({
      id: 'column-hidden',
      title: 'List without its Size column',
      mustBeTrue: 'The other columns use the room of the Size column.',
      run: ['Hide Size Column'],
      waitFor: files,
      shows: ['column.size'],
    }),
    commandScene({
      id: 'long-names-wrapped',
      title: 'Long names on several lines',
      mustBeTrue: 'Every long name is whole, and its row is as tall as it needs.',
      run: ['Wrap Long Filenames'],
      waitFor: files,
    }),
    commandScene({
      id: 'lens-new',
      title: 'A new lens',
      mustBeTrue: 'The dialog asks for the lens’s name.',
      run: ['New Lens…'],
      waitFor: 'dialog[open] input',
    }),
    commandScene({
      id: 'folder-measured',
      title: 'A folder measured',
      mustBeTrue: 'The size of the selected folder is said in plain words.',
      setup: inFolder(sampleFolders.projects),
      select: ['Git sample'],
      run: ['Calculate Size'],
      waitFor: files,
    }),
    changing('file-duplicated', {
      title: 'A file duplicated',
      mustBeTrue: 'The copy is beside the file, selected, and named as a copy.',
      select: [text],
      run: ['Duplicate'],
      waitFor: files,
      count: 4,
    }),
    changing('files-in-new-folder', {
      title: 'The selection in a new folder',
      mustBeTrue: 'The dialog says how many items go in the folder and offers a name.',
      select: [text, picture],
      run: ['New Folder with Selection…'],
      waitFor: 'dialog[open] input',
    }),
    changing('file-alias', {
      title: 'A macOS alias',
      mustBeTrue: 'The alias is beside the file.',
      select: [text],
      run: ['Make Alias'],
      waitFor: files,
      count: 4,
    }),
    changing('zip-made', {
      title: 'A ZIP archive made',
      mustBeTrue: 'The archive is beside its files.',
      select: [text, picture],
      run: ['Compress to ZIP'],
      waitFor: '[data-file-path$=".zip"]',
    }),
    changing('picture-turned', {
      title: 'A turned copy of a picture',
      mustBeTrue: 'The turned copy is beside the picture, which is unchanged.',
      select: [picture],
      run: ['Rotated Copy, Right'],
      waitFor: files,
      count: 4,
    }),
    changing('picture-as-png', {
      title: 'A PNG copy of a picture',
      mustBeTrue: 'The PNG is beside the picture.',
      select: [picture],
      run: ['Convert Copy to PNG'],
      waitFor: '[data-file-path$=".png"]',
    }),
    changing('pictures-as-pdf', {
      title: 'One PDF from two pictures',
      mustBeTrue: 'The PDF is beside the pictures.',
      select: [picture, 'Harbor.jpg'],
      run: ['Create PDF from Images'],
      waitFor: '[data-file-path$=".pdf"]',
    }),
    changing('operation-undone', {
      title: 'A file operation undone',
      mustBeTrue: 'The file has the name it had before it was renamed.',
      select: [text],
      run: ['Rename…'],
      async then(page) {
        await page.type('dialog[open] input', 'Walk.txt');
        await page.button('Rename', 'dialog[open]');
        await page.waitFor('[data-file-path$="/Walk.txt"]');
        await page.palette('Undo File Operation');
      },
      waitFor: '[data-file-path$="/Notes.txt"]',
      shows: ['redo-file'],
    }),
    changing('sound-kept', {
      title: 'A video’s sound',
      mustBeTrue: 'The editor holds the video and is set to save its sound alone.',
      run: [],
      async then(page) {
        const folder = page.path(changingSample('sound-kept', page.variant.id));
        const film = path.join(folder, 'Harbor walk.mp4');
        // the sample film is silent: a copy of it gets the sample tone
        await promisify(execFile)(path.resolve('assets', processorFolder, 'ffmpeg'), [
          ...['-loglevel', 'error', '-i', page.path(sampleFolders.samples, movie)],
          ...['-i', page.path(sampleFolders.kinds, 'Soft tone.wav')],
          ...['-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', film],
        ]);
        await page.select(film);
        await page.palette('Extract audio…');
      },
      waitFor: '.media-export-options',
    }),
    commandScene({
      id: 'pair-with',
      title: 'Pair two files planes',
      mustBeTrue: 'Each files plane has a letter, to choose the one to pair with.',
      run: ['View Side by Side', 'Pair With…'],
      waitFor: files,
      shows: ['unpair', 'pair-sync', 'swap-pair-folders'],
    }),
    commandScene({
      id: 'find-by-tag',
      title: 'Find files by Finder tag',
      mustBeTrue: 'The dialog asks for a tag.',
      setup: inFolder(tagSample.folder),
      run: ['Find Files with Tag…'],
      waitFor: 'dialog[open]',
    }),
    pair({
      id: 'planes-in-row',
      title: 'Planes in a row',
      mustBeTrue: 'The planes are level with each other and do not overlap.',
      run: ['Arrange Planes Horizontally', 'Frame All Planes'],
    }),
    pair({
      id: 'planes-in-column',
      title: 'Planes in a column',
      mustBeTrue: 'The planes are one above the other and do not overlap.',
      run: ['Arrange Planes Vertically', 'Frame All Planes'],
    }),
    pair({
      id: 'planes-lettered',
      title: 'A letter on each plane',
      mustBeTrue: 'Each plane in view has a letter of its own.',
      run: ['Frame All Planes', 'Jump to Plane…'],
    }),
    commandScene({
      id: 'plane-pinned',
      title: 'A checklist pinned beside the space',
      mustBeTrue: 'The checklist stays beside the space, over nothing it needs.',
      run: ['New Checklist Plane', 'Pin Plane'],
      waitFor: files,
      shows: ['place-plane', 'collapse-pinned-plane', 'expand-pinned-plane'],
    }),
    pair({
      id: 'plane-half-width',
      title: 'A plane at half the window’s width',
      mustBeTrue: 'The file’s plane is half as wide as the window.',
      run: ['Half Width'],
    }),
    pair({
      id: 'back-to-parent-plane',
      title: 'Back to the plane a file came from',
      mustBeTrue: 'The folder’s plane has the window and is the active one.',
      run: ['Back to Parent Plane'],
      shows: ['frame-plane', 'focus-next-plane'],
    }),
    pair({
      id: 'tile-grown',
      title: 'The main tile grown',
      mustBeTrue: 'The main tile is wider than the other, and the gaps are even.',
      run: ['Tile the Planes in View', 'Grow the Main Tile'],
      shows: ['tile-swap-next', 'tile-resize-left'],
    }),
    pair({
      id: 'tiles-in-another-layout',
      title: 'Another tiling layout',
      mustBeTrue: 'The tiles fill the window in rows.',
      run: ['Tile the Planes in View', 'Next Tiling Layout'],
    }),
    commandScene({
      id: 'tile-split',
      title: 'A tile split off',
      mustBeTrue: 'The new tile is on the right and the two fill the window.',
      run: ['Tile the Planes in View', 'Split Right'],
      waitFor: '.folder-explorer',
    }),
    commandScene({
      id: 'layout-template',
      title: 'Save the layout as a template',
      mustBeTrue: 'The dialog asks for a name and says what a template keeps.',
      run: ['View Side by Side', 'Save Layout as Template…'],
      waitFor: 'dialog[open] input',
    }),
    commandScene({
      id: 'profile-focus',
      title: 'The Focus profile',
      mustBeTrue: 'The files have the window and the space’s controls are away.',
      run: ['Profile: Focus'],
      waitFor: files,
    }),
    commandScene({
      id: 'space-turned',
      title: 'Turn the whole space',
      mustBeTrue: 'The tool in use is marked, and how to finish is in view.',
      run: ['Rotate Space'],
      waitFor: files,
      shows: ['space-scale', 'space-translate', 'space-done'],
    }),
    pair({
      id: 'editing-done',
      title: 'Editing ended',
      mustBeTrue: 'The file is shown as text to read, with no Save button.',
      run: ['Edit Text', 'Done Editing'],
    }),
    commandScene({
      id: 'folder-opened',
      title: 'The selected folder opened',
      mustBeTrue: 'The plane shows what is in the folder, and Back is ready.',
      select: ['Clients and partners'],
      run: ['Open'],
      waitFor: files,
      shows: ['open-selection'],
    }),
    commandScene({
      id: 'window-sidebar',
      title: 'The window’s sidebar',
      mustBeTrue: 'The places are listed in one column beside the space.',
      run: ['Show Window Navigation'],
      waitFor: '.location-sidebar',
      shows: ['toggle-sidebar'],
    }),
    commandScene({
      id: 'sidebar-item-menu',
      title: 'The menu of a sidebar item',
      mustBeTrue: 'The menu is beside the item and names what can be done with it.',
      setup: { sidebar: true },
      run: [],
      then: (page) => page.menu('.location-sidebar .location'),
      waitFor: '.context-menu',
    }),
    commandScene({
      id: 'package-contents',
      title: 'Inside a package',
      mustBeTrue: 'The files inside the document are listed.',
      setup: inFolder(iconSample.folder),
      select: [iconSample.package],
      run: ['Show Package Contents'],
      waitFor: '[data-file-path$="/TXT.rtf"]',
    }),
    changing('file-locked', {
      title: 'A locked file',
      mustBeTrue: 'The file is marked as locked.',
      select: [text],
      run: ['Lock'],
      async then(page) {
        page.afterCapture.push(() => page.palette('Unlock'));
      },
      waitFor: files,
      shows: ['lock', 'unlock'],
    }),
    changing('file-moved-away', {
      title: 'An open file that was moved',
      mustBeTrue: 'The plane says that the file is gone and how to find it, or follows it.',
      select: [text],
      run: ['Open Linked Plane'],
      async then(page) {
        await page.waitFor('.preview-host');
        const folder = page.path(changingSample('file-moved-away', page.variant.id));
        await mkdir(path.join(folder, 'Walks'), { recursive: true });
        await rename(path.join(folder, text), path.join(folder, 'Walks', 'Moved walk.txt'));
        await page.settle(2500);
      },
      waitFor: '.preview-host',
    }),
    pair({
      id: 'open-plane-found',
      title: 'The plane a selected file already has',
      mustBeTrue: 'The file’s plane has the window.',
      run: ['Back to Parent Plane', 'View Open Plane'],
    }),
    pair({
      id: 'tiling-stopped',
      title: 'Tiling stopped',
      mustBeTrue: 'The planes stay where the tiles were, and can be moved one by one.',
      run: ['Tile the Planes in View', 'Stop Tiling'],
    }),
    commandScene({
      id: 'folder-explored',
      title: 'Ask what a folder holds',
      mustBeTrue: 'The chat has the folder and says what it needs before it can answer.',
      run: ['Explore This Folder'],
      waitFor: 'textarea',
    }),
    commandScene({
      id: 'tool-from-files',
      title: 'Build a tool from files',
      mustBeTrue: 'The chat has the file and the start of a request.',
      select: [text],
      run: ['Build Tool from Selection'],
      waitFor: 'textarea',
    }),
    commandScene({
      id: 'macro-recording',
      title: 'A macro being recorded',
      mustBeTrue: 'The window says that commands are recorded and how to stop.',
      run: ['Record Macro'],
      waitFor: files,
    }),
    commandScene({
      id: 'words-to-command',
      title: 'Ask for a command in words',
      mustBeTrue: 'The field says that words are taken, or what must be set up first.',
      run: ['Ask in Words…'],
      waitFor: 'dialog[open]',
    }),
    commandScene({
      id: 'task-described',
      title: 'Describe a change to the selection',
      mustBeTrue: 'The dialog names the selected files and asks what to do with them.',
      select: [text, pdf],
      run: ['Describe a Task…'],
      waitFor: 'dialog[open]',
    }),
    commandScene({
      id: 'command-progress',
      title: 'Commands still running',
      mustBeTrue: 'The window says that no command has run.',
      run: ['Command Progress'],
      waitFor: files,
    }),
  ],
};

/**
 * Folders on SSH servers (ADR 0023), as the build that connects to servers shows them. The scenes
 * run against a stand-in for ssh that serves a sample folder: no server and no network.
 */
import { pageCall } from '../../../tests/native/runtime/page-function';
import path from 'node:path';
import { planeInView } from '../checks';
import { sampleFiles, sampleFolders, transferSamples } from '../samples';
import type { ReviewPage } from '../page';
import type { ReviewArea, Scene, SceneSetup } from '../types';
import { coverageVariants, standardVariants } from '../variants';

const setup: SceneSetup = {
  folder: sampleFolders.samples,
  view: 'list',
  sidebar: true,
  servers: true,
};

const serverRow = (name: string) => `.sidebar-servers button.location[aria-label^="${name}, "]`;

const serverState = [
  'The path bar names the server, with its folders after it.',
  'The state is said once, in the middle of the plane, with one button for the one thing to do.',
  'The sidebar lists the saved servers under Servers, each with a dot for its state.',
];

const serverFolder: Scene = {
  id: 'server-folder',
  title: 'A folder on a server',
  mustBeTrue: [
    'The sidebar lists the saved servers under Servers; the connected one has a filled dot and a Disconnect button.',
    'The path bar starts at the server’s name and ends at this folder.',
    'Name, Date Modified, Kind and Size keep the columns a folder on this Mac has.',
    'Folders come first. A link shows its mark; a link that leads nowhere shows a warning.',
    'Hidden items are not listed.',
    'No command for files on this Mac is offered.',
  ],
  setup,
  focus: ['.server-folder', '.sidebar-servers'],
  async steps(page) {
    await page.click(serverRow('Build box'));
    await page.waitFor('.server-folder .file-row', 5);
    await page.clickFirst('.server-folder .file-row');
    await page.expectPresent('.server-folder .file-row.is-selected', 'The clicked row is marked');
    await page.expectPresent(
      '.sidebar-servers button[aria-label="Disconnect from Build box"]',
      'The connected server has its Disconnect button',
    );
    await page.expectNone(
      '.server-folder .file-row [data-file-name=".git"]',
      'Hidden items stay unlisted',
    );
  },
};

const serverFile: Scene = {
  id: 'server-file',
  title: 'A file opened from a server',
  mustBeTrue: [
    'The file opens in a plane of its own beside the folder, which stays where it was.',
    'The plane’s title is the file’s name; its footer gives the kind and the size.',
    'The text reads as a file on this Mac does. Nothing offers to edit it, or to open it in an app.',
    'No message says the available commands could not be updated.',
  ],
  setup,
  focus: ['.preview-host', '.server-folder'],
  async steps(page) {
    await page.click(serverRow('Build box'));
    await page.waitFor('.server-folder .file-row', 5);
    await page.click('.server-folder .file-row [data-file-name="README.md"]');
    await page.key('Enter', 'Enter');
    await page.waitFor('.preview-host');
    await page.expectText('The static site this box serves.', 'The file’s text is shown');
    await page.expectPresent('.server-folder .file-row', 'The folder is still listed');
    await page.expectNone(
      '.preview-host button[aria-label="Open file in default app"]',
      'A server file offers no app on this Mac',
    );
  },
};

const notConnected: Scene = {
  id: 'server-not-connected',
  title: 'A server folder after Disconnect',
  mustBeTrue: [...serverState, 'Connect is the one button, with the server’s address above it.'],
  setup,
  variants: coverageVariants,
  focus: ['.server-folder'],
  async steps(page) {
    await page.click(serverRow('Build box'));
    await page.waitFor('.server-folder .file-row', 5);
    await page.click('.sidebar-servers button[aria-label="Disconnect from Build box"]');
    await page.waitFor('.server-folder .empty-actions button');
    await page.expectText(
      'Not connected to Build box',
      'The plane says the server is disconnected',
    );
  },
};

const unreachable: Scene = {
  id: 'server-unreachable',
  title: 'A server that can’t be reached',
  mustBeTrue: [
    ...serverState,
    'The detail names the address to check; Try Again is the one button.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['.server-folder'],
  async steps(page) {
    await page.click(serverRow('Archive'));
    await page.waitFor('.server-folder');
    await page.until(
      () => page.shows('Can’t reach Archive'),
      Boolean,
      'The plane says the server can’t be reached',
    );
  },
};

const hostKeyChanged: Scene = {
  id: 'server-host-key-changed',
  title: 'A server presenting a different host key',
  mustBeTrue: [
    ...serverState,
    'Nothing offers to connect anyway: the detail says how the key is cleared, outside Viewer.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['.server-folder'],
  async steps(page) {
    await page.click(serverRow('Staging'));
    await page.waitFor('.server-folder');
    await page.until(
      () => page.shows('Staging presents a different host key'),
      Boolean,
      'The plane says the host key changed',
    );
  },
};

const settingsPage: Scene = {
  id: 'settings-servers',
  title: 'Settings: Servers',
  mustBeTrue: [
    'Each saved server is one row: its name, then its address and state.',
    'An open server shows its fields at the shared Settings edge, then Connect and Remove Server….',
    'Save Changes waits for a change.',
  ],
  setup,
  covers: { commands: ['settings'] },
  async steps(page) {
    await page.settings('Servers');
    await page.waitFor('.settings-page details.settings-recipe', 3);
    await page.clickFirst('.settings-page details.settings-recipe > summary');
    await page.waitFor('details[open] input[aria-label="Host"]');
  },
};

const settingsNew: Scene = {
  id: 'settings-servers-new',
  title: 'Settings › Servers › a new server with a field to fix',
  mustBeTrue: [
    'The new server’s form follows the saved servers, under its own heading.',
    'The problem is said once, under the fields, in words about the field; the field is marked.',
    'Cancel and Add Server sit together under the fields.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['main.settings-page'],
  async steps(page) {
    await page.settings('Servers');
    await page.button('Add Server…', '.settings-page');
    await page.type('form[aria-label="New server"] input[aria-label="Name"]', 'Render farm');
    await page.type('form[aria-label="New server"] input[aria-label="Port"]', '70000');
    await page.type('form[aria-label="New server"] input[aria-label="Host"]', 'render.example.com');
    await page.button('Add Server', '.settings-page');
    await page.waitFor('.settings-page [role="alert"]');
    await page.scrollIntoView('.settings-page [role="alert"]');
  },
};

const trashed = 'robots.txt';
/** Opens the sample server's folder and asks to move one of its files to the server's Trash. */
async function askToTrash(page: ReviewPage): Promise<void> {
  await page.click(serverRow('Build box'));
  await page.waitFor('.server-folder .file-row', 5);
  await page.click(`.server-folder .file-row [data-file-name="${trashed}"]`);
  await page.palette('Move to Server Trash…');
  await page.waitFor('dialog[open].trash-confirmation');
}
async function moveToTrash(page: ReviewPage): Promise<void> {
  await askToTrash(page);
  await page.button('Move to Trash', 'dialog[open].trash-confirmation');
  await page.waitFor('.server-folder .server-moved');
  // the new listing comes a round trip after the line that says where the file went
  await page.gone(`.server-folder .file-row [data-file-name="${trashed}"]`);
}

const trashConfirm: Scene = {
  id: 'server-trash-confirm',
  title: 'Asking before a server file goes to the server’s Trash',
  mustBeTrue: [
    'The title names the server. The first line names the file and whose Trash it goes to.',
    'The second line says Viewer deletes nothing on a server and where to put items back.',
    'Cancel and Move to Trash are the two buttons; Move to Trash is the marked one.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['dialog[open].trash-confirmation'],
  async steps(page) {
    await askToTrash(page);
    await page.expectText(
      `“${trashed}” will be moved to the Trash of your account on Build box.`,
      'The dialog names the file and the server',
    );
  },
};

const trashMoved: Scene = {
  id: 'server-trash-moved',
  title: 'A server folder after one of its files went to the server’s Trash',
  mustBeTrue: [
    'A line under the path says the file is in the Trash on the server, with Undo at its end.',
    'The file is gone from the list; the other items are as they were.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['.server-folder'],
  async steps(page) {
    await moveToTrash(page);
    await page.expectText(
      `“${trashed}” is in the Trash on Build box.`,
      'The plane says where the file went',
    );
  },
};

const trashOperation: Scene = {
  id: 'server-trash-operation',
  title: 'File Operations after a server file went to the server’s Trash',
  mustBeTrue: [
    'File Operations lists the move as Move to Server Trash, with the server’s address in its path.',
    'Its button reads Undo Move to Server Trash.',
    'The plane still says the file is in the Trash on the server.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['.server-folder', '.operations-panel'],
  async steps(page) {
    await moveToTrash(page);
    await page.palette('File Operations');
    await page.waitFor('.operations-panel .operation');
    await page.expectText(
      'Undo Move to Server Trash',
      'File Operations offers the Undo of the move',
    );
  },
};

const trashUndone: Scene = {
  id: 'server-trash-undone',
  title: 'A server folder after a move to the server’s Trash was undone',
  mustBeTrue: [
    'The file is listed again in its folder.',
    'The line that said it was in the Trash is gone.',
    'File Operations still lists the move as done, and offers no Undo for it.',
  ],
  setup,
  focus: ['.server-folder', '.operations-panel'],
  async steps(page) {
    await moveToTrash(page);
    await page.button('Undo', '.server-folder .server-moved');
    await page.waitFor(`.server-folder .file-row [data-file-name="${trashed}"]`);
    await page.gone('.server-folder .server-moved');
    await page.palette('File Operations');
    await page.waitFor('.operations-panel .operation');
    await page.expectNone('.operations-panel .operation button', 'The move offers no second Undo');
  },
};

const trashList: Scene = {
  id: 'server-trash-list',
  title: 'What the server’s Trash holds',
  mustBeTrue: [
    'The title names the server. Each item shows its name, the folder it came from, when it was removed and its size.',
    'Put Back is at the end of each item’s line.',
    'The last line says items go back to their folder and that Viewer never empties a server’s Trash.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['dialog[open].server-trash-dialog'],
  async steps(page) {
    await moveToTrash(page);
    await page.palette('Server Trash…');
    await page.waitFor('dialog[open].server-trash-dialog .server-trash-items li', 1);
    await page.expectText('From /srv/site', 'The item says where it came from');
  },
};

const renamedFrom = 'robots.txt';
const renamedTo = 'robots-old.txt';
/** Opens the sample server's folder and asks to rename one of its files. */
async function askToRename(page: ReviewPage): Promise<void> {
  await page.click(serverRow('Build box'));
  await page.waitFor('.server-folder .file-row', 5);
  await page.click(`.server-folder .file-row [data-file-name="${renamedFrom}"]`);
  await page.palette('Rename…');
  await page.waitFor('dialog[open].name-dialog');
}

/** Renames the file through the dialog, then opens File Operations. */
async function renameOnServer(page: ReviewPage): Promise<void> {
  await askToRename(page);
  await page.type('dialog[open].name-dialog input', renamedTo);
  await page.button('Rename', 'dialog[open].name-dialog');
  await page.gone('dialog[open].name-dialog');
  await page.waitFor(`.server-folder .file-row.is-selected [data-file-name="${renamedTo}"]`);
  await page.expectNone(
    `.server-folder .file-row [data-file-name="${renamedFrom}"]`,
    'The earlier name is no longer listed',
  );
  await page.palette('File Operations');
  await page.waitFor('.operations-panel .operation');
}

const renameDialog: Scene = {
  id: 'server-rename',
  title: 'Renaming a file on a server',
  mustBeTrue: [
    'The title names the file and the server.',
    'The field holds the file’s name with the part before its extension selected.',
    'Cancel and Rename are the two buttons.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['dialog[open].name-dialog'],
  async steps(page) {
    await askToRename(page);
    await page.expectPresent(
      `dialog[open].name-dialog input[value="${renamedFrom}"]`,
      'The field holds the file’s own name',
    );
  },
};

const renamed: Scene = {
  id: 'server-renamed',
  title: 'A server folder after one of its files was renamed',
  mustBeTrue: [
    'The file is listed under its new name, still selected; its earlier name is gone.',
    'File Operations lists the rename with the server’s address in its path, and offers Undo Rename.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['.server-folder', '.operations-panel'],
  async steps(page) {
    await renameOnServer(page);
    await page.expectText('Undo Rename', 'File Operations offers the rename’s Undo');
  },
};

const renameUndone: Scene = {
  id: 'server-rename-undone',
  title: 'A server folder after a rename was undone',
  mustBeTrue: [
    'The file is listed under its earlier name; the name it had been given is gone.',
    'File Operations still lists the rename as done, and offers no Undo for it.',
  ],
  setup,
  focus: ['.server-folder', '.operations-panel'],
  async steps(page) {
    await renameOnServer(page);
    await page.button('Undo Rename', '.operations-panel');
    await page.waitFor(`.server-folder .file-row [data-file-name="${renamedFrom}"]`);
    await page.expectNone(
      `.server-folder .file-row [data-file-name="${renamedTo}"]`,
      'The name the file had been given is no longer listed',
    );
    await page.expectNone(
      '.operations-panel .operation button',
      'The rename offers no second Undo',
    );
  },
};

const duplicatedFrom = 'robots.txt';
const duplicatedTo = 'robots copy.txt';
/** Duplicates one file of the sample server's folder, then opens File Operations. */
async function duplicateOnServer(page: ReviewPage): Promise<void> {
  await page.click(serverRow('Build box'));
  await page.waitFor('.server-folder .file-row', 5);
  await page.click(`.server-folder .file-row [data-file-name="${duplicatedFrom}"]`);
  await page.palette('Duplicate');
  await page.waitFor(`.server-folder .file-row.is-selected [data-file-name="${duplicatedTo}"]`);
  await page.expectPresent(
    `.server-folder .file-row [data-file-name="${duplicatedFrom}"]`,
    'The original is still listed',
  );
  await page.palette('File Operations');
  await page.waitFor('.operations-panel .operation');
}

const duplicated: Scene = {
  id: 'server-duplicated',
  title: 'A server folder after one of its files was duplicated',
  mustBeTrue: [
    'The copy is listed beside its original, named “robots copy.txt”, and is the selected item.',
    'No other name appeared in the list: the copy was not listed while it was being written.',
    'File Operations lists the copy as Duplicate, with the server’s address in its path, and offers Undo Duplicate.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['.server-folder', '.operations-panel'],
  async steps(page) {
    await duplicateOnServer(page);
    await page.expectText('Undo Duplicate', 'File Operations offers the copy’s Undo');
    await page.expectNone(
      '.server-folder .file-row [data-file-name*="viewer-copy"]',
      'The hidden name the copy was written under is not listed',
    );
  },
};

const duplicateUndone: Scene = {
  id: 'server-duplicate-undone',
  title: 'A server folder after a copy was undone',
  mustBeTrue: [
    'The copy is gone from the list; its original is still there.',
    'File Operations still lists the Duplicate as done, and offers no Undo for it.',
  ],
  setup,
  focus: ['.server-folder', '.operations-panel'],
  async steps(page) {
    await duplicateOnServer(page);
    await page.button('Undo Duplicate', '.operations-panel');
    await page.gone(`.server-folder .file-row [data-file-name="${duplicatedTo}"]`);
    await page.expectPresent(
      `.server-folder .file-row [data-file-name="${duplicatedFrom}"]`,
      'The original is still listed',
    );
    await page.expectNone('.operations-panel .operation button', 'The copy offers no second Undo');
    // where the copy went is checked, then closed: the picture is of the folder
    await page.palette('Server Trash…');
    await page.waitFor('dialog[open].server-trash-dialog .server-trash-items li', 1);
    await page.expectText(duplicatedTo, 'The Trash on the server lists the copy');
    await page.button('Done', 'dialog[open].server-trash-dialog');
    await page.gone('dialog[open].server-trash-dialog');
  },
};

/** Opens the sample server's folder and searches it and its subfolders for `text`. */
async function searchServer(page: ReviewPage, text: string): Promise<void> {
  await page.click(serverRow('Build box'));
  await page.waitFor('.server-folder .file-row', 5);
  await page.palette('Search This Folder…');
  await page.waitFor('.server-folder input[aria-label="Find files"]');
  await page.button('Subfolders', '.server-folder');
  await page.type('.server-folder input[aria-label="Find files"]', text);
}

const searchFound: Scene = {
  id: 'server-search',
  title: 'A search of a server folder and its subfolders',
  mustBeTrue: [
    'The search row is a folder’s on this Mac: the field, Subfolders turned on, and Close.',
    'Each match is a row of the list; after its name, muted, the folder it is in below this one.',
    'The line under the field reads Names · Including subfolders · Search finished.',
    'The release’s index.html is listed once: the search did not go through the link current.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['.server-folder'],
  async steps(page) {
    await searchServer(page, 'index');
    await page.waitFor('.server-folder .file-row [data-file-name="index.html"]', 2);
    await page.until(() => page.shows('Search finished'), Boolean, 'The search says it finished');
    await page.expectText('releases/2026-11-27', 'A match says which folder it is in');
  },
};

const searchNone: Scene = {
  id: 'server-search-none',
  title: 'A search of a server folder that found nothing',
  mustBeTrue: [
    'The plane says No matching files, then Try a different name.',
    'The line under the field says the search finished; opened, it says how many items and folders were checked.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['.server-folder'],
  async steps(page) {
    await searchServer(page, 'invoice');
    await page.until(() => page.shows('No matching files'), Boolean, 'The plane says so');
    await page.clickFirst('.server-folder .search-coverage summary');
    await page.until(() => page.shows('folders.'), Boolean, 'The search says what it checked');
  },
};

/** Opens a terminal plane on the Build box's site folder from that folder's plane. */
async function terminalOnServer(page: ReviewPage): Promise<void> {
  await page.click(serverRow('Build box'));
  await page.waitFor('.server-folder .file-row', 5);
  await page.palette('Open Terminal Plane');
  await page.waitFor('.server-terminal .terminal-plane');
  await page.expectText('user@build-box:/srv/site$', 'The shell’s prompt is in the site folder');
}

const serverTerminal: Scene = {
  id: 'server-terminal',
  title: 'A terminal opened from a folder on a server',
  mustBeTrue: [
    'The terminal opens in a plane of its own beside the folder, which stays where it was.',
    'Its title names the server, then the folder: “Terminal on Build box · site”.',
    'The shell’s prompt is in /srv/site on the server, and nothing above it says the folder was missing.',
    'No Start panel and no button stand under the terminal.',
  ],
  setup,
  focus: ['.server-terminal', '.server-folder'],
  async steps(page) {
    await terminalOnServer(page);
    await page.expectText('Terminal on Build box · site', 'The plane’s title names the server');
    await page.expectNone('.stopped-terminal', 'The shell started at once');
    await page.expectNone('.server-terminal-ended', 'Nothing offers to connect again');
  },
};

const serverTerminalRestored: Scene = {
  id: 'server-terminal-restored',
  title: 'A terminal on a server, reopened',
  mustBeTrue: [
    'The plane shows a Start panel, not a terminal: “Terminal on Build box”, the server folder as al@build-box:/srv/site, and one Start Terminal button.',
    'Its title names the server, then the folder.',
    'The sidebar shows Build box as not connected: reopening the workspace connected nothing.',
  ],
  setup: { ...setup, serverTerminal: true },
  focus: ['.stopped-terminal', '.sidebar-servers'],
  async steps(page) {
    await page.expectText('Terminal on Build box', 'The panel names the server');
    await page.expectText('al@build-box:/srv/site', 'The panel names the folder');
    await page.expectPresent('.stopped-terminal button', 'The panel offers its one button');
    await page.expectNone('.terminal-plane', 'No shell started by itself');
    await page.expectNone(
      '.sidebar-servers button[aria-label="Disconnect from Build box"]',
      'The server was not connected at launch',
    );
  },
};

const serverTerminalEnded: Scene = {
  id: 'server-terminal-ended',
  title: 'A terminal on a server after Disconnect',
  mustBeTrue: [
    'The terminal’s last line says “The connection to Build box ended.”',
    'Under the terminal stands one button, “Connect to Build box”, and nothing else.',
    'What the shell printed before is still there to read.',
  ],
  setup,
  focus: ['.server-terminal'],
  async steps(page) {
    await terminalOnServer(page);
    await page.click('.sidebar-servers button[aria-label="Disconnect from Build box"]');
    await page.waitFor('.server-terminal-ended button');
    await page.expectText('The connection to Build box ended.', 'The terminal says why it ended');
    await page.expectText('Connect to Build box', 'One button connects again');
  },
};

const replacedName = 'index.html';
const replaceDialog = 'dialog[open][aria-label="Replace existing item?" i]';
/** Renames a file of the sample server's folder to the name another file has there. */
async function renameOntoTaken(page: ReviewPage): Promise<void> {
  await askToRename(page);
  await page.type('dialog[open].name-dialog input', replacedName);
  await page.button('Rename', 'dialog[open].name-dialog');
  await page.gone('dialog[open].name-dialog');
  // the job stops at its prompt, and File Operations opens to ask
  await page.waitFor('.operations-panel .collision-actions');
}

const replaceAsked: Scene = {
  id: 'server-replace-asked',
  title: 'Renaming a server file to the name another file has there',
  mustBeTrue: [
    'File Operations asks about “index.html”, which already exists, with Skip, Keep Both and Replace.',
    'The prompt says Replace moves the existing item to the Trash of the account on the server first.',
    'The question names “index.html” and says it may stay beside its name when that Trash can’t take it.',
    'Both files are still listed under their own names in the server folder.',
  ],
  setup,
  focus: ['.operations-panel', replaceDialog],
  async steps(page) {
    await renameOntoTaken(page);
    // the rename waits for its answer: it is cancelled before Quit can ask about it
    page.afterCapture.push(async () => {
      await page.evaluate(
        pageCall(async () => {
          for (const job of await window.viewer.jobs())
            if (job.status === 'collision') await window.viewer.cancelJob(job.id);
        }),
      );
      await page.until(
        () => page.evaluate(pageCall(() => window.viewer.jobs())),
        (jobs) => !jobs.some(({ status }) => status === 'collision'),
        'Rename onto a taken name cancelled',
      );
    });
    await page.expectText(
      'Replace moves the existing item to the Trash of your account on the server first.',
      'The prompt names the server’s Trash',
    );
    await page.expectPresent(
      `.server-folder .file-row [data-file-name="${renamedFrom}"]`,
      'The file keeps its name while the job waits',
    );
    await page.button('Replace', '.operations-panel .collision-actions');
    await page.waitFor(replaceDialog);
  },
};

const replaced: Scene = {
  id: 'server-replaced',
  title: 'A server folder after a file replaced another through the server’s Trash',
  mustBeTrue: [
    'The renamed file is listed as “index.html”, selected; “robots.txt” is gone.',
    'Server Trash… lists the earlier “index.html”, from /srv/site.',
    'File Operations lists the rename and offers Undo Rename, which puts both files back.',
  ],
  setup,
  focus: ['.server-folder', 'dialog[open].server-trash-dialog'],
  async steps(page) {
    await renameOntoTaken(page);
    await page.button('Replace', '.operations-panel .collision-actions');
    await page.button('Replace', replaceDialog);
    await page.gone(replaceDialog);
    await page.waitFor(`.server-folder .file-row.is-selected [data-file-name="${replacedName}"]`);
    await page.expectNone(
      `.server-folder .file-row [data-file-name="${renamedFrom}"]`,
      'The renamed file’s earlier name is no longer listed',
    );
    // File Operations opened itself for the prompt and closed once it was answered
    await page.gone('.operations-panel');
    await page.palette('File Operations');
    await page.waitFor('.operations-panel .operation');
    await page.expectText('Undo Rename', 'File Operations offers the Undo of both');
    await page.palette('Server Trash…');
    await page.waitFor('dialog[open].server-trash-dialog .server-trash-items li', 1);
    await page.expectText('From /srv/site', 'The replaced file says where it came from');
  },
};

const duplicatedFolder = 'releases';
const duplicatedFolderTo = 'releases copy';
const folderDuplicated: Scene = {
  id: 'server-folder-duplicated',
  title: 'A server folder after one of its folders was duplicated with what it holds',
  mustBeTrue: [
    'The copy is listed beside its original as a folder, named “releases copy”, and is the selected item.',
    'No other name appeared in the list: the copy was not listed while it was being made.',
    'File Operations lists the copy as Duplicate, with the server’s address in its path, and offers Undo Duplicate.',
  ],
  setup,
  focus: ['.server-folder', '.operations-panel'],
  async steps(page) {
    await page.click(serverRow('Build box'));
    await page.waitFor('.server-folder .file-row', 5);
    await page.click(`.server-folder .file-row [data-file-name="${duplicatedFolder}"]`);
    await page.palette('Duplicate');
    await page.waitFor(
      `.server-folder .file-row.is-selected [data-file-name="${duplicatedFolderTo}"]`,
    );
    await page.expectPresent(
      `.server-folder .file-row [data-file-name="${duplicatedFolder}"]`,
      'The original is still listed',
    );
    await page.expectNone(
      '.server-folder .file-row [data-file-name*="viewer-copy"]',
      'The hidden name the copy was made under is not listed',
    );
    await page.palette('File Operations');
    await page.waitFor('.operations-panel .operation');
    await page.expectText('Undo Duplicate', 'File Operations offers the copy’s Undo');
  },
};

const pictures: Scene = {
  id: 'server-grid-thumbnails',
  title: 'A server folder’s pictures in the Grid',
  mustBeTrue: [
    'The folder shows as tiles, laid out as a folder on this Mac in its Grid.',
    'Each of the three PNG pictures shows its thumbnail, whole and not stretched; the SVG and the style sheet show their icons.',
    'Each tile gives its name, then its size, under it.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['.server-folder'],
  async steps(page) {
    await page.click(serverRow('Build box'));
    await page.waitFor('.server-folder .file-row', 5);
    await page.click('.server-folder .file-row [data-file-name="assets"]');
    await page.key('Enter', 'Enter');
    await page.waitFor('.server-folder .file-row [data-file-name="hero.png"]');
    await page.palette('Grid View');
    await page.waitFor('.server-folder .file-tile .tile-preview img', 3);
    await page.expectPresent(
      '.plane-view-button[title="View as grid"]',
      'The plane’s header names the Grid as its view',
    );
    await page.expectPresent(
      '.server-folder .file-tile [data-file-name="site.css"]',
      'The style sheet has a tile of its own',
    );
  },
};

const followedName = 'SITE.md';
const previewRenamed: Scene = {
  id: 'server-preview-renamed',
  title: 'A server file’s preview after the file was renamed',
  mustBeTrue: [
    'The preview plane’s title is the file’s new name, and the plane still shows the file’s text.',
    'The folder lists the file under its new name only.',
    'Nothing says the file is gone or could not be read.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['.preview-host', '.server-folder'],
  async steps(page) {
    await page.click(serverRow('Build box'));
    await page.waitFor('.server-folder .file-row', 5);
    await page.click('.server-folder .file-row [data-file-name="README.md"]');
    await page.key('Enter', 'Enter');
    await page.waitFor('.preview-host');
    await page.expectText('The static site this box serves.', 'The file’s text is shown');
    // back to the folder, which the preview's plane covers: the preview stays open behind
    await page.palette('Previous View');
    await page.settle(600);
    await page.click('.server-folder .file-row [data-file-name="README.md"]');
    await page.palette('Rename…');
    await page.waitFor('dialog[open].name-dialog');
    await page.type('dialog[open].name-dialog input', followedName);
    await page.button('Rename', 'dialog[open].name-dialog');
    await page.gone('dialog[open].name-dialog');
    await page.waitFor(`.server-folder .file-row [data-file-name="${followedName}"]`);
    await page.waitFor(`.plane-title[data-file-name="${followedName}"]`);
    await page.palette('Next View');
    await page.settle(600);
    await page.expectText(
      'The static site this box serves.',
      'The preview still shows the file’s text',
    );
    await page.expectNone(
      '.server-folder .file-row [data-file-name="README.md"]',
      'The earlier name is no longer listed',
    );
  },
};

/**
 * Connect to Server with `address` typed. The review's stand-in for the WebDAV mount helper
 * (tools/review/main.ts) mounts nothing: it answers that files.example.com/team is mounted at the
 * sample Projects folder, and that every other server cannot be reached.
 */
async function connectTo(page: ReviewPage, address: string, submit: boolean): Promise<void> {
  await page.palette('Connect to Server…');
  await page.waitFor('dialog[open].name-dialog');
  await page.type('dialog[open].name-dialog input', address);
  if (submit) await page.button('Connect', 'dialog[open].name-dialog');
}

const webdavAddress: Scene = {
  id: 'server-webdav-address',
  title: 'Connect to Server with a WebDAV address',
  mustBeTrue: [
    'The title is Connect to Server; the field, labelled Server address, holds the https:// address.',
    'Cancel and Connect are the two buttons. Nothing has been sent yet.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['dialog[open].name-dialog'],
  async steps(page) {
    await connectTo(page, 'https://files.example.com/team', false);
    await page.expectPresent(
      'dialog[open].name-dialog input[value="https://files.example.com/team"]',
      'The field holds the address',
    );
  },
};

const webdavInsecure: Scene = {
  id: 'server-webdav-http',
  title: 'Connect to Server refusing an http:// WebDAV address',
  mustBeTrue: [
    'The dialog stays open with the address as typed, so it can be corrected.',
    'One sentence under the field says Viewer mounts WebDAV only over https://, and why: the password and the files would cross the network unencrypted.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['dialog[open].name-dialog'],
  async steps(page) {
    await connectTo(page, 'http://files.example.com/team', true);
    await page.waitFor('dialog[open].name-dialog [role="alert"]');
    await page.expectText('unencrypted', 'The refusal says why');
  },
};

const webdavUnreachable: Scene = {
  id: 'server-webdav-unreachable',
  title: 'Connect to Server after a WebDAV server could not be reached',
  mustBeTrue: [
    'The dialog stays open with the address as typed.',
    'One sentence under the field names the server and says it could not be reached, then what to check. No error number and nothing from the server is shown.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['dialog[open].name-dialog'],
  async steps(page) {
    await connectTo(page, 'https://files.example.net/team', true);
    await page.waitFor('dialog[open].name-dialog [role="alert"]');
    await page.expectText('Can’t reach files.example.net', 'The failure names the server');
  },
};

const webdavMounted: Scene = {
  id: 'server-webdav-opened',
  title: 'A WebDAV folder opened after Connect to Server',
  mustBeTrue: [
    'The dialog has closed, and the files plane that was active shows the mounted folder.',
    'The folder reads as any folder on this Mac: its columns, its commands, Move to Trash among them.',
    'This capture stands in a local folder for the mounted volume: the path bar shows its path, not a volume on a server.',
  ],
  setup,
  focus: [planeInView],
  async steps(page) {
    await connectTo(page, 'https://files.example.com/team', true);
    await page.gone('dialog[open].name-dialog');
    await page.waitFor(
      `[data-file-path^=${JSON.stringify(page.path(sampleFolders.projects) + '/')}]`,
    );
  },
};

/**
 * A folder of this Mac and the sample server's folder as a pair: View Side by Side pairs the planes
 * it shows, and the new plane goes to the server.
 */
async function pairWithServer(page: ReviewPage, folder: string): Promise<void> {
  await page.select(page.path(folder, sampleFiles.text));
  await page.palette('View Side by Side');
  // each plane has a sidebar of its own: the second is the new plane's
  await page.clickNth(serverRow('Build box'), 1);
  await page.waitFor('.server-folder .file-row', 5);
}
/** Copies the sample server's robots.txt to the folder of this Mac in the pair. */
async function downloadFromServer(page: ReviewPage, folder: string): Promise<void> {
  await page.click(`.server-folder .file-row [data-file-name="${duplicatedFrom}"]`);
  await page.palette(`Copy to ${path.basename(folder)}`);
  await page.palette('File Operations');
  await page.waitFor('.operations-panel .operation-places');
}

const downloaded: Scene = {
  id: 'server-downloaded',
  title: 'A file copied from a server to a folder of this Mac',
  mustBeTrue: [
    'File Operations lists the copy as Copy, naming the file by the server’s address and the folder of this Mac it went to.',
    'It counts 1 of 1 item and the bytes transferred, and offers Undo Copy.',
    'The folder of this Mac lists “robots.txt”; the server folder still lists it too.',
    'No hidden name the copy was written under is listed in either plane.',
  ],
  // the copy stays in its folder: each capture brings it to a folder of its own
  setup: {
    ...setup,
    folder: transferSamples.downloaded(standardVariants[0]!.id),
    folderFor: (variant) => transferSamples.downloaded(variant.id),
  },
  focus: ['.operations-panel', '.server-folder'],
  async steps(page, variant) {
    const folder = transferSamples.downloaded(variant.id);
    await pairWithServer(page, folder);
    await downloadFromServer(page, folder);
    await page.expectText('al@build-box:/srv/site/robots.txt', 'The source is named by the server');
    await page.expectText('Undo Copy', 'File Operations offers the copy’s Undo');
    await page.waitFor(page.row(page.path(folder, duplicatedFrom)));
    await page.expectNone(
      '.file-row [data-file-name*="viewer-transfer"]',
      'The private folder the copy was made in is not listed',
    );
  },
};

const uploaded: Scene = {
  id: 'server-uploaded',
  title: 'A file of this Mac copied to a folder on a server',
  mustBeTrue: [
    'The server folder lists “Notes.txt”; the folder of this Mac still lists it too.',
    'File Operations lists the copy as Copy, from the file of this Mac to al@build-box:/srv/site.',
    'It counts 1 of 1 item and the bytes transferred, and offers Undo Copy.',
    'No hidden name the copy was written under is listed in the server folder.',
  ],
  setup: { ...setup, folder: transferSamples.uploaded },
  focus: ['.server-folder', '.operations-panel'],
  async steps(page) {
    await pairWithServer(page, transferSamples.uploaded);
    await page.select(page.path(transferSamples.uploaded, sampleFiles.text));
    await page.palette('Copy to site');
    await page.waitFor(`.server-folder .file-row [data-file-name="${sampleFiles.text}"]`);
    await page.expectNone(
      '.server-folder .file-row [data-file-name*="viewer-copy"]',
      'The hidden name the copy was written under is not listed',
    );
    await page.palette('File Operations');
    await page.waitFor('.operations-panel .operation-places');
    await page.expectText('al@build-box:/srv/site', 'The destination is named by the server');
    await page.expectText('Undo Copy', 'File Operations offers the copy’s Undo');
  },
};

const transferCollision: Scene = {
  id: 'server-transfer-collision',
  title: 'Copying a file from a server to a folder of this Mac that has one of its name',
  mustBeTrue: [
    'File Operations asks about “robots.txt”, which already exists in the folder of this Mac, with Skip, Keep Both and Replace.',
    'The job names the server’s file and the folder of this Mac it goes to.',
    'The folder of this Mac still lists its own “robots.txt” while the job waits.',
  ],
  setup: { ...setup, folder: transferSamples.taken },
  focus: ['.operations-panel'],
  async steps(page) {
    await pairWithServer(page, transferSamples.taken);
    await page.click(`.server-folder .file-row [data-file-name="${duplicatedFrom}"]`);
    await page.palette(`Copy to ${path.basename(transferSamples.taken)}`);
    await page.waitFor('.operations-panel .collision-actions');
    // the copy waits for its answer: it is cancelled before Quit can ask about it
    page.afterCapture.push(async () => {
      await page.evaluate(
        pageCall(async () => {
          for (const job of await window.viewer.jobs())
            if (job.status === 'collision') await window.viewer.cancelJob(job.id);
        }),
      );
      await page.until(
        () => page.evaluate(pageCall(() => window.viewer.jobs())),
        (jobs) => !jobs.some(({ status }) => status === 'collision'),
        'Copy onto a taken name cancelled',
      );
    });
    await page.expectText('al@build-box:/srv/site/robots.txt', 'The source is named by the server');
  },
};

/** Opens a file of the server's `releases` folder in a preview plane beside the folder. */
async function openRelease(page: ReviewPage, name: string): Promise<void> {
  await page.click(serverRow('Build box'));
  await page.waitFor('.server-folder .file-row', 5);
  await page.click('.server-folder .file-row [data-file-name="releases"]');
  await page.key('Enter', 'Enter');
  await page.waitFor(`.server-folder .file-row [data-file-name="${name}"]`);
  await page.click(`.server-folder .file-row [data-file-name="${name}"]`);
  await page.key('Enter', 'Enter');
  await page.waitFor('.preview-host');
}

const largePDF: Scene = {
  id: 'server-pdf-ranges',
  title: 'A PDF over 64 MB on a server, read in the ranges its pages need',
  mustBeTrue: [
    'The PDF’s one page shows “Release notes, 27 November 2026” and a line under it.',
    'The plane gives the PDF’s name, and nothing says it is too large to preview.',
    'Nothing says the file is copied to this Mac.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['.preview-host', '.server-folder'],
  async steps(page) {
    await openRelease(page, 'release-notes.pdf');
    // the page's text is laid over it once it is painted: its canvas is there before
    await page.waitFor('.pdf-viewer .textLayer span', 1, 30000);
    await page.expectText('Release notes, 27 November 2026', 'The page is painted');
    await page.expectNone('.server-copy', 'Nothing of the PDF is copied');
    await page.settle(800);
  },
};

const copiedArchive: Scene = {
  id: 'server-archive-copied',
  title: 'An archive on a server, read from its copy on this Mac',
  mustBeTrue: [
    'The archive’s files are listed: README.txt, index.html, robots.txt, and intro.mov in its folder “media”.',
    'The film is marked “Over 32 MB”, and the three small files give their sizes.',
    'Nothing names a folder on this Mac, and no copy progress is left on the plane.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['.preview-host', '.server-folder'],
  async steps(page) {
    await openRelease(page, '2026-11-27.zip');
    await page.waitFor('.archive-row', 4, 60000);
    await page.expectText('README.txt', 'The archive’s first file is listed');
    await page.gone('.server-copy');
    await page.expectNone('.server-copy', 'The copy is finished');
  },
};

const serverItem = (name: string) => `.server-folder .file-row [data-file-name="${name}"]`;
// the plane of this Mac in a pair with the server's
const macPlane = '.folder-explorer:not(.server-folder)';

const pastedFromServer: Scene = {
  id: 'server-paste-downloaded',
  title: 'A file copied on a server and pasted into a folder of this Mac',
  mustBeTrue: [
    'The folder of this Mac lists “robots.txt”; the server folder still lists it too.',
    'File Operations lists one Copy, naming the file by the server’s address and the folder of this Mac it went to, and offers Undo Copy.',
    'No hidden name the copy was written under is listed in either plane.',
  ],
  // the paste stays in its folder: each capture pastes into a folder of its own. Copy gives the
  // system pasteboard the item's server address, in place of what the reviewing Mac had there.
  setup: {
    ...setup,
    folder: transferSamples.pasted(standardVariants[0]!.id),
    folderFor: (variant) => transferSamples.pasted(variant.id),
  },
  focus: ['.operations-panel', '.server-folder'],
  async steps(page, variant) {
    const folder = transferSamples.pasted(variant.id);
    await pairWithServer(page, folder);
    await page.click(serverItem(duplicatedFrom));
    await page.palette('Copy');
    await page.select(page.path(folder, sampleFiles.text));
    await page.palette('Paste Here');
    await page.waitFor(page.row(page.path(folder, duplicatedFrom)));
    await page.expectPresent(serverItem(duplicatedFrom), 'The server keeps its file');
    await page.palette('File Operations');
    await page.waitFor('.operations-panel .operation-places');
    await page.expectText('al@build-box:/srv/site/robots.txt', 'The source is named by the server');
    await page.expectText('Undo Copy', 'File Operations offers the copy’s Undo');
    await page.expectNone(
      '.file-row [data-file-name*="viewer-transfer"]',
      'The private folder the copy was made in is not listed',
    );
  },
};

const pastedToServer: Scene = {
  id: 'server-paste-uploaded',
  title: 'A file of this Mac copied and pasted into a folder on a server',
  mustBeTrue: [
    'The server folder lists “Notes.txt”; the folder of this Mac still lists it too.',
    'File Operations lists one Copy, from the file of this Mac to al@build-box:/srv/site, and offers Undo Copy.',
    'No hidden name the copy was written under is listed in the server folder.',
  ],
  // Copy puts the file on the system pasteboard, in place of what the reviewing Mac had there
  setup: { ...setup, folder: transferSamples.uploaded },
  focus: ['.server-folder', '.operations-panel'],
  async steps(page) {
    await pairWithServer(page, transferSamples.uploaded);
    await page.select(page.path(transferSamples.uploaded, sampleFiles.text));
    await page.palette('Copy');
    await page.click(serverItem(duplicatedFrom));
    await page.palette('Paste Here');
    await page.waitFor(serverItem(sampleFiles.text));
    await page.expectNone(
      '.server-folder .file-row [data-file-name*="viewer-copy"]',
      'The hidden name the copy was written under is not listed',
    );
    await page.palette('File Operations');
    await page.waitFor('.operations-panel .operation-places');
    await page.expectText('al@build-box:/srv/site', 'The destination is named by the server');
    await page.expectText('Undo Copy', 'File Operations offers the copy’s Undo');
  },
};

/**
 * A drag dropped on `target`, sent as the page's own drag events: the review cannot move the
 * pointer through a drag. A server row starts its drag as the pointer's does, with its token, and
 * files of this Mac come as Viewer's own drag of them. Neither shows a cursor in the picture.
 */
async function dropOnto(
  page: ReviewPage,
  target: string,
  from: { server: string } | { files: string[] },
): Promise<void> {
  const server = 'server' in from ? from.server : null;
  await page.waitFor(target);
  if (server) await page.waitFor(server);
  await page.evaluate(
    pageCall(
      async (target: string, server: string | null, files: string[] | null) => {
        const data = new DataTransfer();
        const send = (element: Element, type: string) =>
          element.dispatchEvent(
            new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }),
          );
        const source = server
          ? document.querySelector(server)!.closest('.file-row, .file-tile')
          : null;
        if (source) send(source, 'dragstart');
        else data.setData('application/x-viewer-files', JSON.stringify(files));
        // the desktop holds the dragged item before the pointer could reach the other plane
        await new Promise((resolve) => setTimeout(resolve, 200));
        const to = document.querySelector(target)!;
        for (const type of ['dragenter', 'dragover', 'drop']) send(to, type);
        if (source) send(source, 'dragend');
      },
      target,
      server,
      'files' in from ? from.files : null,
    ),
  );
  await page.settle();
}

const droppedOnMac: Scene = {
  id: 'server-dropped-on-mac',
  title: 'A file dragged from a server onto a folder of this Mac',
  mustBeTrue: [
    'The folder of this Mac lists “robots.txt”; the server folder still lists it too: a drag from a server copies.',
    'File Operations lists one Copy, naming the file by the server’s address and the folder of this Mac it went to.',
  ],
  // the copy stays in its folder: each capture drops into a folder of its own
  setup: {
    ...setup,
    folder: transferSamples.dropped(standardVariants[0]!.id),
    folderFor: (variant) => transferSamples.dropped(variant.id),
  },
  focus: ['.operations-panel', macPlane],
  async steps(page, variant) {
    const folder = transferSamples.dropped(variant.id);
    await pairWithServer(page, folder);
    await dropOnto(page, macPlane, { server: serverItem(duplicatedFrom) });
    await page.waitFor(page.row(page.path(folder, duplicatedFrom)));
    await page.expectPresent(serverItem(duplicatedFrom), 'The server keeps its file');
    await page.palette('File Operations');
    await page.waitFor('.operations-panel .operation-places');
    await page.expectText('al@build-box:/srv/site/robots.txt', 'The source is named by the server');
  },
};

const droppedOnServer: Scene = {
  id: 'server-dropped-from-mac',
  title: 'A file of this Mac dropped on a folder on a server',
  mustBeTrue: [
    'File Operations lists one Copy, from the file of this Mac to al@build-box:/srv/site/releases.',
    'The folder of this Mac still lists “Notes.txt”: a drop on a server copies.',
  ],
  setup: { ...setup, folder: transferSamples.uploaded },
  focus: ['.operations-panel', '.server-folder'],
  async steps(page) {
    await pairWithServer(page, transferSamples.uploaded);
    await dropOnto(page, serverItem('releases'), {
      files: [page.path(transferSamples.uploaded, sampleFiles.text)],
    });
    await page.palette('File Operations');
    await page.waitFor('.operations-panel .operation-places');
    await page.expectText('al@build-box:/srv/site/releases', 'The folder is named by the server');
    await page.expectPresent(
      page.row(page.path(transferSamples.uploaded, sampleFiles.text)),
      'This Mac keeps its file',
    );
  },
};

const droppedWithinServer: Scene = {
  id: 'server-dropped-within',
  title: 'A file dragged onto a folder of its own server',
  mustBeTrue: [
    '“robots.txt” is no longer listed in the server folder: a drag within one server moves.',
    'File Operations lists one Move, from al@build-box:/srv/site/robots.txt to the folder “releases”, and offers its Undo.',
  ],
  setup,
  focus: ['.server-folder', '.operations-panel'],
  async steps(page) {
    await page.click(serverRow('Build box'));
    await page.waitFor('.server-folder .file-row', 5);
    await dropOnto(page, serverItem('releases'), { server: serverItem(duplicatedFrom) });
    await page.gone(serverItem(duplicatedFrom));
    await page.palette('File Operations');
    await page.waitFor('.operations-panel .operation-places');
    await page.expectText('al@build-box:/srv/site/robots.txt', 'The source is named by the server');
  },
};

/**
 * Starts a drag of each item and keeps what it shows under the pointer on the page: the app takes
 * its label away as soon as the drag has its picture.
 */
async function keepDragLabels(page: ReviewPage, items: readonly string[]): Promise<void> {
  await page.evaluate(
    pageCall(
      (items: string[]) => {
        const kept = document.querySelectorAll('[data-kept-label]').length;
        let top = 200 + kept * 56;
        const original = DataTransfer.prototype.setDragImage;
        DataTransfer.prototype.setDragImage = (label) => {
          const copy = label.cloneNode(true) as HTMLElement;
          Object.assign(copy.style, { top: top + 'px', left: '45%', zIndex: '1000' });
          copy.dataset.keptLabel = '';
          document.body.append(copy);
          top += 56;
        };
        for (const item of items) {
          const row = document.querySelector(item)!.closest('.file-row')!;
          const dataTransfer = new DataTransfer();
          for (const type of ['dragstart', 'dragend'])
            row.dispatchEvent(
              new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }),
            );
        }
        DataTransfer.prototype.setDragImage = original;
      },
      [...items],
    ),
  );
}

const longServerName = 'Quarterly engineering review of the assembly for the final version.txt';
const dragLabels: Scene = {
  id: 'server-drag-label',
  title: 'What a dragged server item shows under the pointer',
  mustBeTrue: [
    'Each label is the item’s icon and its name, never smaller than the names in the list and never too small to read.',
    'The long name loses its middle and keeps its extension.',
    'A real drag shows one label, beside the pointer; here three are kept on the page.',
  ],
  setup,
  focus: ['.drag-label'],
  async steps(page) {
    await askToRename(page);
    await page.type('dialog[open].name-dialog input', longServerName);
    await page.button('Rename', 'dialog[open].name-dialog');
    await page.gone('dialog[open].name-dialog');
    await page.waitFor(serverItem(longServerName));
    await keepDragLabels(page, [
      serverItem('releases'),
      serverItem('deploy.sh'),
      serverItem(longServerName),
    ]);
    await page.waitFor('[data-kept-label]', 3);
    await page.expectPresent(
      '[data-kept-label] .file-name-label[title]',
      'The long name is cut in the middle',
    );
    await page.expectNone(
      '.drag-label:not([data-kept-label])',
      'The app has taken its own labels off the page',
    );
  },
};

export const servers: ReviewArea = {
  id: 'servers',
  title: 'Servers',
  scenes: [
    serverFolder,
    serverFile,
    notConnected,
    unreachable,
    hostKeyChanged,
    settingsPage,
    settingsNew,
    trashConfirm,
    trashMoved,
    trashOperation,
    trashUndone,
    trashList,
    renameDialog,
    renamed,
    renameUndone,
    duplicated,
    duplicateUndone,
    searchFound,
    searchNone,
    serverTerminal,
    serverTerminalRestored,
    serverTerminalEnded,
    folderDuplicated,
    replaceAsked,
    replaced,
    pictures,
    previewRenamed,
    webdavAddress,
    webdavInsecure,
    webdavUnreachable,
    webdavMounted,
    downloaded,
    uploaded,
    transferCollision,
    largePDF,
    copiedArchive,
    pastedFromServer,
    pastedToServer,
    droppedOnMac,
    droppedOnServer,
    droppedWithinServer,
    dragLabels,
  ],
};

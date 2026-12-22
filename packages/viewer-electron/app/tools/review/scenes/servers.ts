/**
 * Folders on SSH servers (ADR 0023), as the build that connects to servers shows them. The scenes
 * run against a stand-in for ssh that serves a sample folder: no server and no network.
 */
import { pageCall } from '@tests/native/runtime/page-function';
import path from 'node:path';
import { planeInView } from '@tools/review/checks';
import { sampleFiles, sampleFolders, transferSamples } from '@tools/review/samples';
import type { ReviewPage } from '@tools/review/page';
import type { ReviewArea, Scene, SceneSetup } from '@tools/review/types';
import { coverageVariants, standardVariants } from '@tools/review/variants';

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

const serverItem = (name: string) => `.server-folder .file-row [data-file-name="${name}"]`;
/** Opens the selected item as **⌘↓** does. */
const openSelected = (page: ReviewPage) => page.key('ArrowDown', 'ArrowDown', 4);

const serverFolder: Scene = {
  id: 'server-folder',
  title: 'A folder on a server',
  mustBeTrue: [
    'The sidebar lists the saved servers under Servers; the connected one has a filled dot and a Disconnect button.',
    'The path bar starts at the server’s name and ends at this folder.',
    'The rows, the headings and the line below that counts the items are those of a folder on this Mac.',
    'Folders come first. A link shows its mark; a link that leads nowhere shows a warning.',
    'Hidden items are not listed.',
  ],
  setup,
  variants: coverageVariants,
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
    await openSelected(page);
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
    'The detail names the address to check; Try Again leads, and Server Settings… opens it to edit.',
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

const serverMenu: Scene = {
  id: 'server-menu',
  title: 'A right-click on a server in the sidebar',
  mustBeTrue: [
    'The menu names the server: Connect to Archive, Remove Archive…, and Server Settings….',
    'It opens at the pointer, whole, over the plane.',
  ],
  setup,
  focus: ['.context-menu', '.sidebar-servers'],
  async steps(page) {
    await page.menu(serverRow('Archive'));
    await page.expectText('Remove Archive…', 'The menu can remove the server');
    await page.expectInsideWindow('.context-menu', 8, 'The menu is whole');
  },
};

const serverFileMenu: Scene = {
  id: 'server-file-menu',
  title: 'A right-click on a file in a server’s folder',
  mustBeTrue: [
    'The file under the pointer is selected, and the menu opens beside it, whole.',
    'It reads as a file’s menu on this Mac: Open, Quick Preview, then Rename…, Copy, Copy Server Path, New Folder…, then Get Info… and Move to Server Trash….',
    'The rest is in named submenus, the server’s own under Server. Nothing is there for files on this Mac only.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['.context-menu', '.server-folder'],
  async steps(page) {
    await page.click(serverRow('Build box'));
    await page.menu(serverItem('deploy.sh'));
    await page.waitFor('.server-folder .file-row.is-selected', 1);
    await page.expectText('Move to Server Trash…', 'The menu has the file’s own commands');
    await page.expectInsideWindow('.context-menu', 8, 'The menu is whole');
    await page.settle(400);
  },
};

const settingsRemove: Scene = {
  id: 'settings-server-remove',
  title: 'Settings › Servers › removing the server a menu named',
  mustBeTrue: [
    'Settings opened at Servers with the row of “Archive” open.',
    'The question names the server and says nothing on the server changes; Cancel has the keyboard.',
  ],
  setup,
  variants: coverageVariants,
  async steps(page) {
    await page.menu(serverRow('Archive'));
    await page.button('Remove Archive…', '.context-menu');
    await page.settingsWindow();
    await page.waitFor('dialog[open].confirm-dialog');
    await page.expectText('Viewer forgets this server', 'Settings asks before it removes it');
    await page.expectPresent(
      'dialog[open] [title="Remove “Archive”?"]',
      'The question names the server',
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
    await page.waitFor('.server-folder .search-coverage[open] p', 2);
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
    await openSelected(page);
    await page.waitFor('.server-folder .file-row [data-file-name="hero.png"]');
    await page.palette('Grid View');
    await page.waitFor('.server-folder .file-tile .tile-preview img', 3);
    await page.expectPresent(
      '.plane-view-button[title="View as grid" i]',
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
    await openSelected(page);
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
  await openSelected(page);
  await page.waitFor(`.server-folder .file-row [data-file-name="${name}"]`);
  await page.click(`.server-folder .file-row [data-file-name="${name}"]`);
  await openSelected(page);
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
  replacesClipboard: true,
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
  replacesClipboard: true,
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
        const send = (element: Element, type: string) => {
          const { left, top, height } = element.getBoundingClientRect();
          element.dispatchEvent(
            new DragEvent(type, {
              bubbles: true,
              cancelable: true,
              dataTransfer: data,
              clientX: left + 60,
              clientY: top + Math.min(height / 2, 120),
            }),
          );
        };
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
          // a clone of a canvas is empty: its picture is drawn again
          const copy = label.cloneNode(true) as HTMLCanvasElement;
          copy.getContext('2d')!.drawImage(label as HTMLCanvasElement, 0, 0);
          copy.textContent = label.textContent;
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
    'Each card is the item’s icon and its name, never smaller than the names in the list and never too small to read.',
    'The long name loses its middle and keeps its extension.',
    'A real drag shows one card, beside the pointer; here three are kept on the page.',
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
    await page.expectNone(
      '.drag-label:not([data-kept-label])',
      'The app has taken its own labels off the page',
    );
  },
};

/** The first selected file of this Mac's plane. */
const selectedHere = '.folder-explorer:not(.server-folder) .is-selected';

/**
 * Holds a drag of the selected files of this Mac over a folder on the server, as the pointer
 * would: their card beside the pointer, and what the window says of a drop. The page's own drag
 * stands in for the system's, which would take the pointer of whoever sits at this Mac. With
 * `landing` it is dropped, and the window's answer is held that many ms into its motion.
 */
async function holdOver(
  page: ReviewPage,
  target: string,
  { landing, from = selectedHere }: { landing?: number; from?: string } = {},
): Promise<void> {
  // the pointer's place is read once: the camera has to be still
  await page.settle(600);
  await page.evaluate(
    pageCall(
      async (target: string, from: string, landing: number | null) => {
        const row = document.querySelector(from)!.closest('.file-row')!;
        const folder = document.querySelector(target)!.closest('.file-row')!;
        const box = folder.getBoundingClientRect();
        const pointer = { x: box.left + 90, y: box.top + box.height / 2 };
        const original = DataTransfer.prototype.setDragImage;
        DataTransfer.prototype.setDragImage = (label, x, y) => {
          // a clone of a canvas is empty: its picture is drawn again
          const copy = label.cloneNode(true) as HTMLCanvasElement;
          copy.getContext('2d')!.drawImage(label as HTMLCanvasElement, 0, 0);
          const place = { left: pointer.x - x + 'px', top: pointer.y - y + 'px', zIndex: '1000' };
          Object.assign(copy.style, place);
          copy.dataset.keptLabel = '';
          document.body.append(copy);
        };
        const dataTransfer = new DataTransfer();
        const send = (element: Element, type: string) =>
          element.dispatchEvent(
            new DragEvent(type, {
              bubbles: true,
              cancelable: true,
              dataTransfer,
              clientX: pointer.x,
              clientY: pointer.y,
            }),
          );
        send(row, 'dragstart');
        DataTransfer.prototype.setDragImage = original;
        // it was over another row first, as a drag that came back would be
        if (row === folder) {
          const rows = folder.closest('.file-scroll')!.querySelectorAll('.file-row');
          send(rows[rows.length - 1]!, 'dragover');
        }
        send(folder, 'dragenter');
        send(folder, 'dragover');
        if (landing === null) {
          // a held drag says so again and again: without that the window takes it for gone
          setInterval(() => send(folder, 'dragover'), 300);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
        send(folder, 'drop');
        document.querySelector('[data-kept-label]')?.remove();
        for (const animation of document.getAnimations()) {
          const target = (animation.effect as KeyframeEffect | null)?.target;
          if (target !== folder && !target?.classList.contains('is-landing')) continue;
          animation.pause();
          animation.currentTime = target === folder ? landing + 160 : landing;
        }
      },
      target,
      from,
      landing ?? null,
    ),
  );
  await page.waitFor('.drop-hint');
  await page.settle();
}

/** Selects four files of this Mac beside the server, once one has gone there before. */
async function fourFilesBesideServer(page: ReviewPage): Promise<void> {
  await pairWithServer(page, sampleFolders.samples);
  const inSamples = (name: string) => page.path(sampleFolders.samples, name);
  // one copy the same way, for the time the next would take
  await dropOnto(page, serverItem('logs'), { files: [inSamples(sampleFiles.picture)] });
  await page.palette('File Operations');
  await page.waitFor('.operations-panel .operation-completed');
  await page.click('[aria-label="Close operations"]');
  await page.select(inSamples(sampleFiles.picture));
  for (const name of [sampleFiles.pdf, sampleFiles.text, sampleFiles.model])
    await page.addToSelection(inSamples(name));
}

const dropHintScene: Scene = {
  id: 'server-drop-hint',
  title: 'Several files held over a folder on a server',
  mustBeTrue: [
    'Under the pointer is one card, a pile of sheets: how many items and their size, then the first one’s name and how many more.',
    'Just below it one smaller line says what a drop does: Copy, to which folder, on which server.',
    'The number of items and their size are on the card alone.',
    'The folder that would take them is marked.',
  ],
  setup,
  focus: ['.drop-hint', '[data-kept-label]', '.server-folder'],
  async steps(page) {
    await fourFilesBesideServer(page);
    await holdOver(page, serverItem('releases'));
    await page.expectText('Copy to releases on Build box', 'The hint says what a drop does');
    await page.expectPresent(
      '.server-folder .file-row.is-drop-target',
      'The folder that would take them is marked',
    );
  },
};

const dropRefused: Scene = {
  id: 'server-drop-refused',
  title: 'A folder on a server held over itself',
  mustBeTrue: [
    'The line at the pointer says why nothing would happen: A folder cannot go inside itself.',
    'Its mark is a quiet cross, not the arrow of a move or the plus of a copy.',
    'No row is marked as taking the folder.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['.drop-hint', '[data-kept-label]', '.server-folder'],
  async steps(page) {
    await pairWithServer(page, sampleFolders.samples);
    await holdOver(page, serverItem('assets'), { from: serverItem('assets') });
    await page.expectText('A folder cannot go inside itself', 'The hint says why not');
    await page.expectNone('.is-drop-target', 'Nothing is marked as taking the folder');
  },
};

const dropLanding: Scene = {
  id: 'server-drop-landing',
  title: 'The moment several files are dropped on a folder on a server',
  mustBeTrue: [
    'The line that said what the drop does is on its way into the folder, smaller and fading.',
    'The folder that took the files has an outline, which fades too.',
    'A real drop takes a third of a second; here it is held midway.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['.drop-hint', '.server-folder'],
  async steps(page) {
    await fourFilesBesideServer(page);
    await holdOver(page, serverItem('releases'), { landing: 110 });
    await page.waitFor('.drop-hint.is-landing');
  },
};

const copyUnderWay: Scene = {
  id: 'server-copy-under-way',
  title: 'A large file on its way from a server',
  mustBeTrue: [
    'File Operations shows a bar as far along as the bytes are, not at 0 of 1 item.',
    'The line below gives the bytes so far of the whole, the speed and about how long is left.',
    'The File operations button in the title bar has a ring as far along as the bar.',
  ],
  setup: { ...setup, serverLatency: 300 },
  focus: ['.operations-panel', '.operations-button'],
  async steps(page) {
    await pairWithServer(page, sampleFolders.samples);
    await page.click(serverItem('releases'));
    await openSelected(page);
    await page.waitFor(serverItem('2026-11-27.zip'));
    await dropOnto(page, macPlane, { server: serverItem('2026-11-27.zip') });
    await page.palette('File Operations');
    await page.waitFor('.operations-panel .operation-running progress');
    // a running copy makes Quit ask what to do with it: it ends once the picture is taken
    page.afterCapture.push(async () => {
      await page.click('.operations-panel [aria-label="Cancel operation"]');
      await page.gone('.operations-panel .operation-running');
    });
    await page.until(
      () => page.showsPart(' left'),
      Boolean,
      'The line says about how long is left',
    );
    await page.expectPresent('.operations-ring-done', 'The title bar’s button shows how far it is');
  },
};

/** Opens the sample server's folder in a view of its own. */
async function openServerIn(page: ReviewPage, view: string): Promise<void> {
  await page.click(serverRow('Build box'));
  await page.waitFor('.server-folder .file-row', 5);
  await page.palette(view);
}
/** Selects several items of the server's folder: the first by a click, the rest with **⌘**. */
async function selectOnServer(page: ReviewPage, ...names: string[]): Promise<void> {
  for (const [index, name] of names.entries())
    await page.evaluate(
      pageCall(
        (selector: string, metaKey: boolean) => {
          const row = document.querySelector(selector)!.closest('.file-row')!;
          row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey }));
        },
        serverItem(name),
        index > 0,
      ),
    );
  await page.waitFor('.server-folder .file-row.is-selected', names.length);
}

const severalOnServer: Scene = {
  id: 'server-several-selected',
  title: 'Three items of a server’s folder, about to go to its Trash',
  mustBeTrue: [
    'Three rows are selected, and the line below says “3 selected” with their size.',
    'The question counts the items, and names the server and whose Trash they go to.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['dialog[open].trash-confirmation', '.server-folder'],
  async steps(page) {
    await page.click(serverRow('Build box'));
    await page.waitFor('.server-folder .file-row', 5);
    await selectOnServer(page, 'README.md', 'deploy.sh', 'robots.txt');
    await page.expectText('3 selected', 'The line below counts the selected items');
    await page.palette('Move to Server Trash…');
    await page.waitFor('dialog[open].trash-confirmation');
    await page.expectText('3 items', 'The question counts them');
    await page.expectText('will be moved', 'The question says what happens');
  },
};

const serverColumns: Scene = {
  id: 'server-columns',
  title: 'A server’s folder in Columns, with a file’s preview',
  mustBeTrue: [
    'The columns are those of a folder on this Mac: the folder, then the one opened from it, then the selected file’s preview.',
    'Each column is headed by its folder’s name; the open folder stays marked in the first.',
    'The preview shows the file’s text, with its name, kind and size.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['.server-folder'],
  async steps(page) {
    await openServerIn(page, 'Columns View');
    await page.waitFor('.server-folder [data-directory-path$="/assets"]');
    await page.click('.server-folder [data-directory-path$="/assets"]');
    await page.waitFor('.server-folder [data-file-path$="/assets/site.css"]');
    await page.click('.server-folder [data-file-path$="/assets/site.css"]');
    await page.waitFor('.server-folder .preview-host', 1, 20000);
    await page.gone('.server-folder .loading');
    await page.settle(600);
  },
};

const serverGallery: Scene = {
  id: 'server-gallery',
  title: 'A server’s pictures in the Gallery',
  mustBeTrue: [
    'The selected picture fills the plane, whole and not stretched, over the strip of the folder’s items.',
    'The strip shows the pictures’ thumbnails; the selected one is marked.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['.server-folder'],
  async steps(page) {
    await page.click(serverRow('Build box'));
    await page.waitFor('.server-folder .file-row', 5);
    await page.click(serverItem('assets'));
    await openSelected(page);
    await page.waitFor(serverItem('hero.png'));
    await page.click(serverItem('hero.png'));
    await page.palette('Gallery View');
    await page.waitFor('.server-folder .gallery-strip img', 3);
    await page.waitFor('.server-folder .preview-host img', 1, 20000);
    await page.settle(600);
  },
};

const serverGrouped: Scene = {
  id: 'server-grouped',
  title: 'A server’s folder grouped by kind',
  mustBeTrue: [
    'The items stand under a heading for each kind, in alphabetical order, as in a folder on this Mac.',
    'The headings and the rows keep the columns of the list.',
  ],
  setup,
  focus: ['.server-folder'],
  async steps(page) {
    await openServerIn(page, 'Group by Kind');
    await page.waitFor('.server-folder .file-group-label', 2);
  },
};

const serverNewFolder: Scene = {
  id: 'server-new-folder',
  title: 'Naming a new folder on a server',
  mustBeTrue: [
    'The title says the folder is made on Build box.',
    'The field holds “untitled folder”, all of it selected, and Create is ready.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['dialog[open].name-dialog'],
  async steps(page) {
    await openServerIn(page, 'New Folder…');
    await page.waitFor('dialog[open].name-dialog');
    await page.expectText('New Folder on Build box', 'The dialog names the server');
  },
};

const serverFolderMade: Scene = {
  id: 'server-folder-made',
  title: 'A new folder on a server',
  mustBeTrue: [
    'The new folder “Drafts” is listed among the folders and selected.',
    'File Operations holds the job, with Undo.',
  ],
  setup,
  focus: ['.server-folder', '.operations-panel'],
  async steps(page) {
    await openServerIn(page, 'New Folder…');
    await page.waitFor('dialog[open].name-dialog');
    await page.type('dialog[open].name-dialog input', 'Drafts');
    await page.button('Create', 'dialog[open].name-dialog');
    await page.waitFor('.server-folder .file-row.is-selected [data-file-name="Drafts"]');
    await page.palette('File Operations');
    await page.waitFor('.operations-panel .operation');
    await page.settle(400);
    // the folder is given back: the sample server is the scenes' together
    page.afterCapture.push(async () => {
      await page.button('Undo New Folder', '.operations-panel');
      await page.gone('.server-folder [data-file-name="Drafts"]');
    });
  },
};

const serverInfo: Scene = {
  id: 'server-info',
  title: 'Get Info on a server’s file',
  mustBeTrue: [
    'The address names the server and the file, with a button that copies it.',
    'Kind, size, date, permissions, owner and group each have a line, aligned as Get Info on this Mac.',
    'Nothing in it can be edited.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['dialog[open]'],
  async steps(page) {
    await page.click(serverRow('Build box'));
    await page.waitFor('.server-folder .file-row', 5);
    await page.click(serverItem('deploy.sh'));
    await page.palette('Get Info…');
    await page.waitFor('dialog[open] .file-information');
    await page.expectText('Permissions', 'The server’s answer is shown');
  },
};

const serverQuickPreview: Scene = {
  id: 'server-quick-preview',
  title: 'Space on a server’s file',
  mustBeTrue: [
    'Quick Preview shows the file’s text over the folder, with its name, kind and size.',
    'It offers Open Linked Plane, and neither Edit nor an app of this Mac.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['dialog[open].quick-preview-dialog'],
  async steps(page) {
    await page.click(serverRow('Build box'));
    await page.waitFor('.server-folder .file-row', 5);
    await page.click(serverItem('README.md'));
    await page.key(' ', 'Space');
    await page.waitFor('dialog[open].quick-preview-dialog .preview-host');
    await page.expectText('The static site this box serves.', 'The file’s text is shown');
    await page.expectNone(
      'dialog[open] button[aria-label="Open file in default app"]',
      'A server file offers no app on this Mac',
    );
  },
};

const serverQuickPreviewFolder: Scene = {
  id: 'server-quick-preview-folder',
  title: 'Space on a server’s folder',
  mustBeTrue: [
    'The card is the one a folder of this Mac has: size, items, path, date and what is inside.',
    'The path names the server, with a button that copies it.',
    'It offers Open and Open Linked Plane.',
  ],
  setup,
  variants: coverageVariants,
  focus: ['dialog[open].quick-preview-dialog'],
  async steps(page) {
    await page.click(serverRow('Build box'));
    await page.waitFor('.server-folder .file-row', 5);
    await page.click(serverItem('releases'));
    await page.key(' ', 'Space');
    await page.waitFor('dialog[open] .folder-card-contents');
    await page.settle(900);
    await page.expectText(' in all', 'The files of the folders inside are counted');
    await page.expectNone('.folder-card-size button', 'The size is calculated without asking');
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
    serverMenu,
    serverFileMenu,
    settingsPage,
    settingsNew,
    settingsRemove,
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
    dropHintScene,
    dropRefused,
    dropLanding,
    copyUnderWay,
    severalOnServer,
    serverColumns,
    serverGallery,
    serverGrouped,
    serverNewFolder,
    serverFolderMade,
    serverInfo,
    serverQuickPreview,
    serverQuickPreviewFolder,
  ],
};

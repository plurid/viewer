/**
 * Folders on SSH servers (ADR 0023), as the build that connects to servers shows them. The scenes
 * run against a stand-in for ssh that serves a sample folder: no server and no network.
 */
import { sampleFolders } from '../samples';
import type { ReviewPage } from '../page';
import type { ReviewArea, Scene, SceneSetup } from '../types';
import { coverageVariants } from '../variants';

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
  await page.expectNone(
    `.server-folder .file-row [data-file-name="${trashed}"]`,
    'The moved file is no longer listed',
  );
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
  ],
};

/**
 * Folders on SSH servers (ADR 0023), as the build that connects to servers shows them. The scenes
 * run against a stand-in for ssh that serves a sample folder: no server and no network.
 */
import { sampleFolders } from '../samples';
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
    'No command for files on this Mac is offered: the plane is read only.',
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
  ],
};

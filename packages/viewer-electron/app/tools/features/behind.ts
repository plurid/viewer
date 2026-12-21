/**
 * Features that work only behind a switch, so the features page of the documentation does not list
 * them yet. A feature whose switch goes moves to docs/reference/capabilities.md, with its key, menu
 * and guide.
 */
import type { Feature } from './catalog';

const servers = 'VIEWER_REMOTE=1';
const guide = (section: string) => `[Servers](../guides/servers.md#${section})`;

interface Row {
  name: string;
  key?: string;
  commands?: Feature['commands'];
  menu?: string;
  learn: string;
  scenes: readonly string[];
  checks?: readonly number[];
}

const server = (group: string, rows: readonly Row[]): Feature[] =>
  rows.map((row) => ({
    area: 'Servers',
    group,
    key: '',
    commands: [],
    menu: '',
    behind: servers,
    ...row,
  }));

export const behindSwitches: readonly Feature[] = [
  ...server('Connect', [
    {
      name: 'Save, change and remove a server',
      commands: [
        { id: 'server-settings', label: 'Server Settings…' },
        { id: 'server-remove', label: 'Remove Build box…' },
      ],
      menu: '**Settings → Servers**; right-click the server in the sidebar',
      learn: guide('save-a-server'),
      scenes: ['server-menu', 'settings-server-remove', 'settings-servers', 'settings-servers-new'],
      checks: [1, 49, 51],
    },
    {
      name: 'Connect with the Mac’s own ssh: keys, passphrases, passwords and jump hosts',
      commands: [{ id: 'server-connect', label: 'Connect to Build box' }],
      menu: 'The server under **Servers** in the sidebar',
      learn: guide('connect-and-sign-in'),
      scenes: ['server-host-key-changed', 'server-unreachable'],
      checks: [2, 3, 4, 5, 6, 8, 9, 10, 11],
    },
    {
      name: 'Reconnect after a dropped connection; disconnect',
      commands: [{ id: 'server-disconnect', label: 'Disconnect from Build box' }],
      learn: guide('disconnect'),
      scenes: ['server-not-connected'],
      checks: [7, 47, 48],
    },
    {
      name: 'Mount a WebDAV folder through macOS',
      learn: guide('mount-a-webdav-folder'),
      scenes: [
        'server-webdav-address',
        'server-webdav-http',
        'server-webdav-unreachable',
        'server-webdav-opened',
      ],
      checks: [41, 42, 43, 44, 45, 46],
    },
  ]),
  ...server('Browse', [
    {
      name: 'A folder on a server in List, Grid, Columns and Gallery, grouped and sorted',
      commands: [{ id: 'copy-server-path', label: 'Copy Server Path' }],
      learn: guide('browse-a-servers-folders'),
      scenes: [
        'server-folder',
        'server-file-menu',
        'server-grid-thumbnails',
        'server-columns',
        'server-gallery',
        'server-grouped',
      ],
      checks: [12, 13, 14, 82],
    },
    {
      name: 'Preview a server file whole, in ranges, or from a private copy',
      learn: guide('preview-a-file'),
      scenes: [
        'server-file',
        'server-pdf-ranges',
        'server-archive-copied',
        'server-preview-renamed',
        'server-quick-preview',
      ],
      checks: [15, 16, 17, 18, 19, 20, 21, 22, 77, 78],
    },
    {
      name: 'What a folder on a server holds: its size, items and path',
      learn: guide('see-what-a-folder-holds'),
      scenes: ['server-quick-preview-folder'],
      checks: [83],
    },
    {
      name: 'What a server says of an item: its size, dates, permissions and owner',
      learn: guide('see-an-items-details'),
      scenes: ['server-info'],
      checks: [80],
    },
    {
      name: 'Search a server folder and its subfolders for names',
      commands: [{ id: 'server-search', label: 'Search This Folder…' }],
      learn: guide('search-a-folder-for-names'),
      scenes: ['server-search', 'server-search-none'],
      checks: [31, 32, 33, 34, 35, 36],
    },
    {
      name: 'A terminal on the server, in a folder',
      commands: [{ id: 'server-terminal', label: 'Open Terminal Plane' }],
      learn: guide('open-a-terminal-on-the-server'),
      scenes: ['server-terminal', 'server-terminal-restored', 'server-terminal-ended'],
      checks: [37, 38, 39, 40],
    },
  ]),
  ...server('Change', [
    {
      name: 'Make a folder',
      key: '**⇧⌘N**',
      commands: [{ id: 'server-new-folder', label: 'New Folder…' }],
      learn: guide('make-a-folder'),
      scenes: ['server-new-folder', 'server-folder-made'],
      checks: [79],
    },
    {
      name: 'Act on several items at once, with one Undo',
      learn: guide('make-folders-rename-duplicate-and-move-to-the-trash'),
      scenes: ['server-several-selected'],
      checks: [81],
    },
    {
      name: 'Rename, and replace a taken name through the server’s Trash',
      commands: [{ id: 'server-rename', label: 'Rename…' }],
      learn: guide('rename-an-item'),
      scenes: [
        'server-rename',
        'server-renamed',
        'server-rename-undone',
        'server-replace-asked',
        'server-replaced',
      ],
      checks: [23, 24],
    },
    {
      name: 'Duplicate a file, a link or a folder',
      key: '**⌘D**',
      commands: [{ id: 'server-duplicate' }],
      learn: guide('duplicate-items'),
      scenes: ['server-duplicated', 'server-duplicate-undone', 'server-folder-duplicated'],
      checks: [25, 69],
    },
    {
      name: 'Move to the Trash on the server, undo, and put back',
      key: '**⌘⌫**',
      commands: [{ id: 'server-trash' }, { id: 'server-trash-list' }, { id: 'server-trash-undo' }],
      learn: guide('move-items-to-the-servers-trash'),
      scenes: [
        'server-trash-confirm',
        'server-trash-moved',
        'server-trash-operation',
        'server-trash-undone',
        'server-trash-list',
      ],
      checks: [26, 27, 28, 29, 30, 50],
    },
    {
      name: 'Copy or move between this Mac and a server, between servers and within one',
      learn: guide('copy-and-move-between-this-mac-and-a-server'),
      scenes: ['server-downloaded', 'server-uploaded', 'server-transfer-collision'],
      checks: [56, 57, 58, 59, 60, 61, 62, 63, 64, 65],
    },
    {
      name: 'Copy, paste and drag server items',
      key: '**⌘C**, **⌘V**, **⌥⌘V**',
      learn: guide('copy-paste-and-drag'),
      scenes: [
        'server-paste-downloaded',
        'server-paste-uploaded',
        'server-dropped-on-mac',
        'server-dropped-from-mac',
        'server-dropped-within',
        'server-drag-label',
        'server-drop-hint',
        'server-drop-refused',
        'server-drop-landing',
        'server-copy-under-way',
      ],
      checks: [67, 68, 70, 71, 72, 73, 74, 75, 76],
    },
    {
      name: 'Servers stay the person’s: agents get no server plane, path, command or transfer',
      learn: guide('what-viewer-never-does-on-a-server'),
      scenes: [],
      checks: [52, 53, 54, 55, 66],
    },
  ]),
  {
    area: 'Speech',
    group: 'Live inputs',
    name: 'A live transcript of the microphone, recognized on this Mac',
    key: '',
    commands: [{ id: 'live-transcript', label: 'Transcribe Live Audio…' }],
    menu: '',
    learn: '[ADR 0036](../adr/0036-a-live-transcript-holds-the-microphone-while-it-recognizes.md)',
    behind: 'VIEWER_LIVE_INPUT=1',
    scenes: ['live-transcript-idle', 'live-transcript-no-model'],
  },
];

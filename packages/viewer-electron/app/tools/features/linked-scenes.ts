/**
 * Review scenes that show a feature no command leads to them for: by the feature's name in
 * docs/reference/capabilities.md. A test fails when a name or a scene here is gone.
 */
export const linkedScenes: Readonly<Record<string, readonly string[]>> = {
  // Files and views
  'Go to a favorite, recent folder or location': ['sidebar-recent-folded'],
  'Pause a copy or a move, and resume it': ['operations-paused-copy'],
  'Copy, cut and paste files or a picture as PNG': ['dialog-replace-existing'],
  // Previews
  'Keep a file open in a plane beside its folder': [
    'picture-preview',
    'pdf-preview',
    'text-preview',
    'model-preview',
  ],
  'Inspect a 3D section or isolate a CAD part': ['model-section', 'model-building'],
  PDF: ['kind-pdf', 'pdf-preview', 'pdf-research'],
  DjVu: ['kind-djvu'],
  'PostScript, EPS, Illustrator': ['kind-postscript'],
  'EPUB and FictionBook': ['kind-epub', 'kind-fictionbook', 'kind-mobi'],
  Image: ['kind-image', 'picture-codes', 'animated-frames', 'photo-companions', 'kind-jxl'],
  'Audio and video': ['kind-media', 'audio-transcript', 'video-transcript'],
  '3D model': ['kind-model', 'model-section', 'model-building'],
  'DXF drawing': ['kind-dxf'],
  'Office and OpenDocument': ['kind-office'],
  'Email and mailboxes': ['kind-mail', 'saved-outlook', 'saved-attachment', 'mailbox-filter'],
  'JSON, YAML, XML and data': ['kind-records'],
  'Text and Markdown': ['kind-text', 'text-preview'],
  'SQLite database': ['kind-sqlite'],
  'HTML file': ['kind-html'],
  'Safari web archive': ['kind-webarchive', 'saved-archive'],
  'Internet shortcut': ['kind-shortcut'],
  // Models, speech and safety
  'Add a model and choose what it may read': ['settings-models'],
  'Let a local agent connect': ['settings-agents'],
  'Set up local or hosted speech': ['settings-speech', 'speech-language-menu', 'speech-unfinished'],
  'Put back from the Trash': ['trash', 'dialog-trash-preview'],
  // Settings
  'Font, tabs, wrapping and line numbers': ['settings-editor'],
  'Choose what is indexed, or pause indexing': ['settings-search'],
  'Turn Suggested or insights on or off': ['settings-browsing'],
  'Themes for the current appearance': ['settings-themes'],
  "Choose a plane header's buttons": ['settings-space'],
  'Your terminal app, or tmux, in the folder': ['settings-terminals'],
  'Open Settings': ['settings-navigation', 'settings-previews', 'settings-permissions'],
  'Edit, import or export the settings file': ['settings-configuration'],
  'Change keys and prefix bindings': ['settings-shortcuts'],
  'Check for updates when Viewer opens': ['settings-privacy'],
  // Servers and live input
  'Save, change and remove a server': [
    'server-menu',
    'settings-server-remove',
    'settings-servers',
    'settings-servers-new',
  ],
  "Connect with the Mac's own ssh: keys, passphrases, passwords and jump hosts": [
    'server-host-key-changed',
    'server-unreachable',
  ],
  'Reconnect after a dropped connection; disconnect': ['server-not-connected'],
  'Mount a WebDAV folder through macOS': [
    'server-webdav-address',
    'server-webdav-http',
    'server-webdav-unreachable',
    'server-webdav-opened',
  ],
  'A folder on a server in List, Grid, Columns and Gallery, grouped and sorted': [
    'server-folder',
    'server-file-menu',
    'server-grid-thumbnails',
    'server-columns',
    'server-gallery',
    'server-grouped',
  ],
  'Preview a server file whole, in ranges, or from a private copy': [
    'server-file',
    'server-pdf-ranges',
    'server-archive-copied',
    'server-preview-renamed',
    'server-quick-preview',
  ],
  'What a folder on a server holds: its size, items and path': ['server-quick-preview-folder'],
  'What a server says of an item: its size, dates, permissions and owner': ['server-info'],
  'Search a server folder and its subfolders for names': ['server-search', 'server-search-none'],
  'A terminal on the server, in a folder': [
    'server-terminal',
    'server-terminal-restored',
    'server-terminal-ended',
  ],
  'Make a folder': ['server-new-folder', 'server-folder-made'],
  'Act on several items at once, with one Undo': ['server-several-selected'],
  "Rename, and replace a taken name through the server's Trash": [
    'server-rename',
    'server-renamed',
    'server-rename-undone',
    'server-replace-asked',
    'server-replaced',
  ],
  'Duplicate a file, a link or a folder': [
    'server-duplicated',
    'server-duplicate-undone',
    'server-folder-duplicated',
  ],
  'Move to the Trash on the server, undo, and put back': [
    'server-trash-confirm',
    'server-trash-moved',
    'server-trash-operation',
    'server-trash-undone',
    'server-trash-list',
  ],
  'Copy or move between this Mac and a server, between servers and within one': [
    'server-downloaded',
    'server-uploaded',
    'server-transfer-collision',
  ],
  'Copy, paste and drag server items': [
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
  'A live transcript of the microphone, recognized on this Mac': [
    'live-transcript-idle',
    'live-transcript-no-model',
  ],
};

/** Numbered checks of a feature whose command no check names, by the feature's name there. */
export const linkedChecks: Readonly<Record<string, readonly number[]>> = {
  'Save, change and remove a server': [1, 49, 51],
  "Connect with the Mac's own ssh: keys, passphrases, passwords and jump hosts": [
    2, 3, 4, 5, 6, 8, 9, 10, 11,
  ],
  'Reconnect after a dropped connection; disconnect': [7, 47, 48],
  'Mount a WebDAV folder through macOS': [41, 42, 43, 44, 45, 46],
  'A folder on a server in List, Grid, Columns and Gallery, grouped and sorted': [12, 13, 14, 82],
  'Preview a server file whole, in ranges, or from a private copy': [
    15, 16, 17, 18, 19, 20, 21, 22, 77, 78,
  ],
  'What a folder on a server holds: its size, items and path': [83],
  'What a server says of an item: its size, dates, permissions and owner': [80],
  'Search a server folder and its subfolders for names': [31, 32, 33, 34, 35, 36],
  'A terminal on the server, in a folder': [37, 38, 39, 40],
  'Make a folder': [79],
  'Act on several items at once, with one Undo': [81],
  "Rename, and replace a taken name through the server's Trash": [23, 24],
  'Duplicate a file, a link or a folder': [25, 69],
  'Move to the Trash on the server, undo, and put back': [26, 27, 28, 29, 30, 50],
  'Copy or move between this Mac and a server, between servers and within one': [
    56, 57, 58, 59, 60, 61, 62, 63, 64, 65,
  ],
  'Copy, paste and drag server items': [67, 68, 70, 71, 72, 73, 74, 75, 76],
  "Servers stay the person's: agents get no server plane, path, command or transfer": [
    52, 53, 54, 55, 66,
  ],
};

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
};

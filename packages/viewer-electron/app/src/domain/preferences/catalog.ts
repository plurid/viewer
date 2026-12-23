import { interfaceLanguages, languageName } from '@/domain/language/languages';
import { tileLayouts, tileLayoutLabels } from '@/domain/workspaces/tiling';
import { listColumns } from './list-columns';
import { newFileExtension, textLanguages } from '@/domain/editing/languages';
import type { HeaderControl } from './header';
import { headerControlKeys, headerControlPath } from './header';

/** The Plane toolbar's preset row: no setting of its own, every control at once (header.ts). */
export const planeToolbar = {
  section: 'Plane toolbar',
  label: 'Buttons',
  detail: 'Essential keeps the everyday buttons; the rest are in the plane’s “…” menu.',
  /** Shown while the buttons match no preset; not a choice. */
  custom: 'Custom',
} as const;
/** Each plane toolbar control's row, in header order: its label, and what it shows where needed. */
const headerControlLabels: Record<HeaderControl, readonly [string, string?]> = {
  parent: ['Back to parent'],
  sidebar: ['Navigation'],
  back: ['Back'],
  forward: ['Forward'],
  view: ['View'],
  search: ['Folder search'],
  layout: ['Layout'],
  frame: ['Frame'],
  dock: ['Dock'],
  pins: ['Pinned tools', 'Pin tools for each kind of plane in “What Can I Do Here?”.'],
  discover: ['What Can I Do Here?'],
  formatTools: [
    'Every format tool',
    'When off, only a format’s main tools show, such as a PDF’s page and zoom controls; the rest are in “…”.',
  ],
  actions: ['Actions'],
  close: ['Close'],
};

export interface SettingDefinition {
  path: string;
  category: string;
  label: string;
  detail?: string;
  section?: string;
  /** `color`: a `#rrggbb` color, or empty for the automatic one. */
  kind: 'boolean' | 'choice' | 'number' | 'color';
  choices?: [string, string][];
  min?: number;
  max?: number;
  /** Only the direct build does this: the App Store build shows no row and no command for it. */
  direct?: true;
  /** The unit a number is stored in: `px`, `MB`, `%`, `ms`. Its field shows it beside the number. */
  unit?: string;
  /** A larger unit the field shows instead, and how many stored units make one: seconds for
   * stored milliseconds. `step` is what ↑ and ↓ add, in that unit. */
  shown?: { unit: string; per: number; step?: number };
}
/** Whether this build offers the setting: the App Store build leaves out the direct build's own. */
export const settingOffered = (
  definition: SettingDefinition,
  build: { appStore?: boolean },
): boolean => !(definition.direct && build.appStore);
/** A unit as it is said aloud, for a field's accessible name. */
const unitNames: Record<string, string> = {
  px: 'pixels',
  MB: 'megabytes',
  MP: 'megapixels',
  '%': 'percent',
  s: 'seconds',
  ms: 'milliseconds',
};
/** How a number setting's field shows it: the unit beside it, the stored units in one of it, and
 * what ↑ and ↓ add. A setting without a unit shows its stored number. */
export function settingUnit(definition: SettingDefinition): {
  unit: string;
  name: string;
  per: number;
  step: number;
} {
  const unit = definition.shown?.unit ?? definition.unit ?? '';
  return {
    unit,
    name: unitNames[unit] ?? unit,
    per: definition.shown?.per ?? 1,
    step: definition.shown?.step ?? 1,
  };
}
/** A setting's name where its stored number is written, the settings file and its schema:
 * "Flight time (ms)". */
export const settingStoredLabel = (definition: SettingDefinition): string =>
  definition.unit ? `${definition.label} (${definition.unit})` : definition.label;
/** A number setting's value as a person reads it: "3 s" for 3,000 stored milliseconds. */
export function settingNumberText(definition: SettingDefinition, stored: unknown): string {
  if (typeof stored !== 'number') return String(stored ?? '');
  const { unit, per } = settingUnit(definition);
  const value = String(stored / per);
  if (!unit) return value;
  return unit === '%' ? value + '%' : `${value} ${unit}`;
}
/**
 * What the workspace window changes itself: its view and presentation. Programs, Trash
 * confirmation, agents, providers, opening rules and limits change only in Settings, which a page
 * the workspace shows cannot reach. One list for the settings service and the setting commands.
 */
export const workspaceSettingPaths: readonly (readonly string[])[] = [
  ['ui'],
  ['settings', 'folders'],
  ['settings', 'toolbars'],
  ['settings', 'appearance'],
  ['settings', 'browsing'],
  ['settings', 'savedSearches'],
  ['settings', 'editor'],
  ['settings', 'terminalFont'],
  ['settings', 'tour'],
  // the Dark pages button in a page preview; the night's times change in Settings
  ['settings', 'previews', 'darkPages'],
  ['settings', 'tiling'],
  ['settings', 'layouts'],
  ['settings', 'optimizationRecipes'],
  ['settings', 'profiles'],
  // which theme shows is presentation; the themes themselves are edited in Settings
  ['settings', 'theme'],
];
/** Within those, the person's own safeguards: Trash confirmation changes only in Settings. */
export const settingsOnlyPaths: readonly (readonly string[])[] = [
  ['settings', 'browsing', 'confirmTrash'],
  ['settings', 'browsing', 'findWorkspaces'],
  ['settings', 'browsing', 'rememberLayouts'],
];
const within = (paths: readonly (readonly string[])[], keys: readonly string[]) =>
  paths.some((prefix) => prefix.every((key, index) => keys[index] === key));
export const workspaceMayChange = (keys: readonly string[]) =>
  within(workspaceSettingPaths, keys) && !within(settingsOnlyPaths, keys);
/** What a setting's label needs, away from its Settings page: its section, or its category's name
 * where labels repeat across categories (Editor and Terminals both have a Font). */
export const settingContext = (definition: SettingDefinition): string | undefined =>
  definition.section ??
  (['Editor', 'Terminals', 'Previews', 'Search'].includes(definition.category)
    ? definition.category
    : undefined);
export const categories = [
  'Browsing',
  'Navigation',
  'Previews',
  'Editor',
  'Space',
  'Themes',
  'Search',
  'Permissions',
  'Actions',
  'Models',
  'Speech',
  'Agents',
  'Shortcuts',
  'Terminals',
  'Configuration',
  'Privacy',
];
export const settingCatalog: SettingDefinition[] = [
  {
    path: 'settings.browsing.scrollbars',
    category: 'Browsing',
    label: 'Scrollbars',
    detail: 'Follow the system, or keep scrollbars visible with a wider drag target.',
    kind: 'choice',
    choices: [
      ['system', 'Follow system'],
      ['always', 'Always visible'],
    ],
  },
  {
    path: 'settings.terminals.commandStartup',
    category: 'Terminals',
    label: 'Command startup',
    detail:
      'Load aliases and functions for quick commands and Run command from your shell startup files, such as .zshrc.',
    kind: 'choice',
    choices: [
      ['interactive', 'Load shell configuration'],
      ['profile', 'Use profile arguments only'],
    ],
  },
  {
    path: 'settings.terminals.scrollback',
    category: 'Terminals',
    label: 'Terminal scrollback lines',
    kind: 'number',
    min: 100,
    max: 50000,
  },
  {
    path: 'settings.browsing.columnWidth',
    category: 'Browsing',
    label: 'Default browsing column width',
    kind: 'number',
    unit: 'px',
    min: 160,
    max: 1600,
  },
  {
    path: 'settings.fileOpening.default',
    category: 'Previews',
    label: 'Open files in',
    detail: 'Automatic opens files Viewer can preview in a plane, and the rest in their app.',
    kind: 'choice',
    choices: [
      ['automatic', 'Automatic'],
      ['plane', 'Linked plane'],
      ['native', 'Native app'],
    ],
  },
  {
    path: 'settings.language',
    category: 'Browsing',
    label: 'Language',
    detail:
      'The language of menus, buttons and messages. A change shows the next time Viewer opens.',
    kind: 'choice',
    choices: [
      ['system', 'System'],
      ...interfaceLanguages.map((language): [string, string] => [language, languageName(language)]),
    ],
  },
  {
    path: 'settings.appearance',
    category: 'Browsing',
    label: 'Appearance',
    kind: 'choice',
    choices: [
      ['system', 'System'],
      ['dark', 'Dark'],
      ['light', 'Light'],
    ],
  },
  {
    path: 'settings.browsing.mode',
    category: 'Browsing',
    label: 'Default folder view',
    kind: 'choice',
    choices: [
      ['list', 'List'],
      ['grid', 'Grid'],
      ['columns', 'Columns'],
      ['gallery', 'Gallery'],
    ],
  },
  {
    path: 'settings.browsing.newPlaneLocation',
    category: 'Browsing',
    label: 'New files planes open at',
    kind: 'choice',
    choices: [
      ['current', 'Current folder'],
      ['home', 'Home'],
      ['desktop', 'Desktop'],
      ['documents', 'Documents'],
      ['downloads', 'Downloads'],
      ['pictures', 'Pictures'],
      ['movies', 'Movies'],
      ['music', 'Music'],
      ['custom', 'Other…'],
    ],
  },
  {
    path: 'settings.browsing.emptyWorkspaceLocation',
    category: 'Browsing',
    label: 'In an empty workspace, open at',
    kind: 'choice',
    choices: [
      ['home', 'Home'],
      ['desktop', 'Desktop'],
      ['documents', 'Documents'],
      ['downloads', 'Downloads'],
      ['pictures', 'Pictures'],
      ['movies', 'Movies'],
      ['music', 'Music'],
      ['custom', 'Other…'],
    ],
  },
  {
    path: 'settings.browsing.newFileExtension',
    category: 'Browsing',
    label: 'New text files are',
    detail: 'The extension New File… gives a file, and the language a new scratch plane starts in.',
    kind: 'choice',
    // Markdown and plain text first, then each language of the highlighting table a new file can
    // be named for: one known by file name alone, as Nginx is, would start as another language
    choices: [
      ...['markdown', 'plaintext'].flatMap((id) =>
        textLanguages.filter((language) => language.id === id),
      ),
      ...textLanguages.filter((language) => !['markdown', 'plaintext'].includes(language.id)),
    ].flatMap((language): [string, string][] => {
      const extension = newFileExtension(language);
      return extension ? [[extension, `${language.label} (.${extension})`]] : [];
    }),
  },
  {
    path: 'settings.browsing.density',
    category: 'Browsing',
    label: 'Row spacing',
    kind: 'choice',
    choices: [
      ['comfortable', 'Comfortable'],
      ['compact', 'Compact'],
    ],
  },
  {
    path: 'settings.browsing.foldersFirst',
    category: 'Browsing',
    label: 'Sort folders first',
    kind: 'boolean',
  },
  {
    path: 'settings.browsing.showHidden',
    category: 'Browsing',
    label: 'Show hidden files in new planes',
    kind: 'boolean',
  },
  {
    path: 'settings.browsing.restoreSession',
    category: 'Browsing',
    label: 'Restore the previous workspace',
    kind: 'boolean',
  },
  {
    path: 'settings.browsing.findWorkspaces',
    category: 'Browsing',
    label: 'Suggest workspaces from folders you open',
    kind: 'boolean',
  },
  {
    path: 'settings.browsing.rememberLayouts',
    category: 'Browsing',
    label: 'Remember project layouts on Close',
    detail:
      'Keep a private layout when two or more planes belong to one project. Ask before keeping part of a workspace.',
    kind: 'boolean',
  },
  {
    path: 'settings.browsing.confirmTrash',
    category: 'Browsing',
    label: 'Confirm before moving to Trash',
    detail: 'When off, files go straight to the Trash. Undo still works.',
    kind: 'boolean',
  },
  {
    path: 'settings.quit.warnShortcut',
    category: 'Browsing',
    label: 'Warn before quitting with ⌘Q',
    detail:
      'The first ⌘Q shows a reminder; press it again to quit. Viewer > Quit Viewer and the Dock quit at once.',
    kind: 'boolean',
  },
  {
    path: 'settings.updates.checkAtLaunch',
    category: 'Privacy',
    label: 'Check for updates when Viewer opens',
    detail: 'Once a day at most. Sends nothing about your files.',
    kind: 'boolean',
    // the App Store updates its build
    direct: true,
  },
  {
    path: 'settings.browsing.suggestions',
    category: 'Browsing',
    section: 'Suggestions',
    label: 'Suggest actions in file menus',
    detail:
      'Shows a few actions that fit the selection, such as Extract Here for an archive, and learns from what you choose.',
    kind: 'boolean',
  },
  {
    path: 'settings.browsing.modelSuggestions',
    category: 'Browsing',
    section: 'Suggestions',
    label: 'Let the model suggest actions',
    detail:
      'The model you use for Ask Viewer receives the names and kinds of files in a folder, once per folder, and adds its picks to Suggested. Needs Names and metadata access in Settings → Models.',
    kind: 'boolean',
  },
  {
    path: 'settings.browsing.insights',
    category: 'Browsing',
    section: 'Suggestions',
    label: 'Show folder insights',
    detail:
      'Cards above a folder’s files point out what may need attention, such as old installers or archives already extracted.',
    kind: 'boolean',
  },
  ...listColumns
    .filter((column) => column.id !== 'name' && column.id !== 'git')
    .map((column) => ({
      path: 'ui.list.visible.' + column.id,
      category: 'Browsing',
      section: 'List columns',
      label: column.label,
      kind: 'boolean' as const,
    })),
  {
    path: 'ui.list.wrapNames',
    category: 'Browsing',
    section: 'List columns',
    label: 'Wrap long filenames',
    kind: 'boolean',
  },
  {
    path: 'settings.git.enabled',
    category: 'Browsing',
    section: 'Git',
    label: 'Show Git status',
    detail: 'Shows changed files and the current branch.',
    kind: 'boolean',
  },
  {
    path: 'ui.list.visible.git',
    category: 'Browsing',
    section: 'Git',
    label: 'Show Git column in list view',
    detail: 'Needs Show Git status.',
    kind: 'boolean',
  },
  {
    path: 'ui.sidebar.visible',
    category: 'Navigation',
    label: 'Show window navigation',
    kind: 'boolean',
  },
  {
    path: 'ui.sidebar.inNewPlanes',
    category: 'Navigation',
    label: 'Show navigation in new files planes',
    kind: 'boolean',
  },
  // its key follows on the Navigation page, under the same heading
  {
    path: 'settings.hotkey.enabled',
    category: 'Navigation',
    section: 'Quick access',
    label: 'Global shortcut',
    kind: 'boolean',
  },
  {
    path: 'settings.previews.thumbnailSize',
    category: 'Previews',
    label: 'Thumbnail size',
    kind: 'choice',
    choices: [
      ['128', '128 px'],
      ['256', '256 px'],
      ['384', '384 px'],
      ['512', '512 px'],
    ],
  },
  {
    path: 'settings.previews.textFontSize',
    category: 'Previews',
    label: 'Text size',
    kind: 'number',
    unit: 'px',
    min: 8,
    max: 32,
  },
  {
    path: 'settings.previews.textLineHeight',
    category: 'Previews',
    label: 'Text line height',
    kind: 'number',
    unit: 'px',
    min: 12,
    max: 64,
  },
  {
    path: 'settings.previews.textWordWrap',
    category: 'Previews',
    label: 'Wrap preview text',
    kind: 'boolean',
  },
  {
    path: 'settings.previews.darkPages',
    category: 'Previews',
    label: 'Dark pages',
    detail:
      'PDF and Office pages in dark colors, photos as they are. Printing and exports keep the original.',
    kind: 'choice',
    choices: [
      ['off', 'Off'],
      ['on', 'On'],
      ['night', 'At night'],
      ['system', 'With macOS dark mode'],
    ],
  },
  {
    path: 'settings.previews.maxImagePixels',
    category: 'Previews',
    label: 'Image pixel limit',
    detail: 'Bigger images show a smaller copy.',
    kind: 'number',
    unit: 'pixels',
    shown: { unit: 'MP', per: 1_000_000 },
    min: 1000000,
    max: 128000000,
  },
  {
    path: 'settings.previews.maxModelMB',
    category: 'Previews',
    label: '3D file limit',
    unit: 'MB',
    kind: 'number',
    min: 16,
    max: 512,
  },
  {
    path: 'settings.previews.modelScrollDevice',
    category: 'Previews',
    label: '3D scroll device',
    detail:
      'A mouse wheel zooms a 3D model; a trackpad scroll pans it. Automatic tells them apart.',
    kind: 'choice',
    choices: [
      ['automatic', 'Automatic'],
      ['mouse', 'Mouse'],
      ['trackpad', 'Trackpad'],
    ],
  },
  {
    path: 'settings.terminalFont.fontFamily',
    category: 'Terminals',
    label: 'Font',
    detail: 'Menlo is used where this font is not installed.',
    kind: 'choice',
    choices: [
      ['Hack Nerd Font Mono', 'Hack Nerd Font Mono'],
      ['MesloLGS NF', 'MesloLGS NF'],
      ['Menlo', 'Menlo'],
      ['SF Mono', 'SF Mono'],
      ['Monaco', 'Monaco'],
      ['JetBrains Mono', 'JetBrains Mono'],
      ['Fira Code', 'Fira Code'],
    ],
  },
  {
    path: 'settings.terminalFont.fontSize',
    category: 'Terminals',
    label: 'Font size',
    kind: 'number',
    min: 8,
    max: 48,
  },
  {
    path: 'settings.terminalFont.fontWeight',
    category: 'Terminals',
    label: 'Font weight',
    kind: 'choice',
    choices: [
      ['normal', 'Regular'],
      ['bold', 'Bold'],
    ],
  },
  {
    path: 'settings.terminalFont.lineHeight',
    category: 'Terminals',
    label: 'Line spacing',
    kind: 'choice',
    choices: [
      ['1', '1.0'],
      ['1.1', '1.1'],
      ['1.2', '1.2'],
      ['1.3', '1.3'],
      ['1.4', '1.4'],
      ['1.5', '1.5'],
      ['1.75', '1.75'],
      ['2', '2.0'],
    ],
  },
  {
    path: 'settings.terminalFont.letterSpacing',
    category: 'Terminals',
    label: 'Letter spacing',
    detail: 'Between characters.',
    unit: 'px',
    kind: 'number',
    min: 0,
    max: 8,
  },
  {
    path: 'settings.editor.fontSize',
    category: 'Editor',
    label: 'Font size',
    kind: 'number',
    min: 8,
    max: 48,
  },
  {
    path: 'settings.editor.lineHeight',
    category: 'Editor',
    label: 'Line height',
    unit: 'px',
    kind: 'number',
    min: 10,
    max: 96,
  },
  {
    path: 'settings.editor.fontFamily',
    category: 'Editor',
    label: 'Font',
    kind: 'choice',
    choices: [
      ['Menlo', 'Menlo'],
      ['SF Mono', 'SF Mono'],
      ['Monaco', 'Monaco'],
      ['Courier New', 'Courier New'],
      ['Andale Mono', 'Andale Mono'],
      ['JetBrains Mono', 'JetBrains Mono'],
      ['Fira Code', 'Fira Code'],
    ],
  },
  {
    path: 'settings.editor.tabSize',
    category: 'Editor',
    label: 'Tab size',
    kind: 'number',
    min: 1,
    max: 16,
  },
  {
    path: 'settings.editor.insertSpaces',
    category: 'Editor',
    label: 'Indent with spaces',
    kind: 'boolean',
  },
  {
    path: 'settings.editor.wordWrap',
    category: 'Editor',
    label: 'Wrap long lines',
    kind: 'boolean',
  },
  {
    path: 'settings.editor.lineNumbers',
    category: 'Editor',
    label: 'Show line numbers',
    kind: 'boolean',
  },
  {
    path: 'settings.editor.trimTrailingWhitespace',
    category: 'Editor',
    label: 'Trim trailing whitespace on save',
    kind: 'boolean',
  },
  {
    path: 'ui.space.color',
    category: 'Space',
    label: 'Space color',
    detail:
      'The color behind the planes; Automatic follows the appearance. A workspace can have its own: Workspace Look…, in the menu under its name in the title bar.',
    kind: 'color',
  },
  {
    path: 'ui.titlebar.visible',
    category: 'Space',
    label: 'Show title bar',
    detail: 'When hidden (⌥⌘T), move the pointer to the top of the window to show it.',
    kind: 'boolean',
  },
  {
    path: 'ui.space.backdrop',
    category: 'Space',
    label: 'Space background',
    detail:
      'Blur and Transparent show the desktop between planes. Transparent applies to new windows.',
    kind: 'choice',
    choices: [
      ['opaque', 'Solid'],
      ['blur', 'Blur'],
      ['clear', 'Transparent'],
    ],
  },
  {
    path: 'ui.space.backdropOpacity',
    category: 'Space',
    label: 'Space background opacity',
    unit: '%',
    detail: 'How much of the space’s color covers what is behind, when it is blurred or clear.',
    kind: 'number',
    min: 0,
    max: 100,
  },
  ...(
    [
      ['navigation', 'Window navigation'],
      ['newPlane', 'New files plane'],
      ['operations', 'File operations'],
      ['voice', 'Microphone'],
      ['commands', 'Commands'],
    ] as const
  ).map(([key, label]): SettingDefinition => ({
    path: `ui.titlebar.${key}`,
    category: 'Space',
    section: 'Title bar icons',
    label,
    detail:
      key === 'voice'
        ? 'Shows Ask Viewer by Voice in the title bar. Dictate stays in Commands.'
        : undefined,
    kind: 'boolean',
  })),
  {
    path: 'settings.tiling.splitWith',
    category: 'Space',
    section: 'Tiling',
    label: 'A split adds',
    detail: 'After the prefix key, % splits right and " splits down, and Space changes the layout.',
    kind: 'choice',
    choices: [
      ['same', 'A plane like the active one'],
      ['folder', 'A files plane'],
      ['terminal', 'A terminal plane'],
      ['scratch', 'A scratch plane'],
    ],
  },
  {
    path: 'settings.tiling.defaultLayout',
    category: 'Space',
    section: 'Tiling',
    label: 'Tiling starts as',
    kind: 'choice',
    choices: tileLayouts.map((layout): [string, string] => [layout, tileLayoutLabels[layout]]),
  },
  {
    path: 'settings.tour.dwell',
    category: 'Space',
    section: 'Tour',
    label: 'Time at each view',
    unit: 'ms',
    shown: { unit: 's', per: 1000, step: 0.1 },
    detail:
      'Each saved view shows this long. Stops with long captions stay longer. Esc stops a tour; a click pauses it.',
    kind: 'number',
    min: 500,
    max: 60000,
  },
  {
    path: 'settings.tour.duration',
    category: 'Space',
    section: 'Tour',
    label: 'Flight time',
    unit: 'ms',
    shown: { unit: 's', per: 1000, step: 0.1 },
    kind: 'number',
    min: 100,
    max: 10000,
  },
  {
    path: 'settings.tour.loop',
    category: 'Space',
    section: 'Tour',
    label: 'Start again after the last view',
    kind: 'boolean',
  },
  {
    path: 'ui.space.opening',
    category: 'Space',
    label: 'When opening a plane',
    kind: 'choice',
    choices: [
      ['face-on', 'Face the plane'],
      ['pair', 'Show linked pair'],
      ['dock', 'Dock the plane'],
    ],
  },
  ...(
    [
      ['grid', 'Show background grid'],
      // plurid's toolbar along the space's bottom: rotate, scale, translate
      ['toolbar', 'Show space toolbar'],
      ['minimap', 'Show minimap'],
    ] as const
  ).map(([key, label]) => ({
    path: 'ui.space.' + key,
    category: 'Space',
    label,
    kind: 'boolean' as const,
  })),
  {
    path: 'ui.space.minimapCorner',
    category: 'Space',
    label: 'Minimap corner',
    kind: 'choice',
    choices: [
      ['automatic', 'Automatic'],
      ['bottom-right', 'Bottom right'],
      ['bottom-left', 'Bottom left'],
      ['top-right', 'Top right'],
      ['top-left', 'Top left'],
    ],
  },
  ...(
    [
      ['minimapAuto', 'Minimap only with 3 or more planes'],
      ['viewcube', 'Show viewcube'],
      ['planeHeaders', 'Show plane headers'],
      ['dragging', 'Drag planes by their title'],
      ['resizing', 'Show resize handles'],
      ['origin', 'Show transform origin'],
    ] as const
  ).map(([key, label]) => ({
    path: 'ui.space.' + key,
    category: 'Space',
    label,
    kind: 'boolean' as const,
  })),
  ...headerControlKeys.map((key) => {
    const [label, detail] = headerControlLabels[key];
    return {
      path: headerControlPath(key),
      category: 'Space',
      section: planeToolbar.section,
      label,
      ...(detail ? { detail } : {}),
      kind: 'boolean' as const,
    };
  }),
  {
    path: 'settings.notifications.agents',
    category: 'Agents',
    section: 'Notifications',
    label: 'Notify when an agent finishes or needs you',
    detail:
      'A macOS notification for runs you start in Viewer, sessions a connected client reports and the conversations you let Viewer watch below.',
    kind: 'boolean',
  },
  {
    path: 'settings.notifications.spoken',
    category: 'Agents',
    section: 'Notifications',
    label: 'Say it aloud',
    detail:
      'The system voice says who, what happened and the project folder’s name, such as “Codex finished in Website”. It never reads an agent’s words or a conversation’s title.',
    kind: 'boolean',
  },
  {
    path: 'settings.search.includeIgnored',
    category: 'Search',
    label: 'Find files Git ignores',
    detail:
      'Off leaves out what a repository’s .gitignore names, such as build output. A search inside an ignored folder still finds its files.',
    kind: 'boolean',
  },
  {
    path: 'settings.search.indexLimitMB',
    category: 'Search',
    label: 'Index size limit',
    unit: 'MB',
    detail: 'Index names first. Stop adding files near this size. Enter 0 for no limit.',
    kind: 'number',
    min: 0,
    max: 1000000,
  },
  {
    path: 'settings.search.paused',
    category: 'Search',
    label: 'Pause background indexing',
    kind: 'boolean',
  },
  {
    path: 'settings.search.scanPaused',
    category: 'Search',
    section: 'Scans and photos',
    label: 'Pause reading scans and photos',
    detail:
      'Reading is turned on for each location below. Text that was already read stays searchable.',
    kind: 'boolean',
  },
  {
    path: 'settings.search.scanLimitMB',
    category: 'Search',
    section: 'Scans and photos',
    label: 'Largest scan or photo to read',
    unit: 'MB',
    kind: 'number',
    min: 1,
    max: 64,
  },
];
export function settingValue(value: unknown, path: string): unknown {
  let current = value;
  for (const key of path.split('.'))
    current =
      current && typeof current === 'object'
        ? (current as Record<string, unknown>)[key]
        : undefined;
  return current;
}

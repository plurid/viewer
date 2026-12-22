/** Settings: one scene for each section the catalog lists. */
import { categories } from '@/domain/preferences/catalog';
import { pageCall } from '@tests/native/runtime/page-function';
import { NewerBuildNeeded, scansRead } from '@tools/review/page';
import { reviewActions, sampleFolders } from '@tools/review/samples';
import type { ReviewArea, Scene } from '@tools/review/types';
import { coverageVariants, variant } from '@tools/review/variants';

/** The Shared Edge Rule and the owner's standards for a Settings page. */
const settingsPage = [
  'The section list keeps one line per section; the selected one is filled.',
  'Each row keeps its label left and its control at the shared edge; below 540 px the control goes under the label.',
  'No label, button or choice wraps; details may wrap under their label.',
  'The window keeps its size when the section changes.',
  'Paths show from ~.',
  'Number fields are plain fields with no spin arrows.',
  'Headings inside a page are smaller than the section’s title.',
];

/** What a section must also show, from the layout batch (audit section 5). */
const sectionRules: Record<string, readonly string[]> = {
  Models: [
    'Name, API key and Reasoning effort sit at the 180 px edge; Endpoint, Model and JSON fields take the full width with their labels above.',
    'The provider status is one line and its row keeps its height while it loads.',
  ],
  Shortcuts: [
    'Each shortcut button keeps its width; a “Used by …” message never grows its row.',
    'A recorded ⌘+ or ⌘ß displays the pressed key. An unsupported key keeps the recorder listening.',
  ],
  Speech: ['The hosted provider’s policy is one line; Name sits at the shared edge.'],
  Search: [
    'The index size limit, its unit and the setting for unlimited indexing stay together.',
    'The exclusion editor shows home paths beginning with ~/ and keeps folder names as entered.',
  ],
  Agents: [
    'A grant’s folder button shows the folder’s name, its path once below.',
    'Notifications has its own heading below the clients and the shared connection.',
  ],
};

const section = (category: string): Scene => ({
  id: 'settings-' + category.toLowerCase(),
  title: 'Settings: ' + category,
  mustBeTrue: [
    ...settingsPage,
    ...(sectionRules[category] ?? []),
    ...(category === 'Actions'
      ? ['Each of the seven sample commands has its own one-line disclosure row.']
      : []),
  ],
  setup: {
    folder: sampleFolders.samples,
    view: 'list',
    ...(category === 'Actions' ? { customActions: reviewActions } : {}),
  },
  covers: { commands: ['settings'], settings: [category] },
  async steps(page) {
    await page.settings(category);
    if (category === 'Search')
      await page.waitFor('input[aria-label="Index size limit in megabytes"]');
    if (category === 'Actions') {
      const commandRows = pageCall(() =>
        [
          ...document.querySelectorAll(
            '.settings-page details.settings-recipe:has(input[aria-label="Command name"]) > summary',
          ),
        ]
          .filter((row) =>
            row.checkVisibility({
              opacityProperty: true,
              visibilityProperty: true,
            }),
          )
          .map((row) => row.textContent.trim()),
      );
      // compared here, not in the page: these names are a person's, the same in every language
      await page.until(
        async () => {
          const present = new Set(await page.evaluate(commandRows));
          return reviewActions.map(({ name }) => name).filter((name) => !present.has(name));
        },
        (missing) => !missing.length,
        'Missing custom command rows',
        4000,
      );
    }
  },
});

const shellCommand: Scene = {
  id: 'settings-shell-command',
  title: 'Settings › Actions › Shell command editor',
  shows: ['custom.<id>'],
  mustBeTrue: [
    'Name, Execution and Executable use the shared Settings control edge, stacking below their labels in narrow space.',
    'Shell script fills its available width and the help names the arguments the script receives.',
    'Command and parameter labels stay on one line. The parameter name and label stay beside their fields.',
  ],
  setup: { folder: sampleFolders.samples, view: 'list', customActions: reviewActions },
  variants: coverageVariants,
  covers: { settings: ['Actions'] },
  focus: ['main.settings-page'],
  async steps(page) {
    await page.settings('Actions');
    await page.button('Print a Folder Label', '.settings-page');
    const script = 'details[open] textarea[aria-label="Command shell script"]';
    await page.scrollIntoView(script);
    await page.expectPresent(script, 'The Shell script field shows');
  },
};

const sequenceEditor: Scene = {
  id: 'settings-command-sequence',
  title: 'Settings › Actions › Command sequence',
  shows: ['custom.<id>'],
  mustBeTrue: [
    'The optional name is visible with its command line example.',
    'Each command has its own line. The first and last lines are readable.',
  ],
  setup: { folder: sampleFolders.samples, view: 'list', customActions: reviewActions },
  variants: coverageVariants,
  covers: { settings: ['Actions'] },
  focus: ['main.settings-page'],
  async steps(page) {
    await page.settings('Actions');
    await page.button('Refresh and Select', '.settings-page');
    const name = 'details[open] input[aria-label="Sequence command name"]';
    const lines = 'details[open] textarea[aria-label="Command sequence"]';
    await page.scrollIntoView(lines);
    await page.expectFullyVisible(name, 'The command name shows');
    await page.expectFullyVisible(lines, 'The commands are readable');
  },
};

const workflowEditor: Scene = {
  id: 'settings-workflow-editor',
  title: 'Settings › Actions › Workflow editor',
  shows: ['custom.<id>'],
  mustBeTrue: [
    'The two steps show in order, with a full-width built-in line and a program choice.',
    'Step actions stay on one line. The first step cannot move up and the last cannot move down.',
    'Both add-step actions stay reachable below the steps. A second press closes the program menu.',
  ],
  setup: { folder: sampleFolders.samples, view: 'list', customActions: reviewActions },
  variants: coverageVariants,
  covers: { settings: ['Actions'] },
  focus: ['main.settings-page'],
  async steps(page) {
    await page.settings('Actions');
    await page.button('Review Workflow', '.settings-page');
    await page.scrollIntoView('.command-workflow-editor');
    const program = 'button[aria-label="Workflow step 2"]';
    const menu = '.choice-menu[aria-label="Workflow step 2"]';
    await page.click(program);
    await page.waitFor(menu);
    await page.expectGap(menu + ' .context-menu', program, 4, 'The menu clears its button');
    await page.pressAt(program);
    await page.gone(menu);
    await page.expectPresent('input[aria-label="Workflow line 1"]', 'The built-in line shows');
    await page.expectPresent(program, 'The program choice shows');
  },
};

const scans: Scene = {
  id: 'settings-scans',
  title: 'Settings › Search › Scans and photos',
  shows: ['setting.settings.search.scanPaused'],
  mustBeTrue: [
    'Contents and Scans and photos stand beside the location, each on one line, both on.',
    'A line says how many scans and photos were read; nothing is still to be read.',
    'Pause and the largest file to read have a heading of their own, their controls at the shared edge.',
  ],
  // the location is the sample home, so its two boxes show
  setup: { folder: sampleFolders.forms, view: 'list', readScans: '' },
  variants: coverageVariants,
  covers: { settings: ['Search'] },
  async steps(page) {
    await page.settings('Search');
    await scansRead(page);
    await page.scrollIntoView('.settings-note[role="status"]');
    await page.expectPresent('.settings-note[role="status"]', 'The line says how many were read.');
  },
};

const license: Scene = {
  id: 'settings-license',
  title: 'Settings › License',
  shows: ['license-key'],
  mustBeTrue: [
    ...settingsPage,
    'License shows the trial time or the saved license status. The key entry and its label are together.',
    'The key field fills its row. Buy Viewer and Save License Key stay reachable while the page scrolls.',
  ],
  setup: { folder: sampleFolders.samples, view: 'list' },
  variants: coverageVariants,
  covers: { settings: ['License'] },
  async steps(page) {
    await page.settings();
    try {
      await page.button('License', 'nav[aria-label="Settings categories"]');
    } catch {
      throw new NewerBuildNeeded('A direct build with License configured.');
    }
    await page.waitFor('.license-status');
    await page.expectFillsRow(
      '.license-key-field textarea',
      '.license-key-field',
      'The key fills its row',
    );
  },
};

const agentNotifications: Scene = {
  id: 'settings-agent-notifications',
  title: 'Settings › Agents › Notifications',
  shows: ['setting.settings.notifications.agents'],
  mustBeTrue: [
    'The two switches and the two watch switches keep their labels on one line and their controls at the shared edge.',
    'With notifications off, each watch switch is unavailable, its detail ends with “Needs notifications on.” and Send Test Notification is unavailable.',
    'With notifications on, each watch detail ends with “A system dialog asks you to confirm.” and Send Test Notification is available.',
    'Send Test Notification stays on one line under the last watch switch.',
  ],
  setup: { folder: sampleFolders.samples, view: 'list' },
  variants: [
    variant('wide', 'dark', { notifications: 'off' }),
    variant('narrow', 'light', { notifications: 'off' }),
    variant('wide', 'light', { notifications: 'on' }),
    variant('narrow', 'dark', { notifications: 'on' }),
  ],
  covers: { settings: ['Agents'] },
  focus: ['main.settings-page'],
  async steps(page, variant) {
    await page.settings('Agents');
    const setting = '[data-setting-path="settings.notifications.agents"]';
    await page.needs(setting, 'Settings › Agents › Notifications.');
    const watch = '[data-watch-source="claude"]';
    await page.waitFor(watch);
    if (variant.data.notifications === 'on') {
      await page.click(setting + ' input[type="checkbox"]');
      await page.waitFor(watch + ' input:not(:disabled)');
    }
    const test = '[data-notice-actions] button';
    await page.scrollIntoView(test);
    await page.expectFullyVisible(watch, 'The Claude Code watch switch shows');
    await page.expectFullyVisible(test, 'Send Test Notification shows');
    await page.expectAligned(
      '[data-watch-source="codex"] input',
      watch + ' input',
      'right',
      'The watch switches share one edge',
    );
  },
};

const inRomanian: Scene = {
  id: 'romanian',
  title: 'The window and a menu in Romanian',
  shows: ['setting.settings.language'],
  mustBeTrue: [
    'Every label, heading and date heading reads in Romanian; file names stay as they are.',
    'ș and ț have a comma below, not a cedilla.',
    'No label is cut short, and no column heading touches the next.',
  ],
  language: 'ro',
  setup: { folder: sampleFolders.samples, view: 'list', sidebar: true },
  async steps(page) {
    await page.select(page.path(sampleFolders.samples, 'Notes.txt'));
    await page.expectText('Data modificării', 'The date column’s heading');
    await page.expectText('Dimensiune', 'The size column’s heading');
  },
};

export const settings: ReviewArea = {
  id: 'settings',
  title: 'Settings',
  scenes: [
    ...categories.map(section),
    agentNotifications,
    shellCommand,
    sequenceEditor,
    workflowEditor,
    scans,
    license,
    inRomanian,
  ],
};

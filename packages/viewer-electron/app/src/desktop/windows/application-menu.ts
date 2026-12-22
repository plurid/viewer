import { tr } from '@/domain/language/text';
import { Menu, app, BrowserWindow, shell } from 'electron';
import { showViewerMessage } from '@/desktop/native/native-confirmation';
import type { MenuItemConstructorOptions } from 'electron';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { ApplicationSettings } from '@/domain/services';
import type { UIPreferences } from '@/domain/contracts';
import { accelerator, resolvedShortcut, shortcutFor } from '@/domain/preferences/shortcuts';
import { normalizePreferences } from '@/domain/preferences/ui';
import { planeAlignments, planeSizePresets } from '@/domain/workspaces/plane-layout';

/** The window chrome the View menu names by its state, as the focused window has it. */
export interface MenuChrome {
  windowNavigation: boolean;
  titleBar: boolean;
  spaceToolbar: boolean;
  minimap: boolean;
  viewcube: boolean;
  grid: boolean;
}
/** The focused window's chrome; none before a window opens, when the menu names the defaults. */
export function menuChrome(ui: UIPreferences | undefined): MenuChrome | undefined {
  return (
    ui && {
      windowNavigation: ui.sidebar.visible,
      titleBar: ui.titlebar.visible,
      spaceToolbar: ui.space.toolbar,
      minimap: ui.space.minimap,
      viewcube: ui.space.viewcube,
      grid: ui.space.grid,
    }
  );
}
const defaultChrome = menuChrome(normalizePreferences())!;
// a Mac menu says what choosing the item does: Hide Sidebar while it shows, Show Sidebar while not
const showOrHide = (shown: boolean, hide: string, show: string) => (shown ? hide : show);

/**
 * Build native menus from the same command IDs and shortcuts as the renderer. `quit` learns
 * whether ⌘Q or a click chose Quit: the key asks for a second press (quit-shortcut.ts).
 */
export function installApplicationMenu(
  settings: ApplicationSettings | undefined,
  command: (id: string) => () => void,
  diagnosticFile: string,
  quit: (byShortcut: boolean) => void,
  licenseVisible = false,
  copyReport: () => void = () => {},
  chrome?: MenuChrome,
): void {
  // each item's key as the keymap has it: as the person set it, else as shipped, unless they gave
  // the shipped key to something else; before settings are read, as shipped
  const keyOf = (id: string) =>
    accelerator(settings ? resolvedShortcut(settings, id) : shortcutFor(undefined, id));
  const quitItem: MenuItemConstructorOptions = {
    label: tr('Quit Viewer'),
    accelerator: 'CmdOrCtrl+Q',
    click: (_item, _window, event) => quit(!!event.triggeredByAccelerator),
  };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin'
        ? [
            {
              role: 'appMenu' as const,
              submenu: [
                { role: 'about' as const, label: tr('About Viewer') },
                { label: tr('Acknowledgments'), click: command('acknowledgements') },
                // the App Store updates its edition
                ...(process.mas
                  ? []
                  : [{ label: tr('Check for Updates…'), click: command('check-for-updates') }]),
                ...(licenseVisible && !process.mas
                  ? [{ label: tr('License Key…'), click: command('license-key') }]
                  : []),
                { type: 'separator' as const },
                {
                  label: tr('Settings…'),
                  accelerator: keyOf('settings'),
                  click: command('settings'),
                },
                { type: 'separator' as const },
                { role: 'services' as const, label: tr('Services') },
                { type: 'separator' as const },
                { role: 'hide' as const, label: tr('Hide Viewer') },
                { role: 'hideOthers' as const, label: tr('Hide Others') },
                { role: 'unhide' as const, label: tr('Show All') },
                { type: 'separator' as const },
                quitItem,
              ],
            },
          ]
        : []),
      {
        label: tr('File'),
        submenu: [
          {
            label: tr('New Window'),
            accelerator: keyOf('new-native-window'),
            click: command('new-native-window'),
          },
          {
            label: tr('New Files Plane'),
            accelerator: keyOf('new-root-folder'),
            click: command('new-root-folder'),
          },
          {
            label: tr('New Scratch Plane'),
            accelerator: keyOf('new-scratch-plane'),
            click: command('new-scratch-plane'),
          },
          {
            label: tr('New Terminal Plane'),
            accelerator: keyOf('new-terminal-plane'),
            click: command('new-terminal-plane'),
          },
          { label: tr('Start Local Server'), click: command('start-local-server') },
          {
            label: tr('Open Folder…'),
            accelerator: keyOf('choose-folder'),
            click: command('choose-folder'),
          },
          { label: tr('Open Recent…'), click: command('recent-files') },
          {
            label: tr('New Folder…'),
            accelerator: keyOf('new-folder'),
            click: command('new-folder'),
          },
          {
            label: tr('Open Selection'),
            accelerator: keyOf('open-selection'),
            click: command('open-selection'),
          },
          { label: tr('Open in Default App'), click: command('open-default') },
          { label: tr('Open With…'), click: command('open-with') },
          { label: tr('Quick Preview'), click: command('quick-preview') },
          {
            label: tr('Get Info…'),
            accelerator: keyOf('info'),
            click: command('info'),
          },
          { label: tr('Calculate Size'), click: command('calculate-size') },
          { type: 'separator' },
          {
            label: tr('Edit Text'),
            accelerator: keyOf('edit-file'),
            click: command('edit-file'),
          },
          {
            label: tr('Save'),
            accelerator: keyOf('save-file'),
            click: command('save-file'),
          },
          {
            label: tr('Save As…'),
            accelerator: keyOf('save-file-as'),
            click: command('save-file-as'),
          },
          { label: tr('Revert to Saved…'), click: command('revert-file') },
          { type: 'separator' },
          { label: tr('Create Project…'), click: command('project-create') },
          { label: tr('Workflows…'), click: command('workflows') },
          { label: tr('Open Project…'), click: command('project-open') },
          { label: tr('Save Project'), click: command('project-save') },
          { label: tr('Reload Project…'), click: command('project-reload') },
          { type: 'separator' },
          {
            label: tr('Duplicate'),
            accelerator: keyOf('duplicate'),
            click: command('duplicate'),
          },
          { label: tr('Copy To…'), click: command('copy-to') },
          { label: tr('Move To…'), click: command('move-to') },
          {
            label:
              settings?.browsing.confirmTrash === false
                ? tr('Move to Trash')
                : tr('Move to Trash…'),
            accelerator: keyOf('trash'),
            click: command('trash'),
          },
          { type: 'separator' },
          { label: tr('File Operations'), click: command('recent-operations') },
          { type: 'separator' },
          { role: 'close', label: tr('Close Window') },
        ],
      },
      {
        label: tr('Edit'),
        submenu: [
          {
            label: tr('Undo'),
            accelerator: keyOf('undo-file'),
            click: command('undo-file'),
          },
          {
            label: tr('Redo'),
            accelerator: keyOf('redo-file'),
            click: command('redo-file'),
          },
          { type: 'separator' },
          {
            label: tr('Cut'),
            accelerator: keyOf('cut'),
            click: command('cut'),
          },
          {
            label: tr('Copy'),
            accelerator: keyOf('copy'),
            click: command('copy'),
          },
          {
            label: tr('Paste'),
            accelerator: keyOf('paste'),
            click: command('paste'),
          },
          {
            label: tr('Move Copied Items Here'),
            accelerator: keyOf('paste-move'),
            click: command('paste-move'),
          },
          {
            label: tr('Select All'),
            accelerator: keyOf('select-all'),
            click: command('select-all'),
          },
        ],
      },
      {
        label: tr('View'),
        submenu: [
          {
            label: tr('Commands…'),
            accelerator: keyOf('palette'),
            click: command('palette'),
          },
          {
            label: tr('Overview'),
            click: command('overview'),
          },
          {
            label: tr('Find File…'),
            accelerator: keyOf('find-file'),
            click: command('find-file'),
          },
          {
            label: tr('Go to Folder…'),
            accelerator: keyOf('go-to'),
            click: command('go-to'),
          },
          {
            label: showOrHide(
              (chrome ?? defaultChrome).windowNavigation,
              tr('Hide Window Navigation'),
              tr('Show Window Navigation'),
            ),
            accelerator: keyOf('toggle-sidebar'),
            click: command('toggle-sidebar'),
          },
          {
            label: showOrHide(
              (chrome ?? defaultChrome).titleBar,
              tr('Hide Title Bar'),
              tr('Show Title Bar'),
            ),
            accelerator: keyOf('toggle-titlebar'),
            click: command('toggle-titlebar'),
          },
          // every setting is a command: the space's own chrome, here too
          {
            label: showOrHide(
              (chrome ?? defaultChrome).spaceToolbar,
              tr('Hide Space Toolbar'),
              tr('Show Space Toolbar'),
            ),
            accelerator: keyOf('setting.ui.space.toolbar'),
            click: command('setting.ui.space.toolbar'),
          },
          {
            label: showOrHide(
              (chrome ?? defaultChrome).minimap,
              tr('Hide Minimap'),
              tr('Show Minimap'),
            ),
            accelerator: keyOf('setting.ui.space.minimap'),
            click: command('setting.ui.space.minimap'),
          },
          {
            label: showOrHide(
              (chrome ?? defaultChrome).viewcube,
              tr('Hide Viewcube'),
              tr('Show Viewcube'),
            ),
            accelerator: keyOf('setting.ui.space.viewcube'),
            click: command('setting.ui.space.viewcube'),
          },
          {
            label: showOrHide(
              (chrome ?? defaultChrome).grid,
              tr('Hide Background Grid'),
              tr('Show Background Grid'),
            ),
            accelerator: keyOf('setting.ui.space.grid'),
            click: command('setting.ui.space.grid'),
          },
          // a plane's and a folder's own state lives in the window: the menu names both ways
          { label: tr('Show or Hide Plane Navigation'), click: command('plane-sidebar') },
          { label: tr('View Side by Side'), click: command('view-side-by-side') },
          { label: tr('View Stacked'), click: command('view-stacked') },
          {
            label: tr('Size & Position'),
            submenu: [
              { label: tr('Move Plane'), click: command('plane-move') },
              { label: tr('Resize Plane'), click: command('plane-resize') },
              { label: tr('Fill Workspace'), click: command('plane-fill') },
              { type: 'separator' },
              ...(['width', 'height'] as const).map((axis) => ({
                label: axis === 'width' ? tr('Width') : tr('Height'),
                submenu: planeSizePresets.map((preset) => ({
                  label:
                    axis === 'width'
                      ? tr('{size} Width', { size: tr(preset.label) })
                      : tr('{size} Height', { size: tr(preset.label) }),
                  click: command(`plane-${axis}-${preset.id}`),
                })),
              })),
              {
                label: tr('Position'),
                submenu: planeAlignments.map((alignment) => ({
                  label: tr(alignment.label),
                  click: command(`plane-align-${alignment.id}`),
                })),
              },
            ],
          },
          {
            label: tr('Show or Hide Hidden Files'),
            accelerator: keyOf('toggle-hidden'),
            click: command('hidden'),
          },
          { type: 'separator' },
          {
            label: tr('Frame All Planes'),
            accelerator: keyOf('frame-all'),
            click: command('frame-all'),
          },
          {
            label: tr('Dock Plane or Reveal Space'),
            accelerator: keyOf('dock'),
            click: command('dock'),
          },
          {
            label: tr('Undo Arrangement'),
            accelerator: keyOf('undo-arrangement'),
            click: command('undo-arrangement'),
          },
          {
            label: tr('Redo Arrangement'),
            accelerator: keyOf('redo-arrangement'),
            click: command('redo-arrangement'),
          },
          { label: tr('Arrange Planes Horizontally'), click: command('arrange-horizontal') },
          { label: tr('Arrange Planes Vertically'), click: command('arrange-vertical') },
          { type: 'separator' },
          ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' as const }]),
          { role: 'togglefullscreen', label: tr('Toggle Full Screen') },
        ],
      },
      {
        label: tr('Actions'),
        submenu: [
          ...(settings?.customActions || [])
            .toSorted((a, b) => a.order - b.order)
            .map((action) => ({
              label: action.name,
              accelerator: accelerator(action.shortcut),
              click: command('custom.' + action.id),
            })),
          ...(settings?.recipes || []).map((recipe) => ({
            label: recipe.name + '…',
            accelerator: accelerator(recipe.shortcut || ''),
            click: command('recipe.' + recipe.id),
          })),
          { type: 'separator' as const },
          { label: tr('Action Tasks…'), click: command('tasks') },
        ],
      },
      {
        label: tr('Workspace'),
        submenu: [
          { label: tr('Change Workspace…'), click: command('change-workspace') },
          { label: tr('New Workspace…'), click: command('new-workspace') },
          { label: tr('Close Workspace'), click: command('close-workspace') },
          { label: tr('Reset to Definition…'), click: command('reset-workspace') },
          { label: tr('Save to Definition'), click: command('save-workspace-definition') },
          { label: tr('Save as Definition…'), click: command('save-workspace-as-definition') },
          { label: tr('Edit Workspace Definitions'), click: command('edit-workspace-definitions') },
          { label: tr('Rename Workspace…'), click: command('rename-workspace') },
          { label: tr('Delete Workspace…'), click: command('delete-workspace') },
          { label: tr('Undo Workspace Deletion'), click: command('restore-workspace') },
          { type: 'separator' },
          { label: tr('Backup and Restore…'), click: command('personal-backup') },
        ],
      },
      { role: 'windowMenu', label: tr('Window') },
      {
        role: 'help',
        label: tr('Help'),
        submenu: [
          { label: tr('Viewer Help'), click: command('help') },
          { label: tr('What Can I Do Here?'), click: command('capabilities') },
          { label: tr('Commands…'), click: command('palette') },
          { type: 'separator' },
          // the pages ship with Viewer and open in a Help plane: no network
          { label: tr('Getting Started'), click: command('help-getting-started') },
          { label: tr('Keyboard Shortcuts'), click: command('help-keyboard-shortcuts') },
          { type: 'separator' },
          { label: tr('Copy Report…'), click: copyReport },
          {
            label: tr('Report an Issue…'),
            click: () => void shell.openExternal('https://github.com/plurid/viewer/issues'),
          },
          {
            label: tr('Viewer Website'),
            click: () => void shell.openExternal('https://plurid.com/viewer'),
          },
          { type: 'separator' },
          {
            // A local file the person can attach to a support request if they choose.
            label: tr('Show Diagnostic Log'),
            click: () => {
              if (existsSync(diagnosticFile)) shell.showItemInFolder(diagnosticFile);
              else
                void showViewerMessage(BrowserWindow.getFocusedWindow() ?? undefined, {
                  type: 'info',
                  message: tr('No problems have been recorded.'),
                  detail: tr(
                    'Viewer keeps a local log of errors here for support. It is never sent.',
                  ),
                });
            },
          },
          {
            // Native crash reports stay on this Mac: the reporter never uploads them.
            label: tr('Show Crash Reports'),
            click: () => {
              const folder = app.getPath('crashDumps');
              if (crashReported(folder)) void shell.openPath(folder);
              else
                void showViewerMessage(BrowserWindow.getFocusedWindow() ?? undefined, {
                  type: 'info',
                  message: tr('No crash reports have been recorded.'),
                  detail: tr(
                    'Viewer keeps reports of native crashes on this Mac. They are never sent.',
                  ),
                });
            },
          },
        ],
      },
    ]),
  );
}
/** Whether Crashpad has written a report: its completed and pending folders hold the dumps. */
function crashReported(folder: string): boolean {
  return ['completed', 'pending'].some((name) => {
    try {
      return readdirSync(path.join(folder, name)).some((file) => file.endsWith('.dmp'));
    } catch {
      return false;
    }
  });
}

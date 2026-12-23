import { tr } from '@/domain/language/text';
import { effectiveWindowUI } from '@/renderer/state/effective-ui';
import { changeSetting } from './settings';
import { activeWorkspace, announce, changeWorkspace, getState } from '@/renderer/state/store';
import { copyPathCommand } from '@/renderer/commands/copy-path';
import type { CommandDefinition } from '@/renderer/commands/registry';
import { requestProject, type ProjectCommand } from '@/renderer/workspace/projects';
import type { WindowScopes } from './scope';
import { sendWindowEvent } from '@/renderer/app/window-events';
import { clearRecentFiles } from '@/renderer/state/recent-files';
import { clearRecentFolders } from '@/renderer/state/places';

/** Projects, opening places, the palette, settings and navigation chrome. */
export function navigationCommands({
  actions,
  state,
  space,
  windowScope,
  paneScope,
  sidebar,
}: WindowScopes): CommandDefinition[] {
  const ui = effectiveWindowUI(state);
  const commands: CommandDefinition[] = [
    {
      id: 'clear-recent-folders',
      label: 'Clear Recent Folders',
      group: 'Navigation',
      icon: 'close',
      aliases: ['clear folder history', 'forget frequent folders'],
      when: (context) =>
        (windowScope(context) || (sidebar(context) && context.sidebar?.section === 'recents')) &&
        (state.saved.recents.length > 0 || Object.keys(state.saved.visits ?? {}).length > 0),
      run: clearRecentFolders,
    },
    {
      id: 'recent-files',
      label: 'Recent Files…',
      group: 'Navigation',
      icon: 'clock',
      aliases: ['open recent', 'recently opened', 'recent documents', 'history'],
      remember: false,
      when: (context) => windowScope(context) && !!state.saved.recentFiles?.length,
      run: () => actions.palette('recent-files'),
    },
    {
      id: 'clear-recent-files',
      label: 'Clear Recent Files',
      group: 'Navigation',
      icon: 'close',
      aliases: ['clear file history', 'forget recent files'],
      when: (context) =>
        (windowScope(context) || (sidebar(context) && context.sidebar?.section === 'files')) &&
        !!state.saved.recentFiles?.length,
      run: clearRecentFiles,
    },
    {
      id: 'new-native-window',
      label: 'New Window',
      group: 'Window',
      icon: 'plus',
      aliases: ['independent window'],
      when: windowScope,
      run: () => window.viewer.newWindow(),
    },
    {
      id: 'restore-window',
      label: 'Restore Normal Window Placement',
      group: 'Window',
      icon: 'restore',
      aliases: ['drop down', 'hotkey window'],
      when: windowScope,
      run: () => window.viewer.restoreWindow(),
    },
    ...(
      [
        ['create', 'Create Project…'],
        ['open', 'Open Project…'],
        ['save', 'Save Project'],
        ['reload', 'Reload Project…'],
        ['close', 'Close project'],
        ['arrangements', 'Saved Arrangements…'],
        ['bindings', 'Project Folders…'],
      ] as [ProjectCommand, string][]
    ).map(([command, label]) => ({
      id: 'project-' + command,
      label,
      group: 'Project',
      icon: 'folder' as const,
      aliases:
        command === 'close'
          ? ['close project', 'exit project', 'leave project']
          : ['project', command],
      when: () => actions.ready && (['create', 'open'].includes(command) || !!space.project),
      run: () => requestProject(command),
    })),
    {
      id: 'volumes',
      label: 'Volumes…',
      group: 'Navigation',
      icon: 'drive',
      aliases: ['disks', 'drives', 'eject', 'mounts'],
      when: () => state.bootstrap.platform === 'darwin',
      run: () => {
        sendWindowEvent('viewer:volumes');
      },
    },
    {
      ...copyPathCommand,
      when: (context) =>
        (['preview', 'sidebar'].includes(context.scope) ||
          (context.scope === 'window' && !!context.subject)) &&
        copyPathCommand.when(context),
    },
    {
      id: 'new-root-folder',
      label: 'New Files Plane',
      group: 'Plane',
      icon: 'plus',
      // its key is the keymap's (⌘N), as every command's in it
      // "new folder plane", its earlier name, whole: "folder" alone still finds New Folder… first
      aliases: ['np', 'new plane', 'add plane', 'files plane', 'new folder plane', 'root'],
      primary: true,
      when: (context) =>
        ['window', 'workspace', 'folder', 'files', 'preview'].includes(context.scope) &&
        actions.ready &&
        space.panes.length < 200,
      run: (context) =>
        actions.workspace.newRootFolder({
          paneID: context.paneID,
          workspaceID: context.workspaceID,
        }),
    },
    {
      id: 'palette',
      label: 'Commands…',
      group: 'App',
      icon: 'command',
      shortcut: '⌘K',
      // opening the palette is not a command worth recalling, and recording it saved
      // preferences on every ⌘K
      remember: false,
      when: windowScope,
      run: () => actions.palette('commands'),
    },
    {
      id: 'command-line',
      label: 'Command Line…',
      group: 'App',
      icon: 'command',
      aliases: [':', 'ex', 'vim', 'command prompt'],
      remember: false,
      when: windowScope,
      run: () => actions.palette('line'),
    },
    {
      id: 'ask-in-words',
      label: 'Ask in Words…',
      group: 'App',
      icon: 'command',
      aliases: ['>', 'prompt', 'ai', 'model', 'natural language'],
      remember: false,
      when: windowScope,
      run: () => actions.palette('prompt'),
    },
    {
      id: 'palette-settings',
      label: 'Search Settings…',
      group: 'App',
      icon: 'settings',
      aliases: ['settings', 'preferences', 'options', 'configure'],
      remember: false,
      when: windowScope,
      run: () => actions.palette('settings'),
    },
    {
      id: 'dictate',
      label: 'Ask Viewer by Voice…',
      group: 'App',
      icon: 'microphone',
      aliases: ['speech', 'voice', 'microphone', 'talk', 'speak', 'dictate'],
      when: windowScope,
      run: () => {
        sendWindowEvent('viewer:dictate');
      },
    },
    {
      id: 'find-file',
      label: 'Find File…',
      group: 'Navigation',
      icon: 'search',
      aliases: ['ff', 'find', 'search'],
      shortcut: '⌘F',
      primary: true,
      when: windowScope,
      run: () => actions.palette('files'),
    },
    {
      id: 'choose-folder',
      label: 'Open Folder…',
      group: 'Navigation',
      icon: 'folder',
      aliases: ['of'],
      shortcut: '⇧⌘O',
      primary: true,
      when: windowScope,
      run: async () => {
        const path = await window.viewer.chooseFolder();
        if (path) await actions.workspace.openPath(path);
      },
    },
    {
      id: 'settings',
      label: 'Settings…',
      group: 'App',
      icon: 'settings',
      aliases: ['st', 'preferences', 'appearance', 'minimap', 'viewcube'],
      shortcut: '⌘,',
      when: windowScope,
      run: actions.settings,
    },
    ...(state.bootstrap.license
      ? [
          {
            id: 'license-key',
            label: 'License Key…',
            group: 'App',
            icon: 'settings' as const,
            aliases: ['buy viewer', 'trial', 'enter license'],
            when: windowScope,
            run: () => window.viewer.openSettings('license'),
          },
        ]
      : []),
    {
      id: 'install-viewer-cli',
      label: 'Install Viewer CLI',
      group: 'App',
      icon: 'terminal',
      aliases: ['install viewer', 'install cli', 'shell command', 'terminal launcher', 'PATH'],
      detail: 'Create ~/.local/bin/viewer to open files and folders from your terminal.',
      when: windowScope,
      run: async () => {
        const status = await window.viewer.shellCommand('install');
        if (status.problem) throw new Error(status.problem);
        if (!status.installed) throw new Error(tr('The Viewer CLI could not be installed.'));
        if (status.executable === false)
          throw new Error(
            tr(
              'The Viewer CLI exists but is not executable. Open Settings → Navigation to review it.',
            ),
          );
        announce(
          tr(
            'Viewer CLI is ready. Run viewer . in your terminal, or ~/.local/bin/viewer . if it is not on PATH.',
          ),
        );
      },
    },
    {
      id: 'show-in-finder-here',
      label: 'Show in Finder Opens Viewer',
      group: 'App',
      icon: 'folder',
      aliases: ['file viewer', 'default file manager', 'replace finder', 'reveal in finder'],
      detail: 'Files other apps show in Finder are shown in Viewer instead. Run it again to undo.',
      humanOnly: true,
      when: windowScope,
      run: async () => {
        const before = await window.viewer.fileViewer('status');
        if (!before.available)
          throw new Error(tr('This build of Viewer can’t take over Show in Finder.'));
        const after = await window.viewer.fileViewer(before.active ? 'off' : 'on');
        announce(
          after.active
            ? tr('Show in Finder in other apps now opens Viewer.')
            : tr('Show in Finder in other apps opens Finder again.'),
        );
      },
    },
    {
      id: 'toggle-sidebar',
      label: () =>
        ui.sidebar.visible ? tr('Hide Window Navigation') : tr('Show Window Navigation'),
      group: 'View',
      icon: 'sidebar',
      aliases: ['sb', 'window sidebar'],
      shortcut: '⌥⌘S',
      when: (context) => windowScope(context) || (sidebar(context) && !context.paneID),
      run: () =>
        changeSetting('ui.sidebar.visible', !effectiveWindowUI(getState()).sidebar.visible),
    },
    {
      id: 'toggle-titlebar',
      label: () => (ui.titlebar.visible ? tr('Hide Title Bar') : tr('Show Title Bar')),
      group: 'View',
      icon: 'titlebar',
      aliases: ['title bar', 'titlebar', 'chrome', 'toolbar', 'tb'],
      shortcut: '⌥⌘T',
      when: windowScope,
      run: () =>
        changeSetting('ui.titlebar.visible', !effectiveWindowUI(getState()).titlebar.visible),
    },
    {
      id: 'plane-sidebar',
      label: (context) =>
        context.folder?.sidebar?.visible !== false
          ? tr('Hide Plane Navigation')
          : tr('Show Plane Navigation'),
      group: 'Plane',
      icon: 'sidebar',
      aliases: ['ps', 'sidebar', 'navigation'],
      // the plane's own column: a server folder's plane has it too
      servers: true,
      when: (context) => paneScope(context) && !!context.folder,
      run: async (context) => {
        const pane = activeWorkspace().panes.find((pane) => pane.id === context.paneID);
        if (pane?.type !== 'folder') return;
        const owner = activeWorkspace().id;
        const visible = pane.sidebar?.visible === false;
        await changeSetting('ui.sidebar.inNewPlanes', visible);
        if (activeWorkspace().id !== owner) return;
        changeWorkspace((space) => ({
          ...space,
          panes: space.panes.map((pane) =>
            pane.type === 'folder'
              ? { ...pane, sidebar: { visible, width: pane.sidebar?.width ?? 210 } }
              : pane,
          ),
        }));
      },
    },
  ];
  commands.push({
    id: 'connect-server',
    label: 'Connect to Server…',
    group: 'Navigation',
    icon: 'folder',
    aliases: ['smb', 'network share', 'mount server'],
    when: windowScope,
    run: actions.connectServer,
  });
  commands.push({
    id: 'import-from-camera',
    label: 'Import from Phone or Camera…',
    group: 'Files',
    icon: 'image',
    aliases: ['iphone', 'ipad', 'import photos', 'image capture', 'sd card', 'camera roll'],
    humanOnly: true,
    when: (context) =>
      windowScope(context) &&
      getState().bootstrap.platform === 'darwin' &&
      !getState().settings.appStore,
    run: (context) => actions.importFromCamera(context.directory),
  });
  commands.push({
    id: 'find-tagged',
    label: 'Find Files with Tag…',
    group: 'Navigation',
    icon: 'search',
    aliases: ['tags', 'tagged files', 'finder tag', 'label'],
    when: (context) =>
      windowScope(context) && actions.ready && state.bootstrap.platform === 'darwin',
    run: actions.findTagged,
  });
  // a folder plane offers its own Go to folder…
  const activeFolder = () =>
    activeWorkspace().panes.some(
      (pane) => pane.id === getState().activePane && pane.type === 'folder',
    );
  commands.push({
    id: 'go-to',
    label: 'Go to Folder…',
    group: 'Navigation',
    icon: 'folder',
    shortcut: '⌘L',
    when: (context) => windowScope(context) && !activeFolder(),
    run: actions.goTo,
  });
  return commands;
}

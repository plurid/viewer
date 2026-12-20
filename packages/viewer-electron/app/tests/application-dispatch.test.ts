import type { MenuItemConstructorOptions } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import {
  activateApplication,
  createIndependentWindow,
  dispatchApplicationCommand,
  helpCommandPages,
} from '../src/desktop/windows/application-dispatch';
import { installApplicationMenu } from '../src/desktop/windows/application-menu';
import { WorkspaceSessions } from '../src/desktop/windows/workspace-sessions';
import { defaultSettings } from '../src/domain/services';

const nativeMenu = vi.hoisted(() => ({
  buildFromTemplate: vi.fn((template: MenuItemConstructorOptions[]) => template),
  setApplicationMenu: vi.fn(),
}));
vi.mock('electron', () => ({ Menu: nativeMenu, app: { isPackaged: true } }));

function menuWindow() {
  return {
    webContents: {
      undo: vi.fn(),
      redo: vi.fn(),
      cut: vi.fn(),
      copy: vi.fn(),
      paste: vi.fn(),
      selectAll: vi.fn(),
    },
  };
}

function menuHost() {
  return {
    openSettings: vi.fn(async (_focus?: string) => {}),
    newWindow: vi.fn(async () => {}),
    checkForUpdates: vi.fn(async () => {}),
    acknowledgements: vi.fn(async () => {}),
    focusedWindow: vi.fn<() => ReturnType<typeof menuWindow> | null>(() => null),
    settingsWindow: vi.fn<() => ReturnType<typeof menuWindow> | null>(() => null),
    workspaceCommand: vi.fn(),
    help: vi.fn(async (_command: string, _page: string) => {}),
  };
}

describe('native application menu dispatch', () => {
  it('opens the license page independently of Settings focus', async () => {
    const host = menuHost();
    await dispatchApplicationCommand('license-key', host);
    expect(host.openSettings).toHaveBeenCalledExactlyOnceWith('license');
    expect(host.workspaceCommand).not.toHaveBeenCalled();
  });

  it.each([false, true])('shows the License Key item only when enabled (%s)', (visible) => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' });
    try {
      installApplicationMenu(
        undefined,
        () => () => {},
        '/generated/diagnostics.log',
        vi.fn(),
        visible,
      );
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
    const template = nativeMenu.buildFromTemplate.mock.calls.at(-1)![0];
    const items = template[0]!.submenu as MenuItemConstructorOptions[];
    expect(items.some((item) => item.label === 'License Key…')).toBe(visible);
    expect(items.some((item) => item.label === 'Acknowledgments')).toBe(true);
  });

  it('names each View toggle by what choosing it does in the focused window', () => {
    const view = (chrome?: Parameters<typeof installApplicationMenu>[6]) => {
      installApplicationMenu(
        undefined,
        () => () => {},
        '/generated/diagnostics.log',
        vi.fn(),
        false,
        () => {},
        chrome,
      );
      const template = nativeMenu.buildFromTemplate.mock.calls.at(-1)![0];
      return (
        template.find((item) => item.label === 'View')!.submenu as MenuItemConstructorOptions[]
      )
        .map((item) => item.label)
        .filter(Boolean);
    };
    const shown = {
      windowNavigation: true,
      titleBar: true,
      spaceToolbar: true,
      minimap: true,
      viewcube: true,
      grid: true,
    };
    expect(view(shown)).toEqual(
      expect.arrayContaining([
        'Hide Window Navigation',
        'Hide Title Bar',
        'Hide Space Toolbar',
        'Hide Minimap',
        'Hide Viewcube',
        'Hide Background Grid',
      ]),
    );
    const hidden = view({ ...shown, titleBar: false, minimap: false });
    expect(hidden).toEqual(expect.arrayContaining(['Show Title Bar', 'Show Minimap']));
    expect(hidden).not.toContain('Hide Title Bar');
    // no label joins two actions with a slash, as no Mac menu does
    expect(view().filter((label) => label!.includes(' / '))).toEqual([]);
    expect(view()).toEqual(
      expect.arrayContaining([
        'Show Window Navigation',
        'Hide Title Bar',
        'Show Space Toolbar',
        'Hide Minimap',
        'Show Viewcube',
        'Hide Background Grid',
      ]),
    );
  });

  it('keeps the Store menu free of license and update actions', () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    const store = Object.getOwnPropertyDescriptor(process, 'mas');
    Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' });
    Object.defineProperty(process, 'mas', { configurable: true, value: true });
    try {
      installApplicationMenu(
        undefined,
        () => () => {},
        '/generated/diagnostics.log',
        vi.fn(),
        true,
      );
      const template = nativeMenu.buildFromTemplate.mock.calls.at(-1)![0];
      const items = template[0]!.submenu as MenuItemConstructorOptions[];
      expect(items.some((item) => item.label === 'License Key…')).toBe(false);
      expect(items.some((item) => item.label === 'Check for Updates…')).toBe(false);
    } finally {
      Object.defineProperty(process, 'platform', platform);
      if (store) Object.defineProperty(process, 'mas', store);
      else Reflect.deleteProperty(process, 'mas');
    }
  });
  it('uses Command N for a files plane, Shift Command N for a folder, as Finder does', () => {
    installApplicationMenu(undefined, () => () => {}, '/generated/diagnostics.log', vi.fn());
    const template = nativeMenu.buildFromTemplate.mock.calls.at(-1)![0];
    const items = template.find((item) => item.label === 'File')!
      .submenu as MenuItemConstructorOptions[];
    const key = (label: string) => items.find((item) => item.label === label)?.accelerator;
    expect(key('New Files Plane')).toBe('Command+N');
    expect(key('New Folder…')).toBe('Command+Shift+N');
    expect(key('New Window')).toBe('Command+Alt+N');
    // a key the person set, and a shipped key they gave to a recipe, as the keymap has them
    const settings = defaultSettings('/generated');
    installApplicationMenu(
      {
        ...settings,
        shortcuts: { 'new-root-folder': 'Cmd+Shift+N' },
        recipes: [
          {
            id: '6f1d1d5e-3c1f-4a43-9d2f-1d6a7d2f0a11',
            name: 'Rename photos',
            kind: 'batch-rename',
            formats: [],
            recursive: false,
            instructions: '',
            template: '{name}',
            data: 'names',
            shortcut: 'Cmd+Alt+N',
          },
        ],
      } as unknown as typeof settings,
      () => () => {},
      '/generated/diagnostics.log',
      vi.fn(),
    );
    const own = (
      nativeMenu.buildFromTemplate.mock.calls.at(-1)![0].find((item) => item.label === 'File')!
        .submenu as MenuItemConstructorOptions[]
    ).map((item) => [item.label, item.accelerator]);
    expect(Object.fromEntries(own)['New Files Plane']).toBe('Command+Shift+N');
    // no key: the menu shows none
    expect(Object.fromEntries(own)['New Folder…']).toBeFalsy();
    expect(Object.fromEntries(own)['New Window']).toBeFalsy();
  });
  it.each(['none', 'blurred-settings', 'settings', 'workspace'] as const)(
    'creates independent workspaces from the actual New Window menu with %s focused',
    async (focus) => {
      const sessions = new WorkspaceSessions();
      const original = sessions.open(1, '/generated/original');
      const created: string[] = [];
      let owner = 1;
      const create = vi.fn(async (workspaceID: string) => {
        sessions.open(++owner, '/generated/general-default', workspaceID);
        created.push(workspaceID);
        return { workspaceID };
      });
      const host = menuHost();
      const settings = menuWindow();
      if (focus !== 'none') host.settingsWindow.mockReturnValue(settings);
      if (focus === 'settings') host.focusedWindow.mockReturnValue(settings);
      if (focus === 'workspace') host.focusedWindow.mockReturnValue(menuWindow());
      host.newWindow.mockImplementation(async () => {
        await createIndependentWindow({
          available: () => true,
          prepare: async () => {},
          createWorkspace: () => sessions.create('/generated/general-default'),
          create,
        });
      });
      installApplicationMenu(
        undefined,
        (id) => () => dispatchApplicationCommand(id, host),
        '/generated/diagnostics.log',
        vi.fn(),
      );
      const template = nativeMenu.buildFromTemplate.mock.calls.at(-1)![0];
      const items = template.find((item) => item.label === 'File')!
        .submenu as MenuItemConstructorOptions[];
      const click = items.find((item) => item.label === 'New Window')!.click as () => Promise<void>;
      await click();
      await click();

      expect(created).toHaveLength(2);
      expect(new Set(created).size).toBe(2);
      expect(created).not.toContain(original.activeWorkspace);
      const state = sessions.snapshot()!;
      expect(state.workspaces).toHaveLength(3);
      expect(state.workspaces[0]!.panes[0]!.path).toBe('/generated/original');
      for (const id of created)
        expect(state.workspaces.find((space) => space.id === id)!.panes[0]!.path).toBe(
          '/generated/general-default',
        );
      expect(host.focusedWindow).not.toHaveBeenCalled();
      expect(host.workspaceCommand).not.toHaveBeenCalled();
    },
  );

  it('tells Quit whether ⌘Q or a click chose it', () => {
    const quit = vi.fn();
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' });
    try {
      installApplicationMenu(undefined, () => () => {}, '/generated/diagnostics.log', quit);
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
    const template = nativeMenu.buildFromTemplate.mock.calls.at(-1)![0];
    const items = template[0]!.submenu as MenuItemConstructorOptions[];
    const item = items.find((entry) => entry.label === 'Quit Viewer')!;
    expect(item).toMatchObject({ accelerator: 'CmdOrCtrl+Q' });
    expect(items.some((entry) => entry.role === 'quit')).toBe(false);
    const click = item.click as (item: unknown, window: unknown, event: object) => void;
    click(undefined, undefined, { triggeredByAccelerator: true });
    click(undefined, undefined, {});
    expect(quit.mock.calls).toEqual([[true], [false]]);
  });

  it('does not mistake two null window references for a focused Settings window', async () => {
    const host = menuHost();
    await dispatchApplicationCommand('copy', host);
    expect(host.workspaceCommand).toHaveBeenCalledExactlyOnceWith('copy');
  });

  it('keeps Settings editing local while application actions bypass Settings focus', async () => {
    const host = menuHost();
    const settings = menuWindow();
    host.focusedWindow.mockReturnValue(settings);
    host.settingsWindow.mockReturnValue(settings);
    await dispatchApplicationCommand('copy', host);
    await dispatchApplicationCommand('settings', host);
    await dispatchApplicationCommand('new-native-window', host);
    expect(settings.webContents.copy).toHaveBeenCalledOnce();
    expect(host.openSettings).toHaveBeenCalledOnce();
    expect(host.newWindow).toHaveBeenCalledOnce();
    expect(host.workspaceCommand).not.toHaveBeenCalled();
  });

  it('passes the focused workspace window to workspaceCommand without targeting peers', async () => {
    const workspace = menuWindow();
    const host = {
      ...menuHost(),
      isWorkspaceWindow: vi.fn(
        (candidate: ReturnType<typeof menuWindow>) => candidate === workspace,
      ),
    };
    host.focusedWindow.mockReturnValue(workspace);
    await dispatchApplicationCommand('trash', host);
    expect(host.workspaceCommand).toHaveBeenCalledExactlyOnceWith('trash', workspace);
  });

  it('routes Edit commands to a focused native page window and drops workspace commands', async () => {
    const workspace = menuWindow();
    const settings = menuWindow();
    const page = menuWindow();
    const host = {
      ...menuHost(),
      isWorkspaceWindow: vi.fn(
        (candidate: ReturnType<typeof menuWindow>) => candidate === workspace,
      ),
    };
    host.settingsWindow.mockReturnValue(settings);
    host.focusedWindow.mockReturnValue(page);
    await dispatchApplicationCommand('copy', host);
    await dispatchApplicationCommand('undo-file', host);
    await dispatchApplicationCommand('trash', host);
    await dispatchApplicationCommand('duplicate', host);
    expect(page.webContents.copy).toHaveBeenCalledOnce();
    expect(page.webContents.undo).toHaveBeenCalledOnce();
    expect(host.workspaceCommand).not.toHaveBeenCalled();
  });

  it('shows Help from Settings, a report or no window at all, and in the workspace in front', async () => {
    const workspace = menuWindow();
    const settings = menuWindow();
    const host = {
      ...menuHost(),
      isWorkspaceWindow: vi.fn(
        (candidate: ReturnType<typeof menuWindow>) => candidate === workspace,
      ),
    };
    host.settingsWindow.mockReturnValue(settings);
    // no window in front
    await dispatchApplicationCommand('help', host);
    host.focusedWindow.mockReturnValue(settings);
    await dispatchApplicationCommand('help-getting-started', host);
    await dispatchApplicationCommand('help-keyboard-shortcuts', host);
    expect(host.help.mock.calls).toEqual([
      ['help', 'guides/README.md'],
      ['help-getting-started', 'guides/getting-started.md'],
      ['help-keyboard-shortcuts', 'reference/shortcuts.md'],
    ]);
    expect(host.workspaceCommand).not.toHaveBeenCalled();
    // a workspace window in front shows the page itself
    host.focusedWindow.mockReturnValue(workspace);
    await dispatchApplicationCommand('help-getting-started', host);
    expect(host.workspaceCommand).toHaveBeenCalledExactlyOnceWith(
      'help-getting-started',
      workspace,
    );
    expect(host.help).toHaveBeenCalledTimes(3);
    // a command that only shares a name with something every object has is no Help command
    host.focusedWindow.mockReturnValue(null);
    await dispatchApplicationCommand('toString', host);
    expect(host.help).toHaveBeenCalledTimes(3);
    expect(helpCommandPages).toEqual({
      help: 'guides/README.md',
      'help-getting-started': 'guides/getting-started.md',
      'help-keyboard-shortcuts': 'reference/shortcuts.md',
    });
  });

  it('propagates application creation failure instead of falling back to a renderer command', async () => {
    const host = menuHost();
    host.newWindow.mockRejectedValue(new Error('Window unavailable'));
    await expect(dispatchApplicationCommand('new-native-window', host)).rejects.toThrow(
      'Window unavailable',
    );
    expect(host.workspaceCommand).not.toHaveBeenCalled();
  });

  it('does not allocate a workspace when quitting starts during preparation', async () => {
    let available = true;
    const createWorkspace = vi.fn(() => 'must-not-create');
    const create = vi.fn(async () => ({}));
    await createIndependentWindow({
      available: () => available,
      prepare: async () => {
        available = false;
      },
      createWorkspace,
      create,
    });
    expect(createWorkspace).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});

function activationWindow(minimized = false, destroyed = false) {
  const calls: string[] = [];
  return {
    calls,
    isDestroyed: () => destroyed,
    isMinimized: () => minimized,
    restore: vi.fn(() => calls.push('restore')),
    show: vi.fn(() => calls.push('show')),
    focus: vi.fn(() => calls.push('focus')),
  };
}

describe('Dock activation dispatch', () => {
  it.each([false, true])(
    'reveals an existing hidden window, restoring minimized state (%s)',
    async (minimized) => {
      const current = activationWindow(minimized);
      const createWindow = vi.fn(async () => activationWindow());
      await activateApplication({
        available: () => true,
        present: true,
        restoreHotkey: () => false,
        currentWindow: () => current,
        createWindow,
      });
      expect(current.calls).toEqual(minimized ? ['restore', 'show', 'focus'] : ['show', 'focus']);
      expect(createWindow).not.toHaveBeenCalled();
    },
  );

  it('keeps a recovered hotkey target focused instead of choosing the stale ordinary window', async () => {
    const currentWindow = vi.fn(() => activationWindow());
    const createWindow = vi.fn(async () => activationWindow());
    await activateApplication({
      available: () => true,
      present: true,
      restoreHotkey: () => true,
      currentWindow,
      createWindow,
    });
    expect(currentWindow).not.toHaveBeenCalled();
    expect(createWindow).not.toHaveBeenCalled();
  });

  it.each([undefined, activationWindow(false, true)])(
    'creates a window when the old target is absent or destroyed',
    async (current) => {
      const created = activationWindow();
      const createWindow = vi.fn(async () => created);
      await activateApplication({
        available: () => true,
        present: true,
        restoreHotkey: () => false,
        currentWindow: () => current,
        createWindow,
      });
      expect(createWindow).toHaveBeenCalledOnce();
      expect(created.calls).toEqual(['show', 'focus']);
    },
  );

  it('keeps background QA hidden and ignores activation while quitting', async () => {
    const current = activationWindow(true);
    const restoreHotkey = vi.fn(() => true);
    const createWindow = vi.fn(async () => activationWindow());
    const host = { present: false, restoreHotkey, currentWindow: () => current, createWindow };
    await activateApplication({ ...host, available: () => true });
    await activateApplication({ ...host, present: true, available: () => false });
    expect(restoreHotkey).not.toHaveBeenCalled();
    expect(current.calls).toEqual([]);
    expect(createWindow).not.toHaveBeenCalled();
  });
});

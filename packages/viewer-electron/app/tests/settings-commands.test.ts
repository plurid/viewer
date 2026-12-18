// @vitest-environment jsdom
/**
 * A command for every setting: each setting in Settings is also a command, in the
 * palette, the menus, a shortcut's reach and an agent's proposals: an on/off setting toggles, a choice
 * offers each of its values, and a number or colour opens Settings at it. A setting the workspace
 * window may not change itself (programs, Trash confirmation, limits) opens Settings at it instead.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { DesktopEvent } from '../src/domain/contracts';
import { SettingsWindow } from '../src/renderer/ui/settings/Settings';
import { settingCatalog } from '../src/domain/preferences/catalog';
import { agentCommandID } from '../src/domain/agents/safety';
import { getState, initialize } from '../src/renderer/state/store';
import { windowCommands } from '../src/renderer/commands/window';
import type { WindowActions } from '../src/renderer/commands/window-commands/scope';
import type { CommandContext } from '../src/renderer/commands/registry';
import { CommandRegistry } from '../src/renderer/commands/registry';
import { paletteRows, settingRows } from '../src/renderer/commands/palette-sections';
import { minimapCorners } from '../src/domain/preferences/ui';

const settingsPatch = vi.fn(async (patches: { path: string; value: unknown }[]) => {
  const snapshot = structuredClone(getState().settings);
  snapshot.revision++;
  for (const { path, value } of patches) {
    const keys = path.split('.').slice(1);
    let target = snapshot.settings as unknown as Record<string, unknown>;
    for (const key of keys.slice(0, -1)) target = target[key] as Record<string, unknown>;
    target[keys.at(-1)!] = value;
  }
  return snapshot;
});
const openSettings = vi.fn(async () => {});
beforeEach(() => {
  settingsPatch.mockClear();
  openSettings.mockClear();
  Object.assign(window, { viewer: { save: vi.fn(async () => {}), settingsPatch, openSettings } });
  initialize({ home: '/fixtures', platform: 'darwin', state: null, locations: [], openPaths: [] });
});
const controller: Record<string, unknown> = {
  parentPaneID: () => undefined,
  isDocked: () => false,
  arrangementHistory: () => ({ canUndo: false, canRedo: false }),
  hasRepeatedPreviews: () => false,
};
const actions = {
  workspace: new Proxy(controller, { get: (target, key: string) => target[key] ?? vi.fn() }),
  ready: true,
  tool: null,
} as unknown as WindowActions;
const context = { scope: 'window', workspaceID: '', selection: [] } as unknown as CommandContext;
const commands = () =>
  windowCommands(actions).filter((command) => command.id.startsWith('setting.'));
const find = (id: string) => {
  const command = commands().find((item) => item.id === id);
  if (!command) throw new Error('No command ' + id);
  return command;
};
const label = (id: string) => {
  const value = find(id).label;
  return typeof value === 'string' ? value : value(context);
};

describe('a command for every setting', () => {
  it('offers License Key only for a configured interactive build', async () => {
    expect(windowCommands(actions).some((command) => command.id === 'license-key')).toBe(false);
    initialize({
      home: '/fixtures',
      platform: 'darwin',
      state: null,
      locations: [],
      openPaths: [],
      license: { kind: 'trial', daysLeft: 30 },
    });
    const command = windowCommands(actions).find((item) => item.id === 'license-key')!;
    expect(command.label).toBe('License Key…');
    expect(command.when?.(context)).toBe(true);
    await command.run(context);
    expect(openSettings).toHaveBeenCalledWith('license');
  });
  it('covers each catalogued setting, but those with commands of their own', () => {
    const ids = new Set(commands().map((command) => command.id.split('=')[0]));
    const own = ['ui.sidebar.visible', 'ui.titlebar.visible'];
    for (const definition of settingCatalog) {
      if (own.includes(definition.path) || definition.path.startsWith('ui.list.')) continue;
      expect(ids.has('setting.' + definition.path), definition.path).toBe(true);
    }
    for (const path of own) expect(ids.has('setting.' + path)).toBe(false);
  });
  it('offers no update check command in the App Store build', () => {
    const updates = 'setting.settings.updates.checkAtLaunch';
    expect(label(updates)).toBe('Turn Off: Check for updates when Viewer opens');
    initialize({
      home: '/fixtures',
      platform: 'darwin',
      state: null,
      locations: [],
      openPaths: [],
      settings: { ...getState().settings, appStore: true },
    });
    expect(commands().some((command) => command.id === updates)).toBe(false);
    // the rest of the settings keep their commands
    expect(label('setting.ui.space.toolbar')).toBe('Show Space Toolbar');
  });
  it('shows a number with its unit, as its field in Settings does', () => {
    const value = (path: string) => find('setting.' + path).setting;
    expect(value('settings.tour.dwell')).toMatchObject({
      name: 'Tour › Time at each view',
      value: '3 s',
    });
    expect(value('settings.tour.duration')).toMatchObject({ value: '0.9 s' });
    expect(value('ui.space.backdropOpacity')).toMatchObject({ value: '60%' });
    expect(value('settings.previews.maxImagePixels')).toMatchObject({ value: '64 MP' });
    expect(value('settings.previews.maxModelMB')).toMatchObject({ value: '256 MB' });
    expect(value('settings.editor.tabSize')).toMatchObject({ value: '4' });
    expect(label('setting.settings.tour.duration')).toBe('Change Tour › Flight Time…');
  });
  it('toggles an on/off setting: the space toolbar, minimap and viewcube', async () => {
    // a first run is quiet: no space toolbar, the minimap automatic
    expect(label('setting.ui.space.toolbar')).toBe('Show Space Toolbar');
    await act(async () => find('setting.ui.space.toolbar').run(context));
    expect(getState().saved.ui.space.toolbar).toBe(true);
    expect(label('setting.ui.space.toolbar')).toBe('Hide Space Toolbar');
    await act(async () => find('setting.ui.space.toolbar').run(context));
    expect(getState().saved.ui.space.toolbar).toBe(false);
    expect(label('setting.ui.space.viewcube')).toBe('Show Viewcube');
    expect(label('setting.ui.space.minimapAuto')).toBe(
      'Turn Off: Minimap only with 3 or more planes',
    );
    expect(label('setting.ui.space.minimap')).toBe('Hide Minimap');
    await act(async () => find('setting.ui.space.minimap').run(context));
    expect(getState().saved.ui.space.minimap).toBe(false);
    expect(label('setting.ui.space.minimap')).toBe('Show Minimap');
    await act(async () => find('setting.ui.space.headerControls.back').run(context));
    expect(getState().saved.ui.space.headerControls.back).toBe(false);
    expect(label('setting.ui.space.headerControls.back')).toBe('Turn On: Plane toolbar › Back');
  });
  it('offers each value of a choice, the current one checked', async () => {
    expect(label('setting.ui.space.backdrop=blur')).toBe('Space background: Blur');
    expect(find('setting.ui.space.backdrop=opaque').icon).toBe('check');
    await act(async () => find('setting.ui.space.backdrop=blur').run(context));
    expect(getState().saved.ui.space.backdrop).toBe('blur');
    expect(find('setting.ui.space.backdrop=blur').icon).toBe('check');
    expect(label('setting.settings.editor.fontFamily=Menlo')).toBe('Editor › Font: Menlo');
  });
  it('offers Minimap corner as a palette choice beside Show minimap', async () => {
    const position = settingCatalog.findIndex((setting) => setting.path === 'ui.space.minimap');
    expect(settingCatalog[position + 1]).toMatchObject({
      path: 'ui.space.minimapCorner',
      category: 'Space',
      label: 'Minimap corner',
      kind: 'choice',
    });
    const registry = new CommandRegistry();
    registry.register('window', { context: () => context, definitions: commands });
    const rows = registry.discover();
    expect(paletteRows(rows, 'minimap corner', []).rows).toMatchObject([
      { label: 'Minimap corner', setting: { value: 'Automatic' } },
    ]);
    expect(settingRows(rows, 'Minimap corner: ').rows.map((row) => row.id)).toEqual(
      minimapCorners.map((corner) => `setting.ui.space.minimapCorner=${corner}`),
    );
    await act(async () => {
      expect(await registry.invoke('setting.ui.space.minimapCorner=bottom-left', {})).toBe(true);
    });
    expect(getState().saved.ui.space.minimapCorner).toBe('bottom-left');
    expect(find('setting.ui.space.minimapCorner=bottom-left').icon).toBe('check');
    expect(openSettings).not.toHaveBeenCalled();
  });
  it('changes settings the workspace may change, and opens Settings at the others', async () => {
    await act(async () => find('setting.settings.editor.wordWrap').run(context));
    expect(settingsPatch).toHaveBeenCalledWith(
      [{ path: 'settings.editor.wordWrap', value: true }],
      expect.any(Number),
    );
    expect(getState().settings.settings.editor.wordWrap).toBe(true);
    await act(async () => find('setting.settings.browsing.confirmTrash').run(context));
    expect(openSettings).toHaveBeenLastCalledWith('settings.browsing.confirmTrash');
    await act(async () => find('setting.settings.fileOpening.default=native').run(context));
    expect(openSettings).toHaveBeenLastCalledWith('settings.fileOpening.default');
    expect(settingsPatch).toHaveBeenCalledTimes(1);
  });
  it('opens Settings at a number or a colour', async () => {
    expect(label('setting.ui.space.backdropOpacity')).toBe('Change Space Background Opacity…');
    await act(async () => find('setting.ui.space.color').run(context));
    expect(openSettings).toHaveBeenLastCalledWith('ui.space.color');
  });
});

describe('Viewer CLI palette installation', () => {
  const install = () => {
    const command = windowCommands(actions).find((item) => item.id === 'install-viewer-cli');
    if (!command) throw new Error('Missing Viewer CLI installation command.');
    return command.run(context);
  };

  it('uses the existing installer and reports a usable launcher, including repeat installation', async () => {
    const shellCommand = vi.fn(async () => ({
      path: '/fixtures/.local/bin/viewer',
      installed: true,
      executable: true,
    }));
    Object.assign(window.viewer, { shellCommand });
    await install();
    await install();
    expect(shellCommand.mock.calls).toEqual([['install'], ['install']]);
    expect(getState()).toMatchObject({
      noticeKind: 'info',
      notice: expect.stringContaining('~/.local/bin/viewer .'),
    });
    expect(() => agentCommandID('install-viewer-cli', [])).toThrow();
  });

  it('preserves installer failure details instead of reporting success', async () => {
    Object.assign(window.viewer, {
      shellCommand: vi.fn(async () => ({
        path: '/fixtures/.local/bin/viewer',
        installed: false,
        problem: 'This path contains another command. It will be preserved.',
      })),
    });
    await expect(install()).rejects.toThrow('another command');
    expect(getState().notice).toBeNull();
  });

  it('does not claim a non-executable launcher is ready', async () => {
    Object.assign(window.viewer, {
      shellCommand: vi.fn(async () => ({
        path: '/fixtures/.local/bin/viewer',
        installed: true,
        executable: false,
      })),
    });
    await expect(install()).rejects.toThrow('not executable');
    expect(getState().notice).toBeNull();
  });
});

describe("an agent's setting commands", () => {
  it('may propose the view and presentation it may configure, and nothing else', () => {
    expect(agentCommandID('setting.ui.space.minimap', [])).toBe('setting.ui.space.minimap');
    expect(agentCommandID('setting.ui.space.backdrop=blur', [])).toBe(
      'setting.ui.space.backdrop=blur',
    );
    for (const id of [
      'setting.settings.browsing.confirmTrash',
      'setting.settings.fileOpening.default=native',
      // a number or colour opens Settings, for the person
      'setting.ui.space.backdropOpacity',
      'setting.ui.nothing',
    ])
      expect(() => agentCommandID(id, []), id).toThrow();
  });
});

describe('Settings, opened at a setting', () => {
  it('opens Models from a provider link instead of restoring the previous category', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    history.replaceState(null, '', '/?window=settings&category=Browsing&focus=settings.providers');
    let listener: ((event: DesktopEvent) => void) | undefined;
    const snapshot = structuredClone(getState().settings);
    Object.assign(window, {
      viewer: new Proxy(
        {
          settingsGet: async () => snapshot,
          onEvent: (next: typeof listener) => {
            listener = next;
            return () => {};
          },
          credentialsList: async () => [],
          providerPermissionList: async () => [],
        },
        { get: (target, key) => Reflect.get(target, key) ?? vi.fn(async () => undefined) },
      ),
    });
    const view = render(createElement(SettingsWindow));
    await waitFor(() => expect(view.getByRole('heading', { level: 1 }).textContent).toBe('Models'));
    act(() => listener?.({ type: 'settings-focus', path: 'settings.editor.wordWrap' }));
    await waitFor(() => expect(view.getByRole('heading', { level: 1 }).textContent).toBe('Editor'));
    act(() => listener?.({ type: 'settings-focus', path: 'settings.providers' }));
    await waitFor(() => expect(view.getByRole('heading', { level: 1 }).textContent).toBe('Models'));
    cleanup();
    history.replaceState(null, '', '/');
  });
  it('shows its category and marks its row, and moves to another when asked', async () => {
    history.replaceState(null, '', '/?window=settings&focus=ui.space.minimap');
    let listener: ((event: DesktopEvent) => void) | undefined;
    const snapshot = structuredClone(getState().settings);
    const stubs: Record<string, unknown> = {
      settingsGet: async () => snapshot,
      onEvent: (next: typeof listener) => {
        listener = next;
        return () => {};
      },
    };
    Object.assign(window, {
      viewer: new Proxy(stubs, {
        get: (target, key: string) => target[key] ?? vi.fn(async () => undefined),
      }),
    });
    Element.prototype.scrollIntoView = vi.fn();
    const view = render(createElement(SettingsWindow));
    await waitFor(() =>
      expect(
        view.container
          .querySelector('[data-setting-path="ui.space.minimap"]')
          ?.classList.contains('is-focused'),
      ).toBe(true),
    );
    expect(view.getByRole('heading', { level: 1 }).textContent).toBe('Space');
    act(() => listener?.({ type: 'settings-focus', path: 'settings.editor.wordWrap' }));
    await waitFor(() => expect(view.getByRole('heading', { level: 1 }).textContent).toBe('Editor'));
    cleanup();
    history.replaceState(null, '', '/');
  });
});

it('folds Plane toolbar into one row and opens both presets', () => {
  const registry = new CommandRegistry();
  registry.register('window', {
    context: () => context,
    definitions: () => windowCommands(actions),
  });
  const rows = registry.list({ ids: ['plane-toolbar.essential', 'plane-toolbar.full'] });
  for (const results of [settingRows(rows, ''), paletteRows(rows, 'plane toolbar', [])]) {
    expect(results.rows).toHaveLength(1);
    expect(results.rows[0]).toMatchObject({
      label: 'Plane toolbar',
      setting: { value: 'Essential' },
    });
  }
  expect(settingRows(rows, 'Plane toolbar: ').rows.map((row) => row.id)).toEqual([
    'plane-toolbar.essential',
    'plane-toolbar.full',
  ]);
});

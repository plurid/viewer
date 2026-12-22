// @vitest-environment jsdom
/**
 * Layout templates: a workspace's planes saved by kind and folder, with their tiling, in
 * config.jsonc; opening one adds those planes, tiled, to the workspace in view, anywhere.
 */
import { labelOf } from '@tests/command-label';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';
import type { Pane } from '@/domain/contracts';
import {
  captureTemplate,
  templatePath,
  type LayoutTemplate,
} from '@/domain/workspaces/layout-templates';
import { windowCommands } from '@/renderer/commands/window';
import type { WindowActions } from '@/renderer/commands/window-commands/scope';
import type { CommandContext } from '@/renderer/commands/registry';
import { activeWorkspace, getState, initialize, receiveSettings } from '@/renderer/state/store';
import { layoutTemplateSchema } from '@/desktop/preferences/settings-schema';

describe('a template', () => {
  const panes = [
    { id: 'a', type: 'folder', path: '/Users/me/Downloads' },
    { id: 'b', type: 'terminal', path: '/Users/me/project', profileID: 'zsh' },
    { id: 'c', type: 'scratch', path: '/Users/me/Desktop', bufferID: 'x' },
    { id: 'd', type: 'preview', path: '/Users/me/notes.md' },
  ] as unknown as Pane[];
  it('keeps each plane by kind and folder, home as ~, in order, with the tiling', () => {
    const template = captureTemplate('Triage', panes, ['b', 'a', 'c', 'd'], '/Users/me', {
      layout: 'main-vertical',
      main: 0.5,
    });
    expect(template).toMatchObject({
      name: 'Triage',
      layout: 'main-vertical',
      main: 0.5,
      planes: [
        { kind: 'terminal', path: '~/project', profileID: 'zsh' },
        { kind: 'folder', path: '~/Downloads' },
        { kind: 'scratch' },
        { kind: 'file', path: '~/notes.md' },
      ],
    });
    expect(template.id).toMatch(/^triage-/);
    expect(layoutTemplateSchema.safeParse(template).success).toBe(true);
  });
  it('reads ~ as home and an empty path as the folder in view', () => {
    expect(templatePath('~/Downloads', '/Users/me', '/Users/me/work')).toBe('/Users/me/Downloads');
    expect(templatePath('', '/Users/me', '/Users/me/work')).toBe('/Users/me/work');
    expect(templatePath('/tmp', '/Users/me', '/Users/me/work')).toBe('/tmp');
  });
});

describe('opening a template', () => {
  const retile = vi.fn();
  const controller: Record<string, unknown> = {
    parentPaneID: () => undefined,
    isDocked: () => false,
    arrangementHistory: () => ({ canUndo: false, canRedo: false }),
    hasRepeatedPreviews: () => false,
    bookmarks: () => [],
    retile,
  };
  const actions = {
    workspace: new Proxy(controller, { get: (target, key: string) => target[key] ?? vi.fn() }),
    ready: true,
    tool: null,
  } as unknown as WindowActions;
  const context = { scope: 'window', workspaceID: '', selection: [] } as unknown as CommandContext;
  beforeEach(() => {
    Object.assign(window, { viewer: { save: vi.fn(async () => {}) } });
    initialize({
      home: '/fixtures',
      platform: 'darwin',
      state: null,
      locations: [],
      openPaths: [],
    });
  });
  it('checks the current saved layout before a model can open a cached command', async () => {
    const settings = getState().settings.settings;
    const layout: LayoutTemplate = {
      id: 'sample',
      name: 'Sample',
      layout: 'tiled',
      main: 0.5,
      planes: [{ kind: 'scratch' }],
    };
    settings.layouts = [layout];
    const cached = windowCommands(actions).find((command) => command.id === 'layout.sample')!;
    settings.layouts = [{ ...layout, planes: [{ kind: 'terminal', path: '' }] }];
    const before = activeWorkspace().panes.length;
    await expect(async () => cached.run({ ...context, modelRequest: true })).rejects.toThrow(
      /terminal/,
    );
    expect(activeWorkspace().panes).toHaveLength(before);
    settings.layouts = [layout];
    await act(async () => cached.run({ ...context, modelRequest: true }));
    expect(activeWorkspace().panes).toHaveLength(before + 1);
  });
  it('adds its planes as roots, tiled in its layout', async () => {
    const template: LayoutTemplate = {
      id: 'dev',
      name: 'Dev',
      layout: 'even-horizontal',
      main: 0.6,
      planes: [
        { kind: 'folder', path: '~/src' },
        { kind: 'terminal', path: '' },
        { kind: 'scratch' },
      ],
    };
    const snapshot = structuredClone(getState().settings);
    snapshot.settings.layouts = [template];
    snapshot.revision++;
    act(() => receiveSettings(snapshot));
    const command = windowCommands(actions).find((item) => item.id === 'layout.dev')!;
    expect(labelOf(command)).toBe('Open Layout “Dev”');
    const before = activeWorkspace().panes.length;
    await act(async () => command.run(context));
    const tiling = activeWorkspace().tiling!;
    expect(tiling.layout).toBe('even-horizontal');
    const added = tiling.panes.map((id) => activeWorkspace().panes.find((pane) => pane.id === id)!);
    expect(added.map((pane) => pane.type)).toEqual(['folder', 'terminal', 'scratch']);
    expect(added[0]!.path).toBe('/fixtures/src');
    expect(activeWorkspace().panes).toHaveLength(before + 3);
    expect(retile).toHaveBeenCalled();
  });
});

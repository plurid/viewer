// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileEntry, SavedState } from '@/domain/contracts';
import { recentFileFamily, withRecentFile } from '@/domain/files/recent-files';
import { preferencesSchema } from '@/domain/preferences/presentation/ui-schema';
import { normalizePreferences, wholeSidebarOrder } from '@/domain/preferences/ui';
import { stateSchema } from '@/desktop/persistence/storage';
import { withAgentDispatch } from '@/renderer/app/agent-dispatch';
import { agentCommandID } from '@/domain/agents/safety';
import type { CommandContext } from '@/renderer/commands/registry';
import { CommandRegistry } from '@/renderer/commands/registry';
import { paletteRows, recentFileRows } from '@/renderer/commands/palette-sections';
import { catalogCommands } from '@/renderer/commands/window-commands/catalog';
import { sidebarCommands } from '@/renderer/commands/window-commands/sidebar';
import type { WindowActions } from '@/renderer/commands/window-commands/scope';
import { windowScopes } from '@/renderer/commands/window-commands/scope';
import { openInApp, openRecentFile, rememberFile } from '@/renderer/state/recent-files';
import { SharedHistory } from '@/renderer/state/shared-history';
import { addPane, flushState, getState, initialize, updatePane } from '@/renderer/state/store';
import { Sidebar } from '@/renderer/ui/navigation/Sidebar';
import type { WorkspaceController } from '@/renderer/workspace/context';
import { WorkspaceContext } from '@/renderer/workspace/context';

const open = vi.fn(async (_path: string) => {});
const openExternal = vi.fn(async (_path: string) => {});
const stat = vi.fn(async (path: string) => ({ path }) as FileEntry);
const save = vi.fn(async (state: SavedState) => {
  stateSchema.parse(state);
});
const files = () => getState().saved.recentFiles ?? [];

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(window, {
    viewer: {
      stat,
      save,
      openExternal,
      onEvent: () => () => {},
      settingsPatch: vi.fn(async () => getState().settings),
    },
  });
  initialize({ home: '/fixtures', platform: 'darwin', state: null, locations: [], openPaths: [] });
});
afterEach(async () => {
  cleanup();
  await flushState(false);
});

const sidebar = () => {
  updatePane(getState().activePane, { sidebar: { visible: true, width: 210 } });
  return render(
    <WorkspaceContext.Provider value={{ openPath: open } as unknown as WorkspaceController}>
      <Sidebar paneID={getState().activePane} />
    </WorkspaceContext.Provider>,
  );
};
const scopes = () =>
  windowScopes({ ready: true, workspace: { openPath: open } } as unknown as WindowActions);

describe('what is remembered', () => {
  it('keeps the latest first, once, and at most 50', () => {
    expect(withRecentFile(['/a', '/b'], '/b')).toEqual(['/b', '/a']);
    const many = Array.from({ length: 50 }, (_, index) => `/f${index}`);
    expect(withRecentFile(many, '/new')).toHaveLength(50);
  });

  it('remembers a file opened in a plane or its own app, and keeps files out of the folders', async () => {
    addPane('/fixtures/Notes.txt', 'preview', true);
    addPane('/fixtures/Documents', 'folder', true);
    await openInApp('/fixtures/Plan.pdf');
    expect(files()).toEqual(['/fixtures/Plan.pdf', '/fixtures/Notes.txt']);
    expect(getState().saved.recents).toEqual(['/fixtures/Documents']);
  });

  it('forgets what macOS could not open, files on a server, the Trash and an agent’s own', async () => {
    openExternal.mockRejectedValueOnce(new Error('No app opens it.'));
    await expect(openInApp('/fixtures/Broken.xyz')).rejects.toThrow('No app opens it.');
    rememberFile('sftp://host/file.txt');
    rememberFile('/fixtures/.Trash/Old.txt');
    window.viewerDispatch = { set: vi.fn() } as unknown as typeof window.viewerDispatch;
    withAgentDispatch('agent', () => rememberFile('/fixtures/Agent.txt'));
    delete (window as { viewerDispatch?: unknown }).viewerDispatch;
    expect(files()).toEqual([]);
  });

  it('is a command no agent may propose', () => {
    expect(() => agentCommandID('recent-file:/fixtures/Notes.txt', [])).toThrow(
      'Agents cannot propose',
    );
    expect(() => agentCommandID('recent-files', [])).toThrow('Agents cannot propose');
  });
});

describe('opening one again', () => {
  it('opens it and moves it to the top', async () => {
    rememberFile('/fixtures/One.txt');
    rememberFile('/fixtures/Two.txt');
    await openRecentFile({ openPath: open }, '/fixtures/One.txt');
    expect(open).toHaveBeenCalledWith('/fixtures/One.txt', undefined);
    expect(files()).toEqual(['/fixtures/One.txt', '/fixtures/Two.txt']);
  });

  it('drops one that is gone and says so, and keeps one that only cannot be read', async () => {
    rememberFile('/fixtures/One.txt');
    stat.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }));
    await expect(openRecentFile({ openPath: open }, '/fixtures/One.txt')).rejects.toThrow('denied');
    expect(files()).toEqual(['/fixtures/One.txt']);
    stat.mockRejectedValueOnce(Object.assign(new Error('gone'), { code: 'ENOENT' }));
    await openRecentFile({ openPath: open }, '/fixtures/One.txt');
    expect(files()).toEqual([]);
    expect(getState().notice).toContain('was moved or deleted');
    expect(open).not.toHaveBeenCalled();
  });
});

describe('where they show', () => {
  it('adds a section to the sidebar only once there is a file, with Clear and its Undo', async () => {
    const view = sidebar();
    expect(screen.queryByRole('button', { name: 'Recent Files' })).toBeNull();
    view.unmount();
    rememberFile('/fixtures/Notes.txt');
    sidebar();
    fireEvent.click(screen.getByRole('button', { name: 'Notes.txt' }));
    await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: 'Clear Recent Files' }));
    expect(files()).toEqual([]);
    rememberFile('/fixtures/Later.txt');
    await getState().undoNotice?.();
    expect(files()).toEqual(['/fixtures/Later.txt', '/fixtures/Notes.txt']);
  });

  it('lists them alone in Recent Files…, and in the palette only once a name is typed', () => {
    rememberFile('/fixtures/Work/Plan.pdf');
    rememberFile('/fixtures/Home/Notes.txt');
    const context = { scope: 'window', selection: [], clipboard: null, jobs: [] };
    const registry = new CommandRegistry();
    registry.register('window', {
      context: () => context as unknown as CommandContext,
      definitions: () => catalogCommands(scopes()),
    });
    const commands = registry.list({ scope: 'window' });
    const labels = (rows: readonly { label: string }[]) => rows.map((row) => row.label);
    expect(labels(recentFileRows(commands, '').rows)).toEqual(['Notes.txt', 'Plan.pdf']);
    expect(labels(recentFileRows(commands, 'plan').rows)).toEqual(['Plan.pdf']);
    expect(labels(recentFileRows(commands, 'home').rows)).toEqual(['Notes.txt']);
    expect(labels(paletteRows(commands, '', []).rows)).not.toContain('Plan.pdf');
    expect(labels(paletteRows(commands, 'plan', []).rows)).toContain('Plan.pdf');
  });

  it('gives a file’s row its own menu, without the folder commands', () => {
    const context = {
      scope: 'sidebar',
      selection: [],
      sidebar: { section: 'files', path: '/fixtures/Notes.txt', name: 'Notes.txt' },
    } as unknown as CommandContext;
    const ids = sidebarCommands(scopes())
      .filter((command) => command.when(context))
      .map((command) => command.id);
    expect(ids).toEqual(
      expect.arrayContaining(['recent-file-open', 'recent-file-folder', 'recent-file-forget']),
    );
    expect(ids).not.toContain('shortcut-favorite');
    expect(ids).not.toContain('shortcut-open');
  });

  it('draws the kind its name says', () => {
    expect(recentFileFamily('Forest.JPG')).toBe('image');
    expect(recentFileFamily('Film.mp4')).toBe('video');
    expect(recentFileFamily('Plan.pdf')).toBe('pdf');
    expect(recentFileFamily('.zshrc')).toBe('file');
  });
});

describe('settings and windows', () => {
  it('accepts a sidebar order saved before the section existed', () => {
    const { order } = preferencesSchema.shape.sidebar.shape;
    expect(order.safeParse(['recents', 'locations', 'favorites']).success).toBe(true);
    expect(order.safeParse(['recents', 'files', 'favorites']).success).toBe(false);
    expect(order.safeParse(normalizePreferences().sidebar.order).success).toBe(true);
    expect(wholeSidebarOrder(['recents', 'locations', 'favorites']).at(-1)).toBe('files');
  });

  it('merges two windows: an unsaved use stays first, and a removed one stays removed', () => {
    const history = new SharedHistory(3);
    history.reset(['/a', '/b']);
    expect(history.merge(['/new', '/a'], ['/peer', '/a', '/b'])).toEqual(['/new', '/peer', '/a']);
    const settle = history.sending(['/new', '/peer', '/a']);
    settle();
    expect(history.merge(['/new', '/peer', '/a'], [])).toEqual([]);
  });
});

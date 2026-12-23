import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileEntry } from '@/domain/contracts';
import { showInFolder } from '@/renderer/workspace/show-in-folder';
import { browseSession, clearSessions } from '@/renderer/workspace/sessions';

const reveal = vi.hoisted(() => vi.fn(async () => ''));
const state = vi.hoisted(() => ({
  active: 'a',
  panes: [{ id: 'a', type: 'folder', path: '/work' }] as {
    id: string;
    type: string;
    path: string;
  }[],
}));
vi.mock('@/renderer/explorer/anchors', () => ({ revealFile: reveal }));
vi.mock('@/renderer/state/store', () => ({
  activeWorkspace: () => ({ id: 'space', panes: state.panes }),
  getState: () => ({ activePane: state.active }),
}));

const controller = {
  focusPane: vi.fn((id: string) => {
    state.active = id;
  }),
  newRootFolder: vi.fn((target?: { path?: string }) => {
    const id = `new-${state.panes.length}`;
    state.panes = [...state.panes, { id, type: 'folder', path: target!.path! }];
    state.active = id;
  }),
};

beforeEach(() => {
  vi.clearAllMocks();
  clearSessions();
  state.active = 'a';
  state.panes = [{ id: 'a', type: 'folder', path: '/work' }];
  vi.stubGlobal('window', {
    viewer: { stat: async (path: string) => ({ path, name: path }) as FileEntry },
  });
});

describe('files another app asks to be shown', () => {
  it('are selected in a plane that is on their folder already', async () => {
    await showInFolder(['/work/a.txt', '/work/b.txt'], controller);
    expect(controller.newRootFolder).not.toHaveBeenCalled();
    expect(controller.focusPane).toHaveBeenCalledExactlyOnceWith('a', { activate: true });
    const session = browseSession('a', '/work');
    expect(session.selection).toEqual(['/work/a.txt', '/work/b.txt']);
    expect(session.cursor).toBe('/work/b.txt');
    expect(reveal).toHaveBeenCalledWith('a', '/work/a.txt');
  });

  it('open a new plane for each other folder, and leave the open ones where they are', async () => {
    await showInFolder(['/one/a.txt', '/two/b.txt', '/one/c.txt'], controller);
    expect(state.panes.map((pane) => pane.path)).toEqual(['/work', '/one', '/two']);
    expect(browseSession('new-1', '/one').selection).toEqual(['/one/a.txt', '/one/c.txt']);
    expect(browseSession('new-2', '/two').selection).toEqual(['/two/b.txt']);
  });

  it('waits for the folder to be listed', async () => {
    reveal.mockRejectedValueOnce(new Error('not listed yet'));
    await showInFolder(['/one/a.txt'], controller);
    expect(reveal).toHaveBeenCalledTimes(2);
  });

  it('opens a volume as itself', async () => {
    await showInFolder(['/'], controller);
    expect(controller.newRootFolder).toHaveBeenCalledWith({ workspaceID: 'space', path: '/' });
    expect(reveal).not.toHaveBeenCalled();
  });
});

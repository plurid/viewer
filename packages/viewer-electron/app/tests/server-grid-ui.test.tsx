// @vitest-environment jsdom
/**
 * A server folder's Grid (ADR 0023, package 6): its items as tiles, a picture of up to 16 MB with
 * its thumbnail. Only tiles in view ask for one, and a tile that goes, scrolled away or with its
 * folder, stops its request.
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopEvent, FileEntry, FolderListing, FolderPane } from '../src/domain/contracts';
import type { RemoteConnectionSnapshot, RemoteReply } from '../src/domain/remote/contracts';
import { remoteConnection } from '../src/domain/remote/connections';
import { remoteLimits } from '../src/domain/remote/limits';
import type * as WorkspaceModule from '../src/renderer/workspace/context';
import { CommandsContext } from '../src/renderer/commands/context';
import { CommandRegistry } from '../src/renderer/commands/registry';
import { ServerFolder } from '../src/renderer/remote/ServerFolder';
import { startServers } from '../src/renderer/remote/servers';
import { updatePane } from '../src/renderer/state/panes';
import { activeWorkspace, getState, initialize, navigate } from '../src/renderer/state/store';
import { stubListLayout } from './support/list-layout';

vi.mock('../src/renderer/workspace/context', async (original) => ({
  ...(await original<typeof WorkspaceModule>()),
  useWorkspace: () => ({ rootID: () => undefined, open: vi.fn(), focusPane: vi.fn() }),
}));

const root = 'viewer-sftp://server01';
const snapshot: RemoteConnectionSnapshot = {
  connection: remoteConnection.parse({
    id: 'server01',
    name: 'Build box',
    host: 'build.example.com',
    user: 'al',
  }),
  state: 'ready',
  attempt: 0,
  since: 0,
  home: '/home/al',
};
const item = (location: string, changes: Partial<FileEntry> = {}): FileEntry => {
  const name = location.slice(location.lastIndexOf('/') + 1);
  return {
    path: location,
    name,
    parent: location.slice(0, location.lastIndexOf('/')),
    extension: name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '',
    kind: 'file',
    directory: false,
    size: 120_000,
    modified: 1_750_000_000_000,
    created: 0,
    hidden: false,
    mime: 'image/jpeg',
    identity: 'sftp.server01:file:' + name,
    ...changes,
  };
};

const listeners = new Set<(event: DesktopEvent) => void>();
const listings = new Map<string, FolderListing>();
/** Each thumbnail asked for, until the test answers it. */
const asked = new Map<string, { path: string; answer(url: string): void }>();
const viewer = {
  onEvent: (listener: (event: DesktopEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  remote: vi.fn(async (): Promise<RemoteReply> => ({ connections: [snapshot] })),
  list: vi.fn(async (location: string) => listings.get(location)!),
  stat: vi.fn(async (location: string) => item(location, { kind: 'directory', directory: true })),
  watch: vi.fn(async () => {}),
  unwatch: vi.fn(async () => {}),
  save: vi.fn(async () => {}),
  settingsPatch: vi.fn(async () => ({})),
  thumbnail: vi.fn(
    (path: string, _size: number, requestID?: string) =>
      new Promise<string>((resolve) => asked.set(requestID!, { path, answer: resolve })),
  ),
  release: vi.fn(async () => {}),
};
const listing = (location: string, entries: FileEntry[]) =>
  listings.set(location, { path: location, parent: location, entries });

function start(location: string) {
  initialize({
    home: '/Users/al',
    platform: 'darwin',
    state: null,
    locations: [],
    openPaths: [],
    serversAvailable: true,
  });
  const id = getState().activePane;
  navigate(id, location);
  updatePane(id, { mode: 'grid' });
  return id;
}
function mount(id: string) {
  const registry = new CommandRegistry();
  const view = render(
    <CommandsContext.Provider value={registry}>
      <ServerFolder id={id} />
    </CommandsContext.Provider>,
  );
  act(() => {
    for (const listener of listeners) listener({ type: 'remote', connections: [snapshot] });
  });
  return { registry, view };
}
const tiles = () => [...document.querySelectorAll('.server-folder .file-tile')];
const pane = (id: string) => activeWorkspace().panes.find((entry) => entry.id === id) as FolderPane;

beforeEach(() => {
  stubListLayout();
  Object.assign(window, { viewer });
  for (const mock of Object.values(viewer)) {
    if (vi.isMockFunction(mock)) mock.mockClear();
  }
  asked.clear();
  listings.clear();
  startServers();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a server folder’s Grid', () => {
  it('shows a picture’s thumbnail and other items’ icons, asking only for pictures of up to 16 MB', async () => {
    const id = start(root + '/srv');
    listing(root + '/srv', [
      item(root + '/srv/cat.jpg'),
      item(root + '/srv/huge.png', { size: remoteLimits.thumbnailImageBytes + 1 }),
      item(root + '/srv/notes.txt', { mime: 'text/plain' }),
      item(root + '/srv/site', { kind: 'directory', directory: true, size: 0 }),
    ]);
    mount(id);
    await waitFor(() => expect(tiles()).toHaveLength(4));
    await waitFor(() => expect(asked.size).toBe(1));
    const [requestID, request] = [...asked][0]!;
    expect(request.path).toBe(root + '/srv/cat.jpg');
    expect(viewer.thumbnail).toHaveBeenCalledExactlyOnceWith(
      root + '/srv/cat.jpg',
      getState().settings.settings.previews.thumbnailSize,
      requestID,
    );
    await act(async () => request.answer('data:image/png;base64,AAAA'));
    const cat = tiles().find((tile) => tile.textContent?.includes('cat.jpg'))!;
    expect(cat.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,AAAA');
    // the others show their icons
    expect(document.querySelectorAll('.server-folder .file-tile img')).toHaveLength(1);
    expect(viewer.release).not.toHaveBeenCalled();
  });

  it('stops a picture’s request when its folder changes before it arrives', async () => {
    const id = start(root + '/srv');
    listing(root + '/srv', [item(root + '/srv/cat.jpg', { identity: 'cat-2' })]);
    listing(root + '/srv/site', [item(root + '/srv/site/dog.jpg')]);
    mount(id);
    await waitFor(() => expect(asked.size).toBe(1));
    const [first] = [...asked.keys()];
    act(() => navigate(id, root + '/srv/site'));
    await waitFor(() => expect(viewer.release).toHaveBeenCalledExactlyOnceWith(first));
    await waitFor(() => expect(asked.size).toBe(2));
    expect([...asked.values()][1]!.path).toBe(root + '/srv/site/dog.jpg');
  });

  it('asks only for the tiles in view, and stops those that scroll away', async () => {
    const id = start(root + '/srv');
    // 120 pictures, five to a row of an 800 pixel wide plane: the first rows are in view
    listing(
      root + '/srv',
      Array.from({ length: 120 }, (_, index) =>
        item(`${root}/srv/photo-${String(index).padStart(3, '0')}.jpg`, {
          identity: 'scroll-' + index,
        }),
      ),
    );
    mount(id);
    await waitFor(() => expect(asked.size).toBeGreaterThan(0));
    const first = new Set([...asked.values()].map((request) => request.path));
    expect(first.size).toBeLessThan(60);
    expect(first.has(root + '/srv/photo-000.jpg')).toBe(true);
    expect(first.has(root + '/srv/photo-119.jpg')).toBe(false);
    const scroller = document.querySelector('.grid-scroll') as HTMLElement;
    Object.defineProperty(scroller, 'scrollTop', { value: 157 * 20, configurable: true });
    fireEvent.scroll(scroller);
    await waitFor(() =>
      expect(viewer.release).toHaveBeenCalledWith(
        [...asked].find(([, request]) => request.path === root + '/srv/photo-000.jpg')![0],
      ),
    );
    expect(
      [...asked.values()].some((request) => request.path === root + '/srv/photo-110.jpg'),
    ).toBe(true);
  });

  it('is chosen by Grid View, and List View goes back to the list', async () => {
    const id = start(root + '/srv');
    updatePane(id, { mode: 'list' });
    listing(root + '/srv', [item(root + '/srv/cat.jpg', { identity: 'command-cat' })]);
    const { registry } = mount(id);
    await waitFor(() =>
      expect(document.querySelectorAll('.server-folder .file-row')).toHaveLength(1),
    );
    const command = (name: string) =>
      registry.list({ paneID: id }).find((entry) => entry.id === name)!;
    await act(() => registry.run(command('view-grid')));
    expect(pane(id).mode).toBe('grid');
    await waitFor(() => expect(tiles()).toHaveLength(1));
    await act(() => registry.run(command('view-list')));
    expect(pane(id).mode).toBe('list');
    await waitFor(() => expect(tiles()).toHaveLength(0));
    expect(command('view-columns')).toBeDefined();
    expect(command('view-map')).toBeUndefined();
  });

  it('moves the cursor a tile with the left and right keys, and a row with up and down', async () => {
    const id = start(root + '/srv');
    listing(
      root + '/srv',
      Array.from({ length: 12 }, (_, index) =>
        item(`${root}/srv/photo-${String(index).padStart(2, '0')}.txt`),
      ),
    );
    mount(id);
    await waitFor(() => expect(tiles()).toHaveLength(12));
    const surface = document.querySelector('.server-folder') as HTMLElement;
    const selected = () => document.querySelector('.file-tile.is-selected')?.textContent ?? '';
    fireEvent.keyDown(surface, { key: 'ArrowDown' });
    expect(selected()).toContain('photo-00');
    fireEvent.keyDown(surface, { key: 'ArrowRight' });
    expect(selected()).toContain('photo-01');
    // five tiles a row in an 800 pixel wide plane
    fireEvent.keyDown(surface, { key: 'ArrowDown' });
    expect(selected()).toContain('photo-06');
    fireEvent.keyDown(surface, { key: 'ArrowLeft' });
    expect(selected()).toContain('photo-05');
    fireEvent.keyDown(surface, { key: 'ArrowUp' });
    expect(selected()).toContain('photo-00');
  });
});

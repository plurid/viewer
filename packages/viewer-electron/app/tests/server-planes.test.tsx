// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { schemas } from '@/desktop/ipc/schemas';
import type {
  DesktopEvent,
  FileEntry,
  FolderListing,
  FolderPane,
  ViewerAPI,
} from '@/domain/contracts';
import type {
  RemoteConnectionSnapshot,
  RemoteReply,
  RemoteRequest,
} from '@/domain/remote/contracts';
import { remoteConnection } from '@/domain/remote/connections';
import type { RemoteConnection } from '@/domain/remote/connections';
import type { RemoteConnectionState } from '@/domain/remote/status';
import type * as WorkspaceModule from '@/renderer/workspace/context';
import { readServerSettingsFocus, serverSettingsFocus } from '@/domain/remote/settings-focus';
import { resolveAgentOrigin } from '@/renderer/app/agent-origin';
import { useAgentCatalog } from '@/renderer/app/useAgentCatalog';
import { agentCatalog } from '@/renderer/commands/agent-catalog';
import { CommandsContext } from '@/renderer/commands/context';
import type { FolderActions } from '@/renderer/commands/folder';
import { folderCommands } from '@/renderer/commands/folder';
import {
  CommandRegistry,
  contextFor,
  namesServer,
  rankCommands,
} from '@/renderer/commands/registry';
import { navigationCommands } from '@/renderer/commands/window-commands/navigation';
import { windowScopes } from '@/renderer/commands/window-commands/scope';
import type { WindowActions } from '@/renderer/commands/window-commands/scope';
import type { CommandContext, CommandDefinition } from '@/renderer/commands/registry';
import { connectToServer, savedServerFor } from '@/renderer/remote/connect';
import { ServerFolder } from '@/renderer/remote/ServerFolder';
import { ServersGroup } from '@/renderer/remote/ServersGroup';
import { serverRowCommandIDs, serverWindowCommands } from '@/renderer/remote/saved-server-commands';
import { startServers } from '@/renderer/remote/servers';
import { update } from '@/renderer/state/core';
import {
  addPane,
  historyNavigate,
  pairPanes,
  setActivePane,
  setPairSync,
  updatePane,
} from '@/renderer/state/panes';
import {
  activeWorkspace,
  getState,
  initialize,
  navigate,
  receiveSettings,
} from '@/renderer/state/store';
import { ServerSettings, serverRecord } from '@/renderer/ui/settings/ServerSettings';
import { stubListLayout } from './support/list-layout';

const open = vi.fn(async () => {});
const focusPane = vi.fn();
vi.mock('@/renderer/workspace/context', async (original) => ({
  ...(await original<typeof WorkspaceModule>()),
  useWorkspace: () => ({ rootID: () => undefined, open, focusPane }),
}));

const root = 'viewer-sftp://server01';
const record = (changes: Partial<RemoteConnection> = {}): RemoteConnection =>
  remoteConnection.parse({
    id: 'server01',
    name: 'Build box',
    host: 'build.example.com',
    user: 'al',
    ...changes,
  });
const snapshot = (
  state: RemoteConnectionState,
  changes: Partial<RemoteConnectionSnapshot> = {},
): RemoteConnectionSnapshot => ({
  connection: record(),
  state,
  attempt: 0,
  since: new Date(2026, 11, 18, 10, 42).getTime(),
  ...(state === 'ready' || state === 'slow' ? { home: '/home/al' } : {}),
  ...changes,
});
const item = (location: string, changes: Partial<FileEntry> = {}): FileEntry => {
  const name = location.slice(location.lastIndexOf('/') + 1);
  return {
    path: location,
    name,
    parent: location.slice(0, location.lastIndexOf('/')) || root + '/',
    extension: name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '',
    kind: 'file',
    directory: false,
    size: 1200,
    modified: new Date(2026, 5, 1).getTime(),
    created: 0,
    hidden: name.startsWith('.'),
    mime: 'application/octet-stream',
    identity: 'sftp.server01:file:' + name,
    ...changes,
  };
};
const directory = (location: string, changes: Partial<FileEntry> = {}) =>
  item(location, { kind: 'directory', directory: true, size: 0, ...changes });

const listeners = new Set<(event: DesktopEvent) => void>();
const listings = new Map<string, FolderListing | Error>();
let saved: RemoteConnectionSnapshot[] = [];
const answer = async (request: RemoteRequest): Promise<RemoteReply> => {
  if (request.type === 'resolve-address') {
    throw new Error('not stubbed');
  }
  return { connections: saved };
};
const remote = vi.fn(answer);
const viewer = {
  onEvent: (listener: (event: DesktopEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  remote,
  list: vi.fn(async (location: string) => {
    const listing = listings.get(location);
    if (!listing) {
      throw Object.assign(new Error('Connect to this server first.'), {
        code: 'VIEWER_REMOTE_DISCONNECTED',
      });
    }
    if (listing instanceof Error) {
      throw listing;
    }
    return listing;
  }),
  stat: vi.fn(async (location: string) => directory(location)),
  watch: vi.fn(async () => {}),
  unwatch: vi.fn(async () => {}),
  save: vi.fn(async () => {}),
  openSettings: vi.fn(async () => {}),
  clipboardWriteText: vi.fn(async () => {}),
  connectServer: vi.fn(async () => {}),
  settingsPatch: vi.fn(async () => ({})),
  remoteTrash: vi.fn(async () => ({ undoable: [] })),
};

function servers(connections: RemoteConnectionSnapshot[]) {
  saved = connections;
  act(() => {
    for (const listener of listeners) {
      listener({ type: 'remote', connections });
    }
  });
}
const listing = (location: string, entries: FileEntry[], extra: Partial<FolderListing> = {}) =>
  listings.set(location, { path: location, parent: location, entries, ...extra });

function start(location: string, available = true) {
  initialize({
    home: '/Users/al',
    platform: 'darwin',
    state: null,
    locations: [],
    openPaths: [],
    ...(available ? { serversAvailable: true } : {}),
  });
  const id = getState().activePane;
  navigate(id, location);
  return id;
}
const pane = (id: string) => activeWorkspace().panes.find((entry) => entry.id === id) as FolderPane;

function mount(id: string) {
  const registry = new CommandRegistry();
  const view = render(
    <CommandsContext.Provider value={registry}>
      <ServerFolder id={id} />
    </CommandsContext.Provider>,
  );
  return { registry, view };
}
const rows = () => screen.queryAllByRole('option').map((row) => row.textContent);

beforeEach(() => {
  stubListLayout();
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  Object.assign(window, { viewer });
  for (const mock of Object.values(viewer)) {
    if (vi.isMockFunction(mock)) mock.mockClear();
  }
  // a reply queued by a test that failed must not answer the next one
  remote.mockReset();
  remote.mockImplementation(answer);
  open.mockClear();
  focusPane.mockClear();
  listings.clear();
  saved = [];
  startServers();
});
afterEach(() => {
  cleanup();
  servers([]);
});

describe('which commands a server folder offers', () => {
  const context = (changes: Partial<CommandContext> = {}): CommandContext => ({
    scope: 'folder',
    workspaceID: 'w',
    paneID: 'p',
    selection: [],
    clipboard: null,
    jobs: [],
    ...changes,
  });
  const definition = (id: string, changes: Partial<CommandDefinition> = {}): CommandDefinition => ({
    id,
    label: id,
    group: 'Test',
    when: () => true,
    run: vi.fn(),
    ...changes,
  });

  it('knows a context on a server by its folder, its path, its selection or a sidebar row', () => {
    expect(namesServer(context())).toBe(false);
    expect(namesServer(context({ directory: '/Users/al' }))).toBe(false);
    expect(namesServer(context({ directory: root + '/srv' }))).toBe(true);
    expect(namesServer(context({ path: root + '/srv' }))).toBe(true);
    expect(namesServer(context({ folder: { path: root + '/srv' } as FolderPane }))).toBe(true);
    expect(namesServer(context({ subject: item(root + '/srv/a.txt') }))).toBe(true);
    expect(namesServer(context({ selection: [item(root + '/srv/a.txt')] }))).toBe(true);
    expect(namesServer(context({ sidebar: { section: 'favorites', path: root + '/srv' } }))).toBe(
      true,
    );
    // a differently cased scheme is still not a folder on this Mac
    expect(namesServer(context({ directory: 'VIEWER-SFTP://server01/srv' }))).toBe(true);
  });

  it('offers a plane’s command there only when the command says it works on servers', () => {
    const local = definition('trash');
    const both = definition('refresh', { servers: true });
    const there = context({ directory: root + '/srv' });
    expect(contextFor('folder:p', local, there)).toBeUndefined();
    expect(contextFor('folder:p', both, there)).toBe(there);
    expect(contextFor('folder:p', local, context({ directory: '/Users/al' }))).toMatchObject({
      directory: '/Users/al',
    });
  });

  it('gives a command of the window its context without the server location', () => {
    const there = context({
      directory: root + '/srv',
      path: root + '/srv',
      folder: { path: root + '/srv' } as FolderPane,
      selection: [item(root + '/srv/a.txt')],
      subject: item(root + '/srv/a.txt'),
      sidebar: { section: 'favorites', path: root + '/srv' },
    });
    expect(contextFor('window', definition('settings'), there)).toEqual(
      context({ selection: [], sidebar: undefined }),
    );
  });

  it('lists, labels and runs through the same gate', async () => {
    const registry = new CommandRegistry();
    let directoryNow = root + '/srv';
    const seen: (string | undefined)[] = [];
    const local = definition('trash');
    const both = definition('refresh', { servers: true });
    const ofWindow = definition('compare', {
      when: (current) => {
        seen.push(current.directory);
        return true;
      },
    });
    const needsFolder = definition('new-terminal', { when: (current) => !!current.directory });
    registry.register('folder:p', {
      // a command runs on what it was listed for, on the plane as it is now
      context: () =>
        context({ directory: directoryNow, folder: { path: directoryNow } as FolderPane }),
      definitions: () => [local, both],
    });
    registry.register('window', {
      context: () => context({ scope: 'window', directory: directoryNow }),
      definitions: () => [ofWindow, needsFolder],
    });
    const ids = (commands: { id: string }[]) => commands.map((command) => command.id);
    expect(ids(registry.list({ paneID: 'p' }))).toEqual(['refresh', 'compare']);
    // not even greyed out: these are not commands for this place
    expect(ids(registry.discover({ paneID: 'p' }))).toEqual(['refresh', 'compare', 'new-terminal']);
    expect(registry.discover({ paneID: 'p' }).find((command) => command.id === 'trash')).toBe(
      undefined,
    );
    expect(seen.every((value) => value === undefined)).toBe(true);
    directoryNow = '/Users/al';
    const listed = registry.list({ paneID: 'p' });
    expect(ids(listed)).toEqual(['trash', 'refresh', 'compare', 'new-terminal']);
    // the plane went to a server after the menu opened: the command no longer runs
    directoryNow = root + '/srv';
    expect(await registry.run(listed.find((command) => command.id === 'trash')!)).toBe(false);
    expect(local.run).not.toHaveBeenCalled();
    expect(await registry.run(listed.find((command) => command.id === 'refresh')!)).toBe(true);
  });

  it('keeps the switch for the plane’s own navigation column', () => {
    const id = start(root + '/srv');
    const registry = new CommandRegistry();
    const scopes = windowScopes({ ready: true, workspace: {} } as unknown as WindowActions);
    registry.register('window', {
      context: () => ({
        scope: 'window',
        workspaceID: activeWorkspace().id,
        paneID: id,
        folder: pane(id),
        path: pane(id).path,
        directory: pane(id).path,
        selection: [],
        clipboard: null,
        jobs: [],
      }),
      definitions: () => navigationCommands(scopes),
    });
    const offered = registry.list({ paneID: id, scope: 'folder' });
    expect(offered.find((command) => command.id === 'plane-sidebar')?.label).toBe(
      'Hide Plane Navigation',
    );
    // every other command of the window is handed a context that names no server
    for (const command of offered.filter((entry) => entry.id !== 'plane-sidebar')) {
      expect(namesServer(command.context)).toBe(false);
    }
  });

  it('offers none of the commands for files on this Mac on a server folder', () => {
    start('/Users/al');
    const actions = new Proxy({} as FolderActions, { get: () => vi.fn(), has: () => true });
    const registry = new CommandRegistry();
    const there = context({
      directory: root + '/srv',
      path: root + '/srv',
      folder: { path: root + '/srv', history: [root + '/srv'], historyIndex: 0 } as FolderPane,
      selection: [item(root + '/srv/a.txt')],
    });
    registry.register('folder:p', {
      context: () => there,
      definitions: () => folderCommands(actions),
    });
    expect(folderCommands(actions).length).toBeGreaterThan(40);
    expect(registry.discover({ paneID: 'p' })).toEqual([]);
  });
});

describe('a server folder’s plane', () => {
  it('lists the folder with folders first, and keeps hidden items back until asked', async () => {
    const id = start(root + '/srv');
    listing(root + '/srv', [
      item(root + '/srv/notes.txt'),
      directory(root + '/srv/site'),
      item(root + '/srv/.env', { hidden: true }),
      item(root + '/srv/Archive.zip', { size: 5_000_000 }),
    ]);
    const { registry } = mount(id);
    servers([snapshot('ready')]);
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(
      screen.getAllByRole('option').map((row) => row.querySelector('.filename')?.textContent),
    ).toEqual(['site', 'Archive.zip', 'notes.txt']);
    expect(screen.getByRole('group', { name: 'Server folder al@build.example.com:/srv' })).toBe(
      document.querySelector('.server-folder'),
    );
    const hidden = registry.list({ paneID: id }).find((command) => command.id === 'hidden')!;
    expect(hidden.label).toBe('Show Hidden Files');
    await act(() => registry.run(hidden));
    expect(rows()).toHaveLength(4);
    expect(pane(id).showHidden).toBe(true);
    // the choice is the plane's: folder settings name folders on this Mac only
    expect(Object.keys(getState().settings.settings.folders)).toEqual([]);
    expect(viewer.settingsPatch).not.toHaveBeenCalled();
  });

  it('opens a folder on a double click, by the keyboard and by the path, and a file in a plane of its own', async () => {
    const id = start(root + '/srv');
    listing(root + '/srv', [directory(root + '/srv/site'), item(root + '/srv/notes.txt')]);
    listing(root + '/srv/site', [item(root + '/srv/site/index.html')]);
    listing(root + '/', [directory(root + '/srv')]);
    mount(id);
    servers([snapshot('ready')]);
    await waitFor(() => expect(rows()).toHaveLength(2));
    // a file opens beside the folder, which stays where it is
    fireEvent.doubleClick(screen.getByText('notes.txt').closest('.file-row')!);
    expect(pane(id).path).toBe(root + '/srv');
    await waitFor(() =>
      expect(open).toHaveBeenCalledExactlyOnceWith(
        item(root + '/srv/notes.txt'),
        id,
        expect.objectContaining({ another: false }),
      ),
    );
    fireEvent.doubleClick(screen.getByText('site').closest('.file-row')!);
    expect(pane(id).path).toBe(root + '/srv/site');
    await waitFor(() => expect(screen.getByText('index.html')).toBeTruthy());
    const surface = document.querySelector<HTMLElement>('.server-folder')!;
    fireEvent.keyDown(surface, { key: 'ArrowUp', metaKey: true });
    expect(pane(id).path).toBe(root + '/srv');
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.keyDown(surface, { key: 'ArrowDown' });
    expect(screen.getByRole('option', { selected: true }).textContent).toContain('site');
    fireEvent.keyDown(surface, { key: 'ArrowDown', metaKey: true });
    await waitFor(() => expect(pane(id).path).toBe(root + '/srv/site'));
    const path = screen.getByRole('navigation', { name: 'Server folder path' });
    expect(
      within(path)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Build box', 'srv', 'site']);
    fireEvent.click(within(path).getByRole('button', { name: 'Build box' }));
    expect(pane(id).path).toBe(root + '/');
    expect(pane(id).history).toEqual([
      '/Users/al',
      root + '/srv',
      root + '/srv/site',
      root + '/srv',
      root + '/srv/site',
      root + '/',
    ]);
    // a server folder is no recent folder, and nothing of it is saved as a visit
    expect(getState().saved.recents).toEqual([]);
    expect(Object.keys(getState().saved.visits ?? {})).toEqual([]);
  });

  it('goes to a name by its letters, and lets the item go on a click on empty space', async () => {
    const id = start(root + '/srv');
    listing(root + '/srv', [
      directory(root + '/srv/logs'),
      directory(root + '/srv/releases'),
      item(root + '/srv/README.md'),
      item(root + '/srv/robots.txt'),
      item(root + '/srv/Émile.txt'),
    ]);
    mount(id);
    servers([snapshot('ready')]);
    await waitFor(() => expect(rows()).toHaveLength(5));
    const surface = document.querySelector<HTMLElement>('.server-folder')!;
    const held = () =>
      screen.queryByRole('option', { selected: true })?.querySelector('.filename')?.textContent;
    const type = (key: string, on: Element = surface) => fireEvent.keyDown(on, { key });
    fireEvent.click(screen.getByText('robots.txt'));
    expect(held()).toBe('robots.txt');
    fireEvent.click(document.querySelector('.server-folder .file-scroll')!);
    expect(held()).toBeUndefined();
    expect(document.activeElement).toBe(surface);
    // the same letter again goes on to the next name, and round to the first
    const visited = ['r', 'R', 'r', 'r'].map((letter) => {
      type(letter);
      return held();
    });
    expect(visited).toEqual(['releases', 'README.md', 'robots.txt', 'releases']);
    type('Escape');
    expect(held()).toBeUndefined();
    // a pause begins another name, whose letters are typed together
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 5000);
    type('r');
    type('o');
    expect(held()).toBe('robots.txt');
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 5000);
    type('e');
    expect(held()).toBe('Émile.txt');
    type('z');
    expect(held()).toBe('Émile.txt');
    // a letter with ⌘ is a command's
    fireEvent.keyDown(surface, { key: 'l', metaKey: true });
    expect(held()).toBe('Émile.txt');
  });

  it('keeps its keys after a click on a heading, and leaves a field and a button theirs', async () => {
    const id = start(root + '/srv');
    listing(root + '/srv', [directory(root + '/srv/logs'), item(root + '/srv/robots.txt')]);
    const { registry } = mount(id);
    servers([snapshot('ready')]);
    await waitFor(() => expect(rows()).toHaveLength(2));
    const held = () =>
      screen.queryByRole('option', { selected: true })?.querySelector('.filename')?.textContent;
    const heading = screen.getByRole('button', { name: 'Name' });
    fireEvent.keyDown(heading, { key: 'ArrowDown' });
    expect(held()).toBe('logs');
    fireEvent.keyDown(heading, { key: 'r' });
    expect(held()).toBe('robots.txt');
    // Return presses the button it is on: it opens nothing
    fireEvent.keyDown(heading, { key: 'ArrowUp' });
    fireEvent.keyDown(heading, { key: 'Enter' });
    expect(pane(id).path).toBe(root + '/srv');
    const search = registry.list({ paneID: id }).find((command) => command.id === 'server-search')!;
    await act(() => registry.run(search));
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Find files' }), { key: 'r' });
    expect(held()).toBe('logs');
  });

  it('opens its menu on a right-click, for the item there or for the folder', async () => {
    const id = start(root + '/srv');
    listing(root + '/srv', [directory(root + '/srv/logs'), item(root + '/srv/deploy.sh')]);
    mount(id);
    servers([snapshot('ready')]);
    await waitFor(() => expect(rows()).toHaveLength(2));
    const held = () =>
      document.querySelector('.server-folder .file-row.is-selected .filename')?.textContent;
    const offered = () =>
      within(screen.getByRole('dialog', { name: 'File actions' }))
        .getAllByRole('option')
        .map((row) => row.textContent ?? '');
    const list = document.querySelector('.server-folder .file-scroll')!;
    // the item under the pointer is selected first, whatever was before
    fireEvent.click(screen.getByText('logs'));
    expect(fireEvent.contextMenu(screen.getByText('deploy.sh'))).toBe(false);
    expect(held()).toBe('deploy.sh');
    // this window's desktop has no server clipboard, so there is no Copy
    expect(offered()).toEqual([
      'Open⌘O',
      'Quick PreviewSpace',
      'Rename…↵',
      'Copy Server Path',
      'New Folder…⇧⌘N',
      'Select All Files⌘A',
      'Get Info…⌘I',
      'Move to Server Trash…⌘⌫',
      'More file actions',
      'View',
      'Folder',
      'Navigation',
      'Terminal',
      'Server',
    ]);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    // empty space is the folder's: its menu has nothing for an item
    fireEvent.contextMenu(list);
    expect(offered()).toContainEqual(expect.stringContaining('Copy Server Path'));
    expect(offered()).toContainEqual(expect.stringContaining('New Folder…'));
    expect(offered().join()).not.toMatch(/Rename|Get Info|Move to Server Trash/);
  });

  it('goes back and forward by the mouse’s side buttons, and up with no history', async () => {
    const id = start(root + '/srv/site');
    listing(root + '/srv/site', [item(root + '/srv/site/index.html')]);
    listing(root + '/srv', [directory(root + '/srv/site')]);
    mount(id);
    servers([snapshot('ready')]);
    await waitFor(() => expect(rows()).toHaveLength(1));
    act(() => updatePane(id, { history: [root + '/srv/site'], historyIndex: 0 }));
    const surface = document.querySelector<HTMLElement>('.server-folder')!;
    fireEvent.mouseUp(surface, { button: 3 });
    expect(pane(id).path).toBe(root + '/srv');
    fireEvent.mouseUp(surface, { button: 3 });
    expect(pane(id).path).toBe(root + '/srv/site');
    fireEvent.mouseUp(surface, { button: 4 });
    expect(pane(id).path).toBe(root + '/srv');
  });

  it('sorts by a clicked heading and keeps the order on the plane', async () => {
    const id = start(root + '/srv');
    listing(root + '/srv', [
      item(root + '/srv/a.txt', { size: 30 }),
      item(root + '/srv/b.txt', { size: 10 }),
      item(root + '/srv/c.txt', { size: 20 }),
    ]);
    mount(id);
    servers([snapshot('ready')]);
    await waitFor(() => expect(rows()).toHaveLength(3));
    const names = () =>
      screen.getAllByRole('option').map((row) => row.querySelector('.filename')?.textContent);
    fireEvent.click(screen.getByRole('button', { name: 'Size' }));
    expect(names()).toEqual(['b.txt', 'c.txt', 'a.txt']);
    expect(screen.getByRole('columnheader', { name: /Size/ }).getAttribute('aria-sort')).toBe(
      'ascending',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Size' }));
    expect(names()).toEqual(['a.txt', 'c.txt', 'b.txt']);
    expect(pane(id)).toMatchObject({ sort: 'size', descending: true });
    expect(viewer.settingsPatch).not.toHaveBeenCalled();
  });

  it('says what a listing leaves out, and when the server is slow', async () => {
    const id = start(root + '/srv');
    listing(root + '/srv', [item(root + '/srv/a.txt')], { truncated: true, unreadable: 3 });
    mount(id);
    servers([snapshot('slow')]);
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(screen.getAllByRole('status').map((note) => note.textContent)).toEqual([
      'Build box is answering slowly.',
      'The first 1 items are shown. This folder holds more.',
      '3 items are not shown: their names are not text Viewer can read.',
    ]);
  });

  it('says an empty folder is empty, and that hidden items are all there is', async () => {
    const id = start(root + '/srv');
    listing(root + '/srv', []);
    mount(id);
    servers([snapshot('ready')]);
    await waitFor(() => expect(screen.getByText('This folder is empty')).toBeTruthy());
    listing(root + '/srv', [item(root + '/srv/.env', { hidden: true })]);
    act(() => {
      for (const listener of listeners) listener({ type: 'folder-changed', path: root + '/srv' });
    });
    await waitFor(() => expect(screen.getByText('Only hidden items here')).toBeTruthy());
    expect(screen.getByText('1 hidden item. Show Hidden Files lists them.')).toBeTruthy();
  });

  it('explains a folder that is gone or closed to this account, with the way back', async () => {
    const id = start(root + '/srv/gone');
    listings.set(root + '/srv/gone', Object.assign(new Error('No such file'), { code: 'ENOENT' }));
    mount(id);
    servers([snapshot('ready')]);
    await waitFor(() => expect(screen.getByText('Can’t open this folder')).toBeTruthy());
    expect(screen.getByText('It is no longer on the server.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Go to Parent Folder' }));
    expect(pane(id).path).toBe(root + '/srv');
    cleanup();
    const closed = start(root + '/root');
    listings.set(
      root + '/root',
      Object.assign(new Error('Permission denied'), { code: 'VIEWER_REMOTE_DENIED' }),
    );
    mount(closed);
    servers([snapshot('ready')]);
    await waitFor(() =>
      expect(screen.getByText('The server does not let this account read it.')).toBeTruthy(),
    );
  });

  it('offers Connect for a saved server and asks the desktop only on the click', async () => {
    const id = start(root + '/srv');
    mount(id);
    servers([snapshot('saved')]);
    expect(screen.getByText('Not connected to Build box')).toBeTruthy();
    expect(screen.getByText('al@build.example.com')).toBeTruthy();
    expect(remote.mock.calls.filter(([request]) => request.type === 'connect')).toEqual([]);
    listing(root + '/srv', [item(root + '/srv/a.txt')]);
    remote.mockImplementationOnce(async () => {
      saved = [snapshot('ready')];
      return { connections: saved };
    });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(remote).toHaveBeenCalledWith({ type: 'connect', id: 'server01' });
    // connected: the folder the plane was on is read
    servers([snapshot('ready')]);
    act(() => {
      for (const listener of listeners) listener({ type: 'folder-changed', path: root + '/srv' });
    });
    await waitFor(() => expect(rows()).toHaveLength(1));
  });

  it('shows a refused connection’s reason under the button', async () => {
    const id = start(root + '/srv');
    mount(id);
    servers([snapshot('saved')]);
    remote.mockRejectedValueOnce(new Error('Disconnect a server before connecting another.'));
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Disconnect a server before connecting another.',
    );
  });

  it('lets a connection under way be cancelled', () => {
    const id = start(root + '/srv');
    mount(id);
    servers([snapshot('connecting')]);
    expect(screen.getByRole('status').textContent).toContain('Connecting to Build box…');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(remote).toHaveBeenCalledWith({ type: 'disconnect', id: 'server01' });
    servers([snapshot('reconnecting')]);
    expect(
      screen.getByText(/The connection was lost at .*10.42.*\. Viewer is trying again\./),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stop Trying' })).toBeTruthy();
  });

  it('names each state a server can be in, with the one thing to do about it', () => {
    const id = start(root + '/srv');
    mount(id);
    const buttons = () => screen.getAllByRole('button').map((button) => button.textContent);
    servers([snapshot('needs-sign-in')]);
    expect(screen.getByText('Build box needs you to sign in')).toBeTruthy();
    expect(buttons()).toEqual(['Build box', 'srv', 'Sign In…']);
    servers([snapshot('offline')]);
    expect(screen.getByText('Build box is offline')).toBeTruthy();
    expect(screen.getByText(/al@build\.example\.com has not answered since .*10.42/)).toBeTruthy();
    expect(buttons()).toEqual(['Build box', 'srv', 'Try Again']);
    servers([snapshot('unreachable')]);
    expect(screen.getByText('Can’t reach Build box')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Server Settings…' }));
    expect(viewer.openSettings).toHaveBeenLastCalledWith('servers.server01');
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    expect(remote).toHaveBeenLastCalledWith({ type: 'connect', id: 'server01' });
  });

  it('never offers to connect past a changed host key', () => {
    const id = start(root + '/srv');
    mount(id);
    servers([
      snapshot('host-key-changed', {
        hostKey: { type: 'ED25519', fingerprint: 'SHA256:' + 'A'.repeat(43) },
      }),
    ]);
    expect(screen.getByText('Build box presents a different host key')).toBeTruthy();
    expect(screen.getByText('ED25519 SHA256:' + 'A'.repeat(43))).toBeTruthy();
    expect(screen.getByText(/remove its old key from ~\/\.ssh\/known_hosts/)).toBeTruthy();
    expect(
      screen
        .getAllByRole('button')
        .map((button) => button.textContent)
        .filter((label) => /connect|anyway|trust|accept/i.test(label ?? '')),
    ).toEqual([]);
  });

  it('says a server that was removed is no longer saved', () => {
    const id = start(root + '/srv');
    mount(id);
    servers([snapshot('ready', { connection: record({ id: 'other01', name: 'Other' }) })]);
    expect(screen.getByText('This server is no longer saved')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open Settings' }));
    expect(viewer.openSettings).toHaveBeenCalledWith('servers');
  });

  it('says so in a copy of Viewer that connects to no servers', () => {
    const id = start(root + '/srv', false);
    mount(id);
    expect(screen.getByText('This copy of Viewer does not connect to servers')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
  });

  it('offers Open for a folder, a file and a link to either, and for nothing that cannot open', async () => {
    const id = start(root + '/srv');
    listing(root + '/srv', [
      directory(root + '/srv/site'),
      item(root + '/srv/notes.txt'),
      item(root + '/srv/current', { kind: 'symlink' }),
      item(root + '/srv/dead', {
        kind: 'symlink',
        error: 'The item this link points to is not there.',
      }),
      item(root + '/srv/queue', { kind: 'other' }),
    ]);
    const { registry } = mount(id);
    servers([snapshot('ready')]);
    await waitFor(() => expect(rows()).toHaveLength(5));
    const offered = (name: string) => {
      fireEvent.click(screen.getByText(name).closest('.file-row')!);
      return registry.list({ paneID: id }).some((command) => command.id === 'open-selection');
    };
    expect(offered('site')).toBe(true);
    expect(offered('notes.txt')).toBe(true);
    expect(offered('current')).toBe(true);
    expect(offered('dead')).toBe(false);
    expect(offered('queue')).toBe(false);
    // by its command, the link's file opens in a plane too
    fireEvent.click(screen.getByText('current').closest('.file-row')!);
    const command = registry.list({ paneID: id }).find((entry) => entry.id === 'open-selection')!;
    await act(() => registry.run(command));
    await waitFor(() =>
      expect(open).toHaveBeenCalledExactlyOnceWith(
        item(root + '/srv/current', { kind: 'symlink' }),
        id,
        expect.objectContaining({ another: false }),
      ),
    );
    fireEvent.doubleClick(screen.getByText('queue').closest('.file-row')!);
    fireEvent.doubleClick(screen.getByText('dead').closest('.file-row')!);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('answers for its own plane only: asked about another plane, its commands are not offered', async () => {
    const id = start(root + '/srv');
    listing(root + '/srv', [directory(root + '/srv/site'), item(root + '/srv/notes.txt')]);
    const { registry } = mount(id);
    servers([snapshot('ready')]);
    await waitFor(() => expect(rows()).toHaveLength(2));
    navigate(id, root + '/srv/site');
    historyNavigate(id, -1);
    // a file opened from the folder: a key's label there is asked of every command by that name
    const preview = addPane(root + '/srv/notes.txt', 'preview', true);
    const local = addPane('/Users/al/Projects', 'folder', true);
    const about = (paneID: string, path: string): CommandContext => ({
      scope: 'preview',
      workspaceID: activeWorkspace().id,
      paneID,
      path,
      selection: [],
      clipboard: null,
      jobs: [],
    });
    const file = about(preview.id, root + '/srv/notes.txt');
    for (const name of ['back', 'forward', 'parent', 'hidden', 'refresh', 'copy-server-path']) {
      expect(() => registry.label(name, file), name).not.toThrow();
    }
    // the folder's commands, asked about a plane that is not the folder's
    const offeredFor = (context: CommandContext) =>
      registry.list({ sources: ['folder:' + id], context }).map((command) => command.id);
    expect(() => offeredFor(file)).not.toThrow();
    expect(offeredFor(file)).toEqual([]);
    expect(offeredFor(about(local.id, root + '/srv'))).toEqual([]);
    // and it still answers for its own
    expect(offeredFor({ ...about(id, root + '/srv'), folder: pane(id), scope: 'folder' })).toEqual(
      expect.arrayContaining(['back', 'forward', 'parent', 'refresh', 'server-search']),
    );
  });

  it('offers a folder’s commands that read and arrange, and its own for what changes a server', async () => {
    const arranging = [
      ...['back', 'parent', 'hidden', 'copy-server-path', 'select-all', 'invert-selection'],
      ...['view-list', 'view-grid', 'view-columns', 'view-gallery', 'reset-folder-view'],
      ...['group.none', 'group.kind', 'group.modified'],
      ...['name', 'modified', 'created', 'size', 'kind', 'extension'].map((key) => 'sort.' + key),
      ...['modified', 'created', 'kind', 'extension', 'size'].map((key) => 'column.' + key),
      ...['wrap-file-names', 'reset-list-columns'],
    ];
    const connected = [
      ...['refresh', 'server-disconnect', 'server-remove', 'server-new-folder'],
      ...['server-trash-list', 'server-terminal', 'server-search'],
    ];
    const id = start(root + '/srv');
    listing(root + '/srv', [directory(root + '/srv/site')]);
    const { registry } = mount(id);
    servers([snapshot('ready')]);
    await waitFor(() => expect(rows()).toHaveLength(1));
    const ids = () => registry.list({ paneID: id }).map((command) => command.id);
    expect(ids().toSorted()).toEqual([...arranging, ...connected].toSorted());
    fireEvent.click(screen.getByText('site').closest('.file-row')!);
    expect(ids()).toEqual(
      expect.arrayContaining([
        'open-selection',
        'linked',
        'another-plane',
        'info',
        'server-rename',
        'server-duplicate',
        'server-trash',
      ]),
    );
    // what this Mac’s folders have for their own files, their tags, lenses and Git
    for (const name of ['rename', 'trash', 'duplicate', 'new-folder', 'tags', 'view-map', 'reveal'])
      expect(ids(), name).not.toContain(name);
    const copy = registry
      .list({ paneID: id })
      .find((command) => command.id === 'copy-server-path')!;
    await act(() => registry.run(copy));
    expect(viewer.clipboardWriteText).toHaveBeenCalledWith('al@build.example.com:/srv/site');
    servers([snapshot('offline')]);
    expect(ids().toSorted()).toEqual([...arranging, 'server-connect', 'server-remove'].toSorted());
  });
});

describe('a server folder in the window’s state', () => {
  it('keeps the view its plane has, going there and coming back', () => {
    const id = start('/Users/al/Projects');
    updatePane(id, { sort: 'size', descending: true, showHidden: true });
    viewer.settingsPatch.mockClear();
    navigate(id, root + '/srv');
    // the view came along: no folder settings are read for a server folder
    expect(pane(id)).toMatchObject({ sort: 'size', descending: true, showHidden: true });
    updatePane(id, { sort: 'modified', descending: false });
    navigate(id, root + '/srv/site');
    historyNavigate(id, -1);
    expect(pane(id)).toMatchObject({ path: root + '/srv', sort: 'modified', descending: false });
    expect(JSON.stringify(getState().settings.settings.folders)).not.toContain('viewer-sftp');
  });

  it('keeps the view its plane has when settings arrive', () => {
    const id = start('/Users/al/Projects');
    navigate(id, root + '/srv');
    const view = { mode: 'grid', sort: 'size', descending: true, showHidden: true } as const;
    updatePane(id, view);
    // every saved preference comes back as settings: a command chosen in the palette is one
    const incoming = structuredClone(getState().settings);
    incoming.settings.browsing.newPlaneLocation = 'desktop';
    receiveSettings(incoming);
    expect(pane(id)).toMatchObject(view);
  });

  it('leaves a paired plane where it is', async () => {
    const id = start('/Users/al/Projects');
    const other = addPane('/Users/al/Archive', 'folder', true);
    pairPanes(id, other.id);
    setPairSync(id, true);
    viewer.stat.mockClear();
    navigate(id, root + '/srv');
    navigate(id, root + '/srv/site');
    navigate(id, root + '/srv');
    await Promise.resolve();
    expect(viewer.stat).not.toHaveBeenCalled();
    expect(pane(other.id).path).toBe('/Users/al/Archive');
    // a server folder as the partner is left alone too
    navigate(other.id, root + '/srv');
    navigate(id, '/Users/al/Projects');
    navigate(id, '/Users/al/Projects/site');
    await Promise.resolve();
    expect(viewer.stat).not.toHaveBeenCalled();
    expect(pane(other.id).path).toBe(root + '/srv');
  });
});

describe('what the window tells the desktop for agents', () => {
  const published = async (registry: CommandRegistry, windowContext: () => CommandContext) => {
    const commandsPublish = vi.fn(async (..._args: Parameters<ViewerAPI['commandsPublish']>) => {});
    Object.assign(viewer, { commandsPublish });
    const controller = {
      rootID: (id: string) => (activeWorkspace().roots.includes(id) ? id : undefined),
    };
    renderHook(() => useAgentCatalog({ registry, controller, context: windowContext }));
    await waitFor(() => expect(commandsPublish).toHaveBeenCalled());
    return commandsPublish.mock.calls.at(-1)!;
  };
  const windowContextOf = (id: string) => (): CommandContext => ({
    scope: 'window',
    workspaceID: activeWorkspace().id,
    paneID: id,
    path: pane(id).path,
    directory: pane(id).path,
    selection: [],
    clipboard: null,
    jobs: [],
  });
  const withAgents = () => {
    const state = getState();
    update({
      ...state,
      settings: {
        ...state.settings,
        settings: {
          ...state.settings.settings,
          agents: { ...state.settings.settings.agents, enabled: true },
        },
      },
    });
  };

  it('leaves a server folder’s plane, its commands and its place out', async () => {
    const id = start(root + '/srv');
    const local = addPane('/Users/al/Projects', 'folder', true);
    setActivePane(id);
    withAgents();
    listing(root + '/srv', [directory(root + '/srv/site')]);
    const { registry } = mount(id);
    servers([snapshot('ready')]);
    await waitFor(() => expect(rows()).toHaveLength(1));
    fireEvent.click(screen.getByText('site').closest('.file-row')!);
    registry.register('window', {
      context: windowContextOf(id),
      definitions: () => [
        { id: 'settings', label: 'Settings…', group: 'Viewer', when: () => true, run: vi.fn() },
      ],
    });
    const [target, commands, workspaces, owners] = await published(registry, windowContextOf(id));
    // the desktop's own check of what a window may publish accepts it
    expect(() =>
      schemas.commandsPublish.parse([target, commands, workspaces, owners]),
    ).not.toThrow();
    expect(JSON.stringify([target, commands, workspaces, owners])).not.toContain('viewer-sftp');
    expect(target).toEqual({
      workspaceID: activeWorkspace().id,
      rootID: 'none',
      paneID: 'none',
      panePath: undefined,
      directory: '/Users/al',
      selection: [],
    });
    // the server plane's own commands, connecting among them, are not an agent's to run
    expect(commands.map((command) => command.id)).toEqual(['settings']);
    expect(workspaces!.workspaces[0]!.panes.map((item) => item.id)).toEqual([local.id]);
    expect(workspaces!.workspaces[0]!.roots).toEqual([local.id]);
    expect(Object.keys(owners!)).toEqual([local.id]);
  });

  it('still publishes a folder on this Mac as before', async () => {
    const id = start('/Users/al/Projects');
    withAgents();
    const registry = new CommandRegistry();
    const context = (): CommandContext => ({
      ...windowContextOf(id)(),
      scope: 'folder',
      rootID: id,
      folder: pane(id),
    });
    registry.register(`folder:${id}`, {
      context,
      definitions: () => [
        { id: 'refresh', label: 'Refresh', group: 'Folder', when: () => true, run: vi.fn() },
      ],
    });
    const [target, commands, workspaces] = await published(registry, context);
    expect(target).toMatchObject({ paneID: id, directory: '/Users/al/Projects' });
    expect(commands.map((command) => command.id)).toEqual(['refresh']);
    expect(workspaces!.workspaces[0]!.panes.map((item) => item.path)).toEqual([
      '/Users/al/Projects',
    ]);
  });

  it('offers an agent no command of a server folder, even one that works on servers', () => {
    const registry = new CommandRegistry();
    const there: CommandContext = {
      scope: 'folder',
      workspaceID: 'w',
      paneID: 'p',
      directory: root + '/srv',
      selection: [],
      clipboard: null,
      jobs: [],
    };
    const run = vi.fn();
    registry.register('folder:p', {
      context: () => there,
      definitions: () => [
        {
          id: 'server-connect',
          label: 'Connect',
          group: 'Server',
          servers: true,
          when: () => true,
          run,
        },
      ],
    });
    registry.register('window', {
      context: () => ({ ...there, scope: 'window' }),
      definitions: () => [
        { id: 'settings', label: 'Settings…', group: 'Viewer', when: () => true, run },
      ],
    });
    // the person is offered it
    expect(registry.list({ paneID: 'p' }).map((command) => command.id)).toEqual([
      'server-connect',
      'settings',
    ]);
    expect(agentCatalog(registry, there).map((command) => command.id)).toEqual(['settings']);
  });

  it('refuses an agent’s command aimed at a server folder’s plane', () => {
    const id = start(root + '/srv');
    const workspace = activeWorkspace();
    const controller = { rootID: (plane: string) => plane };
    const target = {
      workspaceID: workspace.id,
      rootID: id,
      paneID: id,
      panePath: root + '/srv',
      directory: '/Users/al',
      selection: [],
    };
    expect(resolveAgentOrigin(target, workspace, controller)).toBeUndefined();
    navigate(id, '/Users/al/Projects');
    expect(
      resolveAgentOrigin(
        { ...target, panePath: '/Users/al/Projects' },
        activeWorkspace(),
        controller,
      ),
    ).toMatchObject({ empty: false });
  });
});

describe('the sidebar’s Servers group', () => {
  const group = (current?: string) => render(<ServersGroup current={current} />);

  it('is absent until a server is saved, and in a copy of Viewer without servers', () => {
    start('/Users/al/Projects');
    group();
    expect(screen.queryByRole('region', { name: 'Servers' })).toBeNull();
    servers([snapshot('saved')]);
    expect(screen.getByRole('region', { name: 'Servers' })).toBeTruthy();
    cleanup();
    start('/Users/al/Projects', false);
    group();
    servers([snapshot('saved')]);
    expect(screen.queryByRole('region', { name: 'Servers' })).toBeNull();
  });

  it('lists each server with its state, and marks the one the plane shows', () => {
    start(root + '/srv');
    group(root + '/srv');
    servers([
      snapshot('ready'),
      snapshot('offline', { connection: record({ id: 'server02', name: 'Archive' }) }),
    ]);
    const rowsShown = [...document.querySelectorAll<HTMLElement>('button.location')];
    expect(
      rowsShown.map((row) => [
        row.textContent,
        row.getAttribute('aria-label'),
        row.title,
        row.className.includes('selected'),
        row.querySelector<HTMLElement>('.server-dot')?.dataset.tone,
      ]),
    ).toEqual([
      ['Build box', 'Build box, Connected', 'al@build.example.com · Connected', true, 'on'],
      ['Archive', 'Archive, Offline', 'al@build.example.com · Offline', false, 'problem'],
    ]);
    // only a server that is connected, or connecting, has a Disconnect
    expect(screen.getAllByRole('button', { name: /^Disconnect from/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect from Build box' }));
    expect(remote).toHaveBeenCalledWith({ type: 'disconnect', id: 'server01' });
  });

  /** Two saved servers, whose connections answer when the test says so. */
  function connectingServers(paneID: string) {
    const archive = { connection: record({ id: 'server02', name: 'Archive' }) };
    const answers: (() => void)[] = [];
    remote.mockImplementation(
      () =>
        new Promise((resolve) => {
          answers.push(() =>
            resolve({ connections: [snapshot('ready'), snapshot('ready', archive)] }),
          );
        }),
    );
    group();
    servers([snapshot('saved'), snapshot('saved', archive)]);
    return {
      click: (name: string) =>
        fireEvent.click(screen.getByRole('button', { name: `${name}, Not connected` })),
      answer: (index: number) => act(async () => answers[index]!()),
      shown: () => {
        const pane = activeWorkspace().panes.find((entry) => entry.id === paneID);
        return pane?.type === 'folder' ? pane.path : undefined;
      },
    };
  }

  it('opens the server clicked last, though the one before it connects later', async () => {
    const { click, answer, shown } = connectingServers(start('/Users/al/Projects'));
    click('Build box');
    click('Archive');
    await answer(1);
    await waitFor(() => expect(shown()).toContain('viewer-sftp://server02/'));
    await answer(0);
    expect(shown()).toContain('viewer-sftp://server02/');
  });

  it('leaves a plane where the person took it while a server was connecting', async () => {
    const id = start('/Users/al/Projects');
    const { click, answer, shown } = connectingServers(id);
    click('Build box');
    act(() => navigate(id, '/Users/al/Desktop'));
    await answer(0);
    expect(shown()).toBe('/Users/al/Desktop');
  });

  it('opens a connected server at the folder it starts in', async () => {
    const id = start('/Users/al/Projects');
    group();
    servers([snapshot('ready')]);
    fireEvent.click(screen.getByRole('button', { name: 'Build box, Connected' }));
    await waitFor(() => expect(pane(id).path).toBe(root + '/home/al'));
    expect(remote.mock.calls.filter(([request]) => request.type === 'connect')).toEqual([]);
    expect(focusPane).toHaveBeenCalledWith(id);
  });

  it('connects on the click, then opens the saved start folder', async () => {
    const id = start('/Users/al/Projects');
    group();
    servers([snapshot('saved', { connection: record({ startPath: '/srv/site' }) })]);
    remote.mockImplementationOnce(async () => {
      saved = [snapshot('ready', { connection: record({ startPath: '/srv/site' }) })];
      return { connections: saved };
    });
    fireEvent.click(screen.getByRole('button', { name: 'Build box, Not connected' }));
    await waitFor(() => expect(pane(id).path).toBe(root + '/srv/site'));
    expect(remote).toHaveBeenCalledWith({ type: 'connect', id: 'server01' });
  });

  it('still opens the plane when the server refuses, so the plane can say why', async () => {
    const id = start('/Users/al/Projects');
    group();
    servers([snapshot('needs-sign-in')]);
    remote.mockRejectedValueOnce(new Error('The sign-in was cancelled.'));
    fireEvent.click(screen.getByRole('button', { name: 'Build box, Needs sign-in' }));
    await waitFor(() => expect(pane(id).path).toBe(root + '/'));
  });
});

describe('the commands of a saved server', () => {
  const windowRegistry = () => {
    const registry = new CommandRegistry();
    registry.register('window', {
      context: () => ({
        scope: 'window',
        workspaceID: activeWorkspace().id,
        paneID: getState().activePane,
        folder: pane(getState().activePane),
        path: pane(getState().activePane).path,
        selection: [],
        clipboard: null,
        jobs: [],
      }),
      definitions: () => serverWindowCommands(),
    });
    return registry;
  };
  const rowMenu = (registry: CommandRegistry, server: string) =>
    registry.list({
      sources: ['window'],
      scope: 'sidebar',
      ids: serverRowCommandIDs,
      context: { server, sidebar: undefined, selection: [] },
    });

  it('asks the sidebar for a row’s menu, by the server’s ID', () => {
    start('/Users/al/Projects');
    const onMenu = vi.fn();
    render(<ServersGroup onMenu={onMenu} />);
    servers([snapshot('unreachable')]);
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Build box, Can’t be reached' }));
    expect(onMenu).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'server01');
  });

  it('offers a row’s own server, on a plane of this Mac, and removes it in Settings', async () => {
    start('/Users/al/Projects');
    const registry = windowRegistry();
    servers([
      snapshot('ready'),
      snapshot('unreachable', { connection: record({ id: 'server02', name: 'Archive' }) }),
    ]);
    const labels = (server: string) => rowMenu(registry, server).map((command) => command.label);
    expect(labels('server01')).toEqual([
      'Disconnect from Build box',
      'Server Settings…',
      'Remove Build box…',
    ]);
    expect(labels('server02')).toEqual([
      'Connect to Archive',
      'Server Settings…',
      'Remove Archive…',
    ]);
    const command = (name: string) =>
      rowMenu(registry, 'server02').find((entry) => entry.id === name)!;
    await registry.run(command('server-settings'));
    expect(viewer.openSettings).toHaveBeenLastCalledWith('servers.server02');
    await registry.run(command('server-remove'));
    expect(viewer.openSettings).toHaveBeenLastCalledWith('servers.server02.remove');
    // the window only opens Settings: it asks the desktop to remove nothing
    expect(remote.mock.calls.filter(([request]) => request.type === 'remove')).toEqual([]);
  });

  it('finds Server Settings by what a person would type, on any plane', async () => {
    const id = start('/Users/al/Projects');
    const registry = windowRegistry();
    servers([snapshot('ready')]);
    const palette = () => registry.list({ paneID: id });
    // the palette names no server on a plane of this Mac: only Server Settings… is there
    expect(palette().map((command) => command.label)).toEqual(['Server Settings…']);
    for (const typed of ['remove server', 'add server', 'server settings'])
      expect(rankCommands(palette(), typed, [], 'palette')[0]?.id, typed).toBe('server-settings');
    await registry.run(palette()[0]!);
    expect(viewer.openSettings).toHaveBeenLastCalledWith('servers');
    navigate(id, root + '/srv');
    await registry.run(palette()[0]!);
    expect(viewer.openSettings).toHaveBeenLastCalledWith('servers.server01');
    // a copy of Viewer without servers has none to set up
    const without = start('/Users/al/Projects', false);
    expect(registry.list({ paneID: without })).toEqual([]);
  });

  it('names no server to an agent', () => {
    const id = start(root + '/srv');
    const registry = windowRegistry();
    servers([snapshot('ready')]);
    const offered = agentCatalog(registry, registry.context(id)!);
    expect(offered.map((command) => command.label)).toEqual(['Server Settings…']);
  });
});

describe('the saved servers a window knows', () => {
  it('counts a refusal, or an answer with no list, as a copy of Viewer without servers', async () => {
    for (const answerWith of [
      async () => {
        throw Object.assign(new Error('Server connections are not available in this build.'), {
          code: 'VIEWER_REMOTE_DISABLED',
        });
      },
      async () => undefined as unknown as RemoteReply,
    ]) {
      vi.resetModules();
      const fresh = await import('@/renderer/remote/servers');
      const remoteOnce = vi.fn(answerWith);
      Object.assign(window, { viewer: { ...viewer, remote: remoteOnce } });
      fresh.startServers();
      await waitFor(() => expect(fresh.serversSnapshot().loaded).toBe(true));
      expect(fresh.serversSnapshot()).toEqual({ loaded: true, available: false, connections: [] });
      expect(remoteOnce).toHaveBeenCalledTimes(1);
    }
  });
});

describe('Settings → Servers', () => {
  const draft = {
    name: 'Build box',
    host: 'build.example.com',
    user: '',
    port: '',
    identityFile: '',
    jump: '',
    startPath: '',
  };

  it('makes a record from what was typed, leaving out what was left empty', () => {
    const made = serverRecord(
      {
        ...draft,
        name: '  Build box ',
        user: 'al',
        port: '2222',
        jump: 'bastion.example.com, al@inner:2200',
        identityFile: '/Users/al/.ssh/id_ed25519',
        startPath: '/srv/site',
      },
      undefined,
      [],
    );
    expect(made).toEqual({
      connection: {
        id: expect.stringMatching(/^[a-z0-9]{12}$/),
        name: 'Build box',
        host: 'build.example.com',
        user: 'al',
        port: 2222,
        jump: ['bastion.example.com', 'al@inner:2200'],
        identityFile: '/Users/al/.ssh/id_ed25519',
        startPath: '/srv/site',
        autoConnect: false,
        sshConfig: 'not-asked',
      },
    });
    const plain = serverRecord(draft, undefined, []);
    expect('connection' in plain && Object.keys(plain.connection).sort()).toEqual([
      'autoConnect',
      'host',
      'id',
      'name',
      'sshConfig',
    ]);
    // an edit keeps the record's identity and what the form does not show
    const kept = serverRecord({ ...draft, name: 'Renamed' }, record({ sshConfig: 'allowed' }), []);
    expect(kept).toMatchObject({
      connection: { id: 'server01', name: 'Renamed', sshConfig: 'allowed' },
    });
  });

  it('names the field to fix, in words about that field', () => {
    const wrong = (changes: Partial<typeof draft>): string[] => {
      const result = serverRecord({ ...draft, ...changes }, undefined, [record()]);
      return 'field' in result ? [result.field, result.message] : ['saved'];
    };
    expect(wrong({ name: ' ' })).toEqual([
      'name',
      'Enter a name for the server, up to 200 characters.',
    ]);
    expect(wrong({ name: 'Other', host: 'build box' })[0]).toBe('host');
    expect(wrong({ name: 'Other', host: '-oProxyCommand=x' })[0]).toBe('host');
    expect(wrong({ name: 'Other', user: 'al smith' })[0]).toBe('user');
    expect(wrong({ name: 'Other', port: '70000' })[0]).toBe('port');
    expect(wrong({ name: 'Other', port: '22a' })).toEqual([
      'port',
      'A port is a number from 1 to 65535.',
    ]);
    expect(wrong({ name: 'Other', identityFile: '~/.ssh/id_ed25519' })[0]).toBe('identityFile');
    expect(wrong({ name: 'Other', jump: 'a, b, c, d' })[0]).toBe('jump');
    expect(wrong({ name: 'Other', jump: '-oProxyCommand=x' })[0]).toBe('jump');
    expect(wrong({ name: 'Other', startPath: 'srv/site' })[0]).toBe('startPath');
    expect(wrong({ name: 'Build box' })).toEqual(['name', 'Another server already has this name.']);
  });

  it('adds a server from the form and shows it in the list', async () => {
    render(<ServerSettings error={vi.fn()} />);
    servers([]);
    expect(screen.getByText('No servers yet.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add Server…' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), {
      target: { value: 'Build box' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add Server' }));
    expect(screen.getByRole('alert').textContent).toBe(
      'Enter the server’s host name or address, without spaces.',
    );
    expect(screen.getByRole('textbox', { name: 'Host' }).getAttribute('aria-invalid')).toBe('true');
    expect(remote.mock.calls.filter(([request]) => request.type === 'save')).toEqual([]);
    fireEvent.change(screen.getByRole('textbox', { name: 'Host' }), {
      target: { value: 'build.example.com' },
    });
    expect(screen.queryByRole('alert')).toBeNull();
    remote.mockImplementationOnce(async (request) => {
      saved = [
        {
          connection: (request as Extract<RemoteRequest, { type: 'save' }>).connection,
          state: 'saved',
          attempt: 0,
          since: 0,
        },
      ];
      return { connections: saved };
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add Server' }));
    // the new server's form closes; the saved one has its own, to edit it
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'New server' })).toBeNull());
    expect(screen.getByRole('button', { name: 'Add Server…' })).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Host' }).value).toBe(
      'build.example.com',
    );
    expect(remote).toHaveBeenLastCalledWith({
      type: 'save',
      connection: expect.objectContaining({ name: 'Build box', host: 'build.example.com' }),
    });
    expect(screen.getByText('Build box')).toBeTruthy();
    expect(screen.getByText('build.example.com · Not connected')).toBeTruthy();
  });

  it('shows the desktop’s reason when a save is refused, and keeps the form', async () => {
    render(<ServerSettings error={vi.fn()} />);
    servers([]);
    fireEvent.click(screen.getByRole('button', { name: 'Add Server…' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'A' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Host' }), { target: { value: 'a' } });
    remote.mockRejectedValueOnce(new Error('The saved servers could not be written.'));
    fireEvent.click(screen.getByRole('button', { name: 'Add Server' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The saved servers could not be written.',
    );
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Host' }).value).toBe('a');
  });

  it('removes a server only after the person confirms', async () => {
    const error = vi.fn();
    render(<ServerSettings error={error} />);
    servers([snapshot('ready')]);
    fireEvent.click(screen.getByText('Build box'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Server…' }));
    expect(screen.getByRole('dialog').querySelector('strong')?.title).toBe('Remove “Build box”?');
    expect(
      screen.getByText(
        'Viewer forgets this server and disconnects from it. Nothing on the server changes.',
      ),
    ).toBeTruthy();
    expect(remote.mock.calls.filter(([request]) => request.type === 'remove')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(remote.mock.calls.filter(([request]) => request.type === 'remove')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Server…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(remote).toHaveBeenLastCalledWith({ type: 'remove', id: 'server01' });
  });

  it('opens at the server a command named, and asks before it removes it', () => {
    const onShown = vi.fn();
    const both = [
      snapshot('ready'),
      snapshot('unreachable', { connection: record({ id: 'server02', name: 'Archive' }) }),
    ];
    const target = readServerSettingsFocus('servers.server02.remove')?.target;
    const view = render(<ServerSettings error={vi.fn()} target={target} onShown={onShown} />);
    servers(both);
    const open = () =>
      [...document.querySelectorAll('details')].map((row) => (row as HTMLDetailsElement).open);
    expect(open()).toEqual([false, true]);
    expect(screen.getByRole('dialog').querySelector('strong')?.title).toBe('Remove “Archive”?');
    expect(onShown).toHaveBeenCalledTimes(1);
    expect(remote.mock.calls.filter(([request]) => request.type === 'remove')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    // the request was followed once: a new state of the server does not ask again
    view.rerender(<ServerSettings error={vi.fn()} onShown={onShown} />);
    servers([...both]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(open()).toEqual([false, true]);
  });

  it('reads the page and the server from what Settings is opened with', () => {
    expect(readServerSettingsFocus('settings.search')).toBeUndefined();
    expect(readServerSettingsFocus('servers')).toEqual({});
    expect(readServerSettingsFocus('servers.not-an-id')).toEqual({});
    expect(readServerSettingsFocus('servers.server02')).toEqual({
      target: { id: 'server02', remove: false },
    });
    expect(serverSettingsFocus({ id: 'server02', remove: true })).toBe('servers.server02.remove');
  });

  it('connects and disconnects a saved server from its row', () => {
    render(<ServerSettings error={vi.fn()} />);
    servers([snapshot('saved')]);
    fireEvent.click(screen.getByText('Build box'));
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(remote).toHaveBeenLastCalledWith({ type: 'connect', id: 'server01' });
    servers([snapshot('ready')]);
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    expect(remote).toHaveBeenLastCalledWith({ type: 'disconnect', id: 'server01' });
    // the Save button waits for a change
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save Changes' }).disabled).toBe(
      true,
    );
  });
});

describe('Connect to Server', () => {
  const workspace = { open, focusPane };
  const resolves = (address: RemoteReply['address'], connections = saved) =>
    remote.mockImplementationOnce(async () => ({ connections, address }));

  it('matches an address to a saved server by host, port and, when given, user', () => {
    const all = [
      snapshot('saved'),
      snapshot('saved', { connection: record({ id: 'server02', name: 'Other', port: 2222 }) }),
    ];
    expect(savedServerFor({ host: 'BUILD.example.com' }, all)?.connection.id).toBe('server01');
    expect(savedServerFor({ host: 'build.example.com', port: 22 }, all)?.connection.id).toBe(
      'server01',
    );
    expect(savedServerFor({ host: 'build.example.com', port: 2222 }, all)?.connection.id).toBe(
      'server02',
    );
    expect(savedServerFor({ host: 'build.example.com', user: 'root' }, all)).toBeUndefined();
    expect(savedServerFor({ host: 'elsewhere.example.com' }, all)).toBeUndefined();
  });

  it('leaves a file-sharing address to the system', async () => {
    start('/Users/al');
    resolves({ kind: 'share', url: 'smb://nas/photos' });
    await connectToServer(' smb://nas/photos ', workspace);
    expect(viewer.connectServer).toHaveBeenCalledWith('smb://nas/photos');
  });

  it('opens a saved server by its name, connecting first', async () => {
    const id = start('/Users/al');
    saved = [snapshot('saved')];
    resolves({ kind: 'saved', name: 'Build box' });
    remote.mockImplementationOnce(async () => ({ connections: [snapshot('ready')] }));
    await connectToServer('Build box', workspace);
    expect(remote).toHaveBeenNthCalledWith(1, { type: 'resolve-address', address: 'Build box' });
    expect(remote).toHaveBeenNthCalledWith(2, { type: 'connect', id: 'server01' });
    expect(pane(id).path).toBe(root + '/home/al');
  });

  it('opens the folder an SSH address names on the server it is saved as', async () => {
    const id = start('/Users/al');
    saved = [snapshot('ready')];
    resolves({ kind: 'sftp', host: 'build.example.com', user: 'al', path: '/srv/site' });
    await connectToServer('ssh://al@build.example.com/srv/site', workspace);
    expect(pane(id).path).toBe(root + '/srv/site');
    expect(remote).toHaveBeenCalledTimes(1);
  });

  it('says where to add a server it does not know, and saves nothing', async () => {
    start('/Users/al');
    resolves({ kind: 'sftp', host: 'new.example.com' });
    await expect(connectToServer('ssh://new.example.com', workspace)).rejects.toThrow(
      'new.example.com is not a saved server yet. Add it in Settings → Servers, then connect: Viewer saves servers only there.',
    );
    resolves({ kind: 'unknown-name', name: 'Buildbox' });
    await expect(connectToServer('Buildbox', workspace)).rejects.toThrow(
      'No saved server is named “Buildbox”.',
    );
    expect(remote.mock.calls.map(([request]) => request.type)).toEqual([
      'resolve-address',
      'resolve-address',
    ]);
  });

  it('says where SSH servers open in a copy of Viewer without them', async () => {
    start('/Users/al', false);
    await expect(connectToServer('ssh://build.example.com', workspace)).rejects.toThrow(
      'Folders on SSH servers open in the direct download of Viewer.',
    );
    expect(remote).not.toHaveBeenCalled();
    await connectToServer('smb://nas/photos', workspace);
    expect(viewer.connectServer).toHaveBeenCalledWith('smb://nas/photos');
  });
});

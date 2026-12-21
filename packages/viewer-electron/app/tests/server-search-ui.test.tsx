// @vitest-environment jsdom
/**
 * Search on a server plane (ADR 0023, package 12): the search row of a folder on this Mac, whose
 * Subfolders search walks the server, says how far it has come and why it stopped, and opens its
 * matches as the plane opens server items.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopEvent, FileEntry, FolderListing, FolderPane } from '../src/domain/contracts';
import type { RemoteConnectionSnapshot, RemoteSearchRequest } from '../src/domain/remote/contracts';
import { remoteConnection } from '../src/domain/remote/connections';
import type { RemoteSearchBatch } from '../src/domain/remote/search';
import type { RemoteConnectionState } from '../src/domain/remote/status';
import type * as WorkspaceModule from '../src/renderer/workspace/context';
import { CommandsContext } from '../src/renderer/commands/context';
import { CommandRegistry } from '../src/renderer/commands/registry';
import { ServerFolder } from '../src/renderer/remote/ServerFolder';
import { startServers } from '../src/renderer/remote/servers';
import { activeWorkspace, getState, initialize, navigate } from '../src/renderer/state/store';
import { clearSessions } from '../src/renderer/workspace/sessions';
import { stubListLayout } from './support/list-layout';

const workspaceOpen = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../src/renderer/workspace/context', async (original) => ({
  ...(await original<typeof WorkspaceModule>()),
  useWorkspace: () => ({ rootID: () => undefined, open: workspaceOpen, focusPane: vi.fn() }),
}));

const root = 'viewer-sftp://server01';
const folder = root + '/srv/site';
const snapshot = (state: RemoteConnectionState): RemoteConnectionSnapshot => ({
  connection: remoteConnection.parse({
    id: 'server01',
    name: 'Build box',
    host: 'build.example.com',
    user: 'al',
  }),
  state,
  attempt: 0,
  since: 0,
  ...(state === 'ready' ? { home: '/home/al' } : {}),
});
const item = (file: string, changes: Partial<FileEntry> = {}): FileEntry => {
  const name = file.slice(file.lastIndexOf('/') + 1);
  return {
    path: `${folder}/${file}`,
    name,
    parent: `${folder}/${file}`.slice(0, `${folder}/${file}`.lastIndexOf('/')),
    extension: name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '',
    kind: 'file',
    directory: false,
    size: 1200,
    modified: 0,
    created: 0,
    hidden: false,
    mime: 'application/octet-stream',
    identity: 'sftp.server01:file:' + file,
    ...changes,
  };
};

const listeners = new Set<(event: DesktopEvent) => void>();
let entries: FileEntry[] = [];
let saved: RemoteConnectionSnapshot[] = [];
const remoteSearch = vi.fn(async (_request: RemoteSearchRequest) => {});
const remote = vi.fn(async (_request?: { type: string }) => ({ connections: saved }));
const viewer = {
  onEvent: (listener: (event: DesktopEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  remote,
  remoteSearch,
  remoteTrash: vi.fn(async () => ({ listing: { items: [], more: 0 } })),
  list: vi.fn(async (location: string): Promise<FolderListing> => ({
    path: location,
    parent: location,
    entries,
  })),
  stat: vi.fn(async (location: string) => item(location)),
  watch: vi.fn(async () => {}),
  unwatch: vi.fn(async () => {}),
  save: vi.fn(async () => {}),
  openSettings: vi.fn(async () => {}),
};

function servers(connections: RemoteConnectionSnapshot[]) {
  saved = connections;
  act(() => {
    for (const listener of listeners) listener({ type: 'remote', connections });
  });
}

async function mount(state: RemoteConnectionState = 'ready') {
  initialize({
    home: '/Users/al',
    platform: 'darwin',
    state: null,
    locations: [],
    openPaths: [],
    serversAvailable: true,
  });
  const id = getState().activePane;
  navigate(id, folder);
  const registry = new CommandRegistry();
  render(
    <CommandsContext.Provider value={registry}>
      <ServerFolder id={id} />
    </CommandsContext.Provider>,
  );
  servers([snapshot(state)]);
  if (state === 'ready')
    await waitFor(() => expect(screen.queryAllByRole('option')).toHaveLength(entries.length));
  const command = () => registry.list({ paneID: id }).find((entry) => entry.id === 'server-search');
  const run = () => act(() => registry.run(command()!));
  return { id, registry, command, run };
}

const field = () => screen.getByRole('textbox', { name: 'Find files' });
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });
/** The start the plane asked for last. */
const started = () =>
  remoteSearch.mock.calls
    .map(([request]) => request)
    .filter((request) => request.type === 'start')
    .at(-1) as Extract<RemoteSearchRequest, { type: 'start' }> | undefined;
const report = (batch: Partial<RemoteSearchBatch>) =>
  act(() => {
    const full: RemoteSearchBatch = {
      id: started()!.id,
      entries: [],
      done: false,
      visited: 0,
      folders: 0,
      skipped: 0,
      unreadable: 0,
      cut: 0,
      ...batch,
    };
    for (const listener of listeners) listener({ type: 'remote-search', batch: full });
  });
const rows = () =>
  screen.queryAllByRole('option').map((row) => ({
    name: row.querySelector('.filename')?.textContent,
    where: row.querySelector('.file-where')?.textContent,
  }));
const coverage = () => document.querySelector('.search-coverage summary')?.textContent ?? '';

async function searchSubfolders(text = 'index') {
  const mounted = await mount();
  await mounted.run();
  fireEvent.click(screen.getByRole('button', { name: 'Subfolders' }));
  type(text);
  await waitFor(() => expect(started()).toBeDefined());
  return mounted;
}

beforeEach(() => {
  stubListLayout();
  Object.assign(window, { viewer });
  remoteSearch.mockClear();
  remote.mockClear();
  workspaceOpen.mockClear();
  clearSessions();
  entries = [
    item('index.html'),
    item('robots.txt'),
    item('assets', { kind: 'directory', directory: true, size: 0 }),
  ];
  saved = [];
  startServers();
});
afterEach(() => {
  cleanup();
  servers([]);
});

describe('search on a server plane', () => {
  it('is offered as on this Mac, by the same name, for the person alone', async () => {
    const { command, run, registry } = await mount();
    expect(command()).toMatchObject({ label: 'Search This Folder…', group: 'Navigation' });
    expect(command()?.shortcut).toBeUndefined();
    const found = command()!;
    await expect(
      registry.run({ ...found, context: { ...found.context, invocation: 'custom-action' } }),
    ).rejects.toThrow('This action cannot run from a custom action. Choose it directly.');
    expect(screen.queryByRole('textbox', { name: 'Find files' })).toBeNull();
    await run();
    expect(field()).toBeTruthy();
    expect(command()).toMatchObject({ label: 'Close Folder Search' });
    await run();
    expect(screen.queryByRole('textbox', { name: 'Find files' })).toBeNull();
  });

  it('filters the folder’s items without Subfolders, and asks the server nothing', async () => {
    const { run } = await mount();
    await run();
    type('INDEX');
    expect(rows().map((row) => row.name)).toEqual(['index.html']);
    type('nothing like it');
    expect(screen.getByText('No matching files')).toBeTruthy();
    expect(screen.getByText('Try a different name, or turn on Subfolders.')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(remoteSearch).not.toHaveBeenCalled();
  });

  it('walks the server with Subfolders, shows where each match is and how far it has come', async () => {
    const { id } = await searchSubfolders();
    expect(started()).toEqual({
      type: 'start',
      id: expect.any(String),
      plane: id,
      root: folder,
      query: 'index',
      showHidden: false,
    });
    expect(screen.getByText('Searching…')).toBeTruthy();
    report({ entries: [item('releases/2026/index.html')], visited: 120, folders: 9 });
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(coverage()).toContain('Searching folders… 120 items checked');
    expect(screen.getByRole('button', { name: 'Cancel search' })).toBeTruthy();
    report({ entries: [item('index.html')], visited: 300, folders: 20, done: true });
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()).toEqual([
      { name: 'index.html', where: '' },
      { name: 'index.html', where: 'releases/2026' },
    ]);
    expect(coverage()).toContain('Search finished');
    expect(screen.queryByRole('button', { name: 'Cancel search' })).toBeNull();
    expect(screen.getByText('300 items checked in 20 folders.')).toBeTruthy();
  });

  it('ignores the reports of a search it no longer waits for', async () => {
    await searchSubfolders();
    act(() => {
      for (const listener of listeners)
        listener({
          type: 'remote-search',
          batch: {
            id: '00000000-0000-4000-8000-000000000000',
            entries: [item('elsewhere/index.html')],
            done: true,
            visited: 1,
            folders: 1,
            skipped: 0,
            unreadable: 0,
            cut: 0,
          },
        });
    });
    expect(rows()).toEqual([]);
  });

  it('says when a bound stopped it and what it left out, and why nothing was found', async () => {
    await searchSubfolders();
    report({
      done: true,
      visited: 100_000,
      folders: 812,
      skipped: 2,
      stopped: { bound: 'items', value: 100_000 },
    });
    await waitFor(() =>
      expect(screen.getByText('No matches in the folders searched so far')).toBeTruthy(),
    );
    expect(coverage()).toContain('Stopped after 100,000 items.');
    expect(screen.getByText('2 folders could not be read.')).toBeTruthy();
    expect(screen.getByText('Try a different name.')).toBeTruthy();
    type('robots');
    await waitFor(() => expect(started()?.query).toBe('robots'));
    report({ done: true, visited: 40, folders: 3 });
    await waitFor(() => expect(screen.getByText('No matching files')).toBeTruthy());
  });

  it('stops when the person stops it, when the query changes and when the row closes', async () => {
    const { run } = await searchSubfolders();
    const first = started()!.id;
    fireEvent.click(screen.getByRole('button', { name: 'Cancel search' }));
    expect(remoteSearch).toHaveBeenCalledWith({ type: 'stop', id: first });
    expect(coverage()).toContain('Search stopped');
    type('robots');
    await waitFor(() => expect(started()?.id).not.toBe(first));
    const second = started()!.id;
    await run();
    expect(remoteSearch).toHaveBeenCalledWith({ type: 'stop', id: second });
    expect(screen.queryByRole('textbox', { name: 'Find files' })).toBeNull();
  });

  it('opens a folder it found in the plane, and a file as server files open', async () => {
    const { id } = await searchSubfolders();
    report({
      done: true,
      visited: 30,
      folders: 4,
      entries: [
        item('releases/2026', { kind: 'directory', directory: true, size: 0, name: '2026' }),
        item('releases/2026/index.html'),
      ],
    });
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.doubleClick(screen.getAllByRole('option')[1]!);
    await waitFor(() =>
      expect(workspaceOpen).toHaveBeenCalledWith(
        expect.objectContaining({ path: `${folder}/releases/2026/index.html` }),
        id,
        expect.objectContaining({ another: false }),
      ),
    );
    fireEvent.doubleClick(screen.getByText('2026').closest('.file-row')!);
    const pane = activeWorkspace().panes.find((item) => item.id === id) as FolderPane;
    expect(pane.path).toBe(`${folder}/releases/2026`);
  });

  it('searches only while the server is connected, and never connects for it', async () => {
    const saved = await mount('saved');
    // a server that is not connected has nothing to search
    expect(saved.command()).toBeUndefined();
    cleanup();
    const { run, command } = await mount();
    await run();
    fireEvent.click(screen.getByRole('button', { name: 'Subfolders' }));
    servers([snapshot('saved')]);
    type('index');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(remoteSearch).not.toHaveBeenCalled();
    expect(remote.mock.calls.some(([request]) => request?.type === 'connect')).toBe(false);
    // the row it opened can still be closed
    expect(command()).toMatchObject({ label: 'Close Folder Search' });
    servers([snapshot('ready')]);
    await waitFor(() => expect(started()?.query).toBe('index'));
  });

  it('says that Finder tags are not on a server, and searches nothing for them', async () => {
    const { run } = await mount();
    await run();
    fireEvent.click(screen.getByRole('button', { name: 'Subfolders' }));
    type('tag:Red');
    expect(
      screen.getByText(
        'Finder tags are kept on this Mac. Items on a server have none to search for.',
      ),
    ).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(remoteSearch).not.toHaveBeenCalled();
  });
});

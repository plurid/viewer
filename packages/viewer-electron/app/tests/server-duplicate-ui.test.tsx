// @vitest-environment jsdom
/**
 * Duplicate on a server plane (ADR 0023, package 8): the command for the item under the cursor,
 * the job it starts, and the cursor that goes to the copy once the server has made it.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopEvent, FileEntry, FolderListing, OperationJob } from '../src/domain/contracts';
import type {
  RemoteConnectionSnapshot,
  RemoteOperationRequest,
} from '../src/domain/remote/contracts';
import { remoteConnection } from '../src/domain/remote/connections';
import type { RemoteConnectionState } from '../src/domain/remote/status';
import type * as WorkspaceModule from '../src/renderer/workspace/context';
import { CommandsContext } from '../src/renderer/commands/context';
import { CommandRegistry } from '../src/renderer/commands/registry';
import { ServerFolder } from '../src/renderer/remote/ServerFolder';
import { startServers } from '../src/renderer/remote/servers';
import { receiveJob } from '../src/renderer/state/jobs';
import { getState, initialize, navigate } from '../src/renderer/state/store';

vi.mock('../src/renderer/workspace/context', async (original) => ({
  ...(await original<typeof WorkspaceModule>()),
  useWorkspace: () => ({ rootID: () => undefined, open: vi.fn(), focusPane: vi.fn() }),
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
const item = (name: string, changes: Partial<FileEntry> = {}): FileEntry => ({
  path: `${folder}/${name}`,
  name,
  parent: folder,
  extension: name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '',
  kind: 'file',
  directory: false,
  size: 1200,
  modified: 0,
  created: 0,
  hidden: false,
  mime: 'application/octet-stream',
  identity: 'sftp.server01:file:' + name,
  ...changes,
});

const listeners = new Set<(event: DesktopEvent) => void>();
let entries: FileEntry[] = [];
let saved: RemoteConnectionSnapshot[] = [];
let refusal: Error | undefined;
const job = '11111111-2222-4333-8444-555555555555';
const remoteOperate = vi.fn(async (_request: RemoteOperationRequest): Promise<string> => {
  if (refusal) throw refusal;
  return job;
});
const viewer = {
  onEvent: (listener: (event: DesktopEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  remote: vi.fn(async () => ({ connections: saved })),
  remoteTrash: vi.fn(async () => ({ listing: { items: [], more: 0 } })),
  remoteOperate,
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
  const command = () =>
    registry.list({ paneID: id }).find((entry) => entry.id === 'server-duplicate');
  const run = () => act(() => registry.run(command()!));
  return { id, registry, command, run };
}
const pick = (name: string) => fireEvent.click(screen.getByText(name).closest('.file-row')!);
const selected = (name: string) =>
  screen.getByText(name).closest('.file-row')!.getAttribute('aria-selected');
const ended = (status: OperationJob['status'], to = 'index copy.html'): OperationJob => ({
  id: job,
  revision: 3,
  kind: 'duplicate',
  status,
  sources: [`${folder}/index.html`],
  bytesDone: status === 'completed' ? 1200 : 400,
  bytesTotal: 1200,
  itemsDone: status === 'running' ? 0 : 1,
  itemsTotal: 1,
  completed:
    status === 'completed'
      ? [{ source: `${folder}/index.html`, destination: `${folder}/${to}` }]
      : [],
  errors:
    status === 'failed'
      ? [{ path: `${folder}/index.html`, message: 'The server’s disk is full.' }]
      : [],
  errorCount: status === 'failed' ? 1 : 0,
  undoable: status === 'completed',
});

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  Object.assign(window, { viewer });
  remoteOperate.mockClear();
  entries = [
    item('index.html'),
    item('latest', { kind: 'symlink', linkTarget: 'index.html' }),
    item('old', { kind: 'directory', directory: true, size: 0 }),
  ];
  refusal = undefined;
  saved = [];
  startServers();
});
afterEach(() => {
  cleanup();
  servers([]);
});

describe('Duplicate on a server plane', () => {
  it('is offered for the item under the cursor on a connected server, with this Mac’s key', async () => {
    const { command } = await mount();
    expect(command()).toBeUndefined();
    pick('index.html');
    expect(command()).toMatchObject({ label: 'Duplicate', group: 'Files', shortcut: '⌘D' });
    servers([snapshot('offline')]);
    expect(command()).toBeUndefined();
  });

  it('starts the copy as a job, with no place or name to choose', async () => {
    const { run } = await mount();
    pick('index.html');
    await run();
    expect(remoteOperate).toHaveBeenCalledTimes(1);
    expect(remoteOperate).toHaveBeenCalledWith({
      type: 'duplicate',
      location: `${folder}/index.html`,
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(getState().notice).toBeNull();
  });

  it('duplicates a link as the link it is', async () => {
    const { run } = await mount();
    pick('latest');
    await run();
    expect(remoteOperate).toHaveBeenCalledWith({ type: 'duplicate', location: `${folder}/latest` });
  });

  it('duplicates a folder as a job too, with all it holds', async () => {
    const { run } = await mount();
    pick('old');
    await run();
    expect(remoteOperate).toHaveBeenCalledTimes(1);
    expect(remoteOperate).toHaveBeenCalledWith({ type: 'duplicate', location: `${folder}/old` });
    expect(getState().notice).toBeNull();
  });

  it('moves the cursor to a folder’s copy once the server has made it', async () => {
    const { run } = await mount();
    pick('old');
    await run();
    act(() => receiveJob({ ...ended('running'), sources: [`${folder}/old`], revision: 2 }));
    entries = [item('old copy', { kind: 'directory', directory: true, size: 0 }), ...entries];
    act(() => {
      receiveJob({
        ...ended('completed'),
        sources: [`${folder}/old`],
        completed: [{ source: `${folder}/old`, destination: `${folder}/old copy` }],
      });
      for (const listener of listeners) listener({ type: 'folder-changed', path: folder });
    });
    await waitFor(() => expect(screen.getByText('old copy')).toBeTruthy());
    expect(selected('old copy')).toBe('true');
    expect(selected('old')).toBe('false');
  });

  it('says why when the copy cannot start', async () => {
    refusal = new Error('Connect to this server first.');
    const { run } = await mount();
    pick('index.html');
    await run();
    expect(getState()).toMatchObject({
      notice: 'Connect to this server first.',
      noticeKind: 'error',
    });
  });

  it('moves the cursor to the copy once the server has made it', async () => {
    const { run } = await mount();
    pick('index.html');
    await run();
    act(() => receiveJob({ ...ended('running'), revision: 2 }));
    expect(selected('index.html')).toBe('true');
    // the name the server gave it, which a second copy would not share
    entries = [item('index copy 2.html'), ...entries];
    act(() => {
      receiveJob(ended('completed', 'index copy 2.html'));
      // what the desktop says of a folder a job changed
      for (const listener of listeners) listener({ type: 'folder-changed', path: folder });
    });
    await waitFor(() => expect(screen.getByText('index copy 2.html')).toBeTruthy());
    expect(selected('index copy 2.html')).toBe('true');
    expect(selected('index.html')).toBe('false');
  });

  it('leaves the cursor on the item the person moved it to while the copy ran', async () => {
    const { run } = await mount();
    pick('index.html');
    await run();
    act(() => receiveJob({ ...ended('running'), revision: 2 }));
    pick('latest');
    entries = [item('index copy.html'), ...entries];
    act(() => {
      receiveJob(ended('completed'));
      for (const listener of listeners) listener({ type: 'folder-changed', path: folder });
    });
    await waitFor(() => expect(screen.getByText('index copy.html')).toBeTruthy());
    expect(selected('latest')).toBe('true');
    expect(selected('index copy.html')).toBe('false');
  });

  it('leaves the cursor where it is when the copy fails or is cancelled', async () => {
    for (const status of ['failed', 'cancelled'] as const) {
      const { run } = await mount();
      pick('index.html');
      await run();
      act(() => receiveJob({ ...ended('running'), revision: 2 }));
      act(() => receiveJob(ended(status)));
      expect(selected('index.html')).toBe('true');
      cleanup();
    }
  });

  it('is the person’s own: marked for servers, and closed to custom actions', async () => {
    const { command, registry } = await mount();
    pick('index.html');
    const found = command()!;
    await expect(
      registry.run({ ...found, context: { ...found.context, invocation: 'custom-action' } }),
    ).rejects.toThrow('This action cannot run from a custom action. Choose it directly.');
    expect(remoteOperate).not.toHaveBeenCalled();
  });
});

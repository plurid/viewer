// @vitest-environment jsdom
/**
 * Rename on a server plane (ADR 0023, package 8): the command for the item under the cursor, its
 * name dialog, and the cursor that goes with the item once its job has renamed it.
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
  const command = () => registry.list({ paneID: id }).find((entry) => entry.id === 'server-rename');
  const run = () => act(() => registry.run(command()!));
  return { id, registry, command, run };
}
const pick = (name: string) => fireEvent.click(screen.getByText(name).closest('.file-row')!);
const field = () => screen.getByLabelText('Name') as HTMLInputElement;
const submit = () => act(async () => void fireEvent.submit(field().closest('form')!));
const ended = (status: OperationJob['status'], to: string): OperationJob => ({
  id: job,
  revision: 3,
  kind: 'rename',
  status,
  sources: [`${folder}/index.html`],
  bytesDone: 0,
  bytesTotal: 0,
  itemsDone: 1,
  itemsTotal: 1,
  completed:
    status === 'completed'
      ? [{ source: `${folder}/index.html`, destination: `${folder}/${to}` }]
      : [],
  errors:
    status === 'failed'
      ? [{ path: `${folder}/index.html`, message: 'Another item is already named that.' }]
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
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  Object.assign(window, { viewer });
  remoteOperate.mockClear();
  entries = [item('index.html'), item('old', { kind: 'directory', directory: true, size: 0 })];
  refusal = undefined;
  saved = [];
  startServers();
});
afterEach(() => {
  cleanup();
  servers([]);
});

describe('Rename… on a server plane', () => {
  it('is offered for the item under the cursor on a connected server', async () => {
    const { command } = await mount();
    expect(command()).toBeUndefined();
    pick('index.html');
    expect(command()).toMatchObject({ label: 'Rename…', group: 'Files' });
    servers([snapshot('offline')]);
    expect(command()).toBeUndefined();
  });

  it('asks for the name with the item’s own, its stem selected, and names the server', async () => {
    const { run } = await mount();
    pick('index.html');
    await run();
    expect(screen.getByRole('dialog', { name: 'Rename “index.html” on Build box' })).toBeTruthy();
    expect(field().value).toBe('index.html');
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, 'index'.length]);
    expect(remoteOperate).not.toHaveBeenCalled();
  });

  it('starts the rename as a job and closes', async () => {
    const { run } = await mount();
    pick('index.html');
    await run();
    fireEvent.change(field(), { target: { value: 'home.html' } });
    await submit();
    expect(remoteOperate).toHaveBeenCalledTimes(1);
    expect(remoteOperate).toHaveBeenCalledWith({
      type: 'rename',
      location: `${folder}/index.html`,
      name: 'home.html',
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('asks the server nothing for the name the item already has', async () => {
    const { run } = await mount();
    pick('index.html');
    await run();
    await submit();
    expect(remoteOperate).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it.each(['a/b', '..'])('keeps the dialog for “%s”, a name no server takes', async (name) => {
    const { run } = await mount();
    pick('index.html');
    await run();
    fireEvent.change(field(), { target: { value: name } });
    await submit();
    expect(screen.getByRole('alert').textContent).toBe(
      'Enter a name the server can use: without “/”, and not “.” or “..”.',
    );
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(remoteOperate).not.toHaveBeenCalled();
  });

  it('says why in the dialog when the rename cannot start', async () => {
    refusal = new Error('Connect to this server first.');
    const { run } = await mount();
    pick('index.html');
    await run();
    fireEvent.change(field(), { target: { value: 'home.html' } });
    await submit();
    expect(screen.getByRole('alert').textContent).toBe('Connect to this server first.');
    expect(field().value).toBe('home.html');
  });

  it('keeps the cursor on the item once the server has renamed it', async () => {
    const { run } = await mount();
    pick('index.html');
    await run();
    fireEvent.change(field(), { target: { value: 'home.html' } });
    await submit();
    act(() => receiveJob({ ...ended('running', 'home.html'), revision: 2 }));
    entries = [item('home.html'), entries[1]!];
    act(() => {
      receiveJob(ended('completed', 'home.html'));
      // what the desktop says of a folder a job changed
      for (const listener of listeners) listener({ type: 'folder-changed', path: folder });
    });
    await waitFor(() => expect(screen.getByText('home.html')).toBeTruthy());
    expect(screen.getByText('home.html').closest('.file-row')!.getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  it('leaves the cursor on the item the person moved it to before the rename ended', async () => {
    const { run } = await mount();
    pick('index.html');
    await run();
    fireEvent.change(field(), { target: { value: 'home.html' } });
    await submit();
    act(() => receiveJob({ ...ended('running', 'home.html'), revision: 2 }));
    const other = entries[1]!;
    pick(other.name);
    entries = [item('home.html'), other];
    act(() => {
      receiveJob(ended('completed', 'home.html'));
      for (const listener of listeners) listener({ type: 'folder-changed', path: folder });
    });
    await waitFor(() => expect(screen.getByText('home.html')).toBeTruthy());
    const selected = (name: string) =>
      screen.getByText(name).closest('.file-row')!.getAttribute('aria-selected');
    expect(selected(other.name)).toBe('true');
    expect(selected('home.html')).toBe('false');
  });

  it('waits through the prompt of a name another item has, and goes to the name Keep Both gave', async () => {
    const { run } = await mount();
    pick('index.html');
    await run();
    fireEvent.change(field(), { target: { value: 'home.html' } });
    await submit();
    act(() =>
      receiveJob({
        ...ended('collision', 'home.html'),
        revision: 2,
        collision: { source: `${folder}/index.html`, destination: `${folder}/home.html` },
      }),
    );
    entries = [item('home copy.html'), item('home.html'), entries[1]!];
    act(() => {
      receiveJob(ended('completed', 'home copy.html'));
      for (const listener of listeners) listener({ type: 'folder-changed', path: folder });
    });
    await waitFor(() => expect(screen.getByText('home copy.html')).toBeTruthy());
    const selected = (name: string) =>
      screen.getByText(name).closest('.file-row')!.getAttribute('aria-selected');
    expect(selected('home copy.html')).toBe('true');
    expect(selected('home.html')).toBe('false');
  });

  it('leaves the cursor where it is when the rename fails', async () => {
    const { run } = await mount();
    pick('index.html');
    await run();
    fireEvent.change(field(), { target: { value: 'old' } });
    await submit();
    act(() => receiveJob({ ...ended('running', 'old'), revision: 2 }));
    act(() => receiveJob(ended('failed', 'old')));
    expect(screen.getByText('index.html').closest('.file-row')!.getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  it('is the person’s own: marked for servers, and closed to custom actions', async () => {
    const { command, registry } = await mount();
    pick('index.html');
    const found = command()!;
    await expect(
      registry.run({ ...found, context: { ...found.context, invocation: 'custom-action' } }),
    ).rejects.toThrow('This action cannot run from a custom action. Choose it directly.');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(remoteOperate).not.toHaveBeenCalled();
  });
});

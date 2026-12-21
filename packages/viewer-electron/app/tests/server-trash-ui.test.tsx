// @vitest-environment jsdom
/**
 * Removal on a server plane (ADR 0023, package 7): Move to Server Trash for the item under the
 * cursor, a file operation whose Undo the plane offers, and the list of what the server's Trash
 * holds with Put Back.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopEvent, FileEntry, FolderListing, OperationJob } from '../src/domain/contracts';
import type {
  RemoteConnectionSnapshot,
  RemoteOperationRequest,
  RemoteTrashReply,
  RemoteTrashRequest,
} from '../src/domain/remote/contracts';
import { remoteConnection } from '../src/domain/remote/connections';
import type { RemoteConnectionState } from '../src/domain/remote/status';
import type { ServerTrashListing } from '../src/domain/remote/trash';
import type * as WorkspaceModule from '../src/renderer/workspace/context';
import { CommandsContext } from '../src/renderer/commands/context';
import { CommandRegistry } from '../src/renderer/commands/registry';
import type { CommandContext } from '../src/renderer/commands/registry';
import { ServerFolder } from '../src/renderer/remote/ServerFolder';
import { startServers } from '../src/renderer/remote/servers';
import { needsOperationsAttention, receiveJob } from '../src/renderer/state/jobs';
import { addPane } from '../src/renderer/state/panes';
import {
  activeWorkspace,
  getState,
  initialize,
  navigate,
  receiveSettings,
} from '../src/renderer/state/store';
import { stubListLayout } from './support/list-layout';

vi.mock('../src/renderer/workspace/context', async (original) => ({
  ...(await original<typeof WorkspaceModule>()),
  useWorkspace: () => ({ rootID: () => undefined, open: vi.fn(), focusPane: vi.fn() }),
}));

const root = 'viewer-sftp://server01';
const local = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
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
const jobID = (order: number) => `1111111${order}-2222-4333-8444-555555555555`;
/** A move to the server's Trash as the desktop reports it: its `order` is its place in history. */
const moveJob = (name: string, order = 1, changes: Partial<OperationJob> = {}): OperationJob => ({
  id: jobID(order),
  revision: 3,
  kind: 'trash',
  status: 'completed',
  sources: [`${folder}/${name}`],
  bytesDone: 0,
  bytesTotal: 0,
  itemsDone: 1,
  itemsTotal: 1,
  completed: [
    { source: `${folder}/${name}`, destination: `${root}/home/al/.viewer-trash/files/${name}` },
  ],
  errors: [],
  errorCount: 0,
  undoable: true,
  historyOrder: order,
  ...changes,
});

const listeners = new Set<(event: DesktopEvent) => void>();
let entries: FileEntry[] = [];
let saved: RemoteConnectionSnapshot[] = [];
/** What the server's Trash lists. */
let held: ServerTrashListing = { items: [], more: 0 };
let refusal: Error | undefined;
let started = 0;
const remoteOperate = vi.fn(async (_request: RemoteOperationRequest): Promise<string> => {
  if (refusal) throw refusal;
  return jobID(++started);
});
const undo = vi.fn(async (_job: string) => {
  if (refusal) throw refusal;
});
const remoteTrash = vi.fn(async (request: RemoteTrashRequest): Promise<RemoteTrashReply> => {
  if (refusal) throw refusal;
  if (request.type === 'restore')
    held = { ...held, items: held.items.filter((entry) => entry.name !== request.name) };
  return { listing: held };
});
const viewer = {
  onEvent: (listener: (event: DesktopEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  remote: vi.fn(async () => ({ connections: saved })),
  remoteTrash,
  remoteOperate,
  undo,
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
  const commands = () => registry.list({ paneID: id });
  const command = (name: string) => commands().find((entry) => entry.id === name);
  const run = (name: string) => act(() => registry.run(command(name)!));
  return { id, registry, commands, command, run };
}
const pick = (name: string) => fireEvent.click(screen.getByText(name).closest('.file-row')!);
const rows = () => screen.queryAllByRole('option').map((row) => row.textContent);
/** The desktop's word of a job: the item has left its folder once the move is done. */
const report = (job: OperationJob) =>
  act(() => {
    if (job.status === 'completed' && job.undoable)
      entries = entries.filter((entry) => entry.path !== job.sources[0]);
    receiveJob(job);
  });
const status = () => screen.queryByRole('status')?.textContent;

beforeEach(() => {
  stubListLayout();
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  Object.assign(window, { viewer });
  remoteTrash.mockClear();
  remoteOperate.mockClear();
  undo.mockClear();
  started = 0;
  entries = [item('index.html'), item('old', { kind: 'directory', directory: true, size: 0 })];
  held = { items: [], more: 0 };
  refusal = undefined;
  saved = [];
  startServers();
});
afterEach(() => {
  cleanup();
  servers([]);
});

describe('Move to Server Trash', () => {
  it('is offered for the item under the cursor on a connected server, by ⌘⌫', async () => {
    const { command } = await mount();
    expect(command('server-trash')).toBeUndefined();
    pick('index.html');
    expect(command('server-trash')).toMatchObject({
      label: 'Move to Server Trash…',
      shortcut: '⌘⌫',
      group: 'Files',
    });
    servers([snapshot('offline')]);
    expect(command('server-trash')).toBeUndefined();
  });

  it('asks first, naming the item and the server, and moves nothing on Cancel', async () => {
    const { run } = await mount();
    pick('old');
    await run('server-trash');
    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('header strong')?.textContent).toBe(
      'Move to the Trash on Build box?',
    );
    expect(dialog.textContent).toContain(
      '“old” will be moved to the Trash of your account on Build box, with everything in it.',
    );
    expect(dialog.textContent).toContain('Viewer deletes nothing on a server.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(remoteOperate).not.toHaveBeenCalled();
  });

  it('starts the move as a file operation on confirm, then offers its Undo in the plane', async () => {
    const { run, command } = await mount();
    pick('index.html');
    await run('server-trash');
    expect(screen.getByRole('dialog').textContent).toContain(
      '“index.html” will be moved to the Trash of your account on Build box.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Move to Trash' }));
    await waitFor(() =>
      expect(remoteOperate).toHaveBeenCalledExactlyOnceWith({
        type: 'trash',
        locations: [`${folder}/index.html`],
      }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    // nothing is said to be in the Trash before the server has moved it
    report(moveJob('index.html', 1, { status: 'running', revision: 2, undoable: false }));
    expect(status()).toBeUndefined();
    expect(command('server-trash-undo')).toBeUndefined();
    report(moveJob('index.html'));
    expect(status()).toBe('“index.html” is in the Trash on Build box.Undo');
    expect(command('server-trash-undo')?.label).toBe('Undo Move of “index.html” to Server Trash');

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(undo).toHaveBeenCalledExactlyOnceWith(jobID(1)));
    // the offer goes when the desktop says the move is undone, not before
    expect(status()).toBe('“index.html” is in the Trash on Build box.Undo');
    report(moveJob('index.html', 1, { revision: 4, undoable: false, historyOrder: undefined }));
    expect(status()).toBeUndefined();
    expect(command('server-trash-undo')).toBeUndefined();
  });

  it('confirms with Return, once', async () => {
    const { run } = await mount();
    pick('index.html');
    await run('server-trash');
    const dialog = screen.getByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Enter' });
    fireEvent.keyDown(dialog, { key: 'Enter' });
    await waitFor(() => expect(remoteOperate).toHaveBeenCalled());
    expect(remoteOperate).toHaveBeenCalledTimes(1);
  });

  it('moves at once when the person turned the Trash question off', async () => {
    const { run, command } = await mount();
    const current = getState().settings;
    act(() =>
      receiveSettings({
        ...current,
        revision: current.revision + 1,
        settings: {
          ...current.settings,
          browsing: { ...current.settings.browsing, confirmTrash: false },
        },
      }),
    );
    pick('index.html');
    expect(command('server-trash')?.label).toBe('Move to Server Trash');
    await run('server-trash');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(remoteOperate).toHaveBeenCalledExactlyOnceWith({
      type: 'trash',
      locations: [`${folder}/index.html`],
    });
  });

  it('leaves an item that stays to File Operations, which says why in the Trash’s own words', async () => {
    const { run } = await mount();
    pick('index.html');
    await run('server-trash');
    fireEvent.click(screen.getByRole('button', { name: 'Move to Trash' }));
    await waitFor(() => expect(remoteOperate).toHaveBeenCalled());
    report(
      moveJob('index.html', 1, {
        status: 'failed',
        undoable: false,
        completed: [],
        errorCount: 1,
        errors: [
          {
            path: `${folder}/index.html`,
            message:
              'Viewer can’t move “index.html” to the server’s Trash. The server’s disk is full. Nothing was removed.',
          },
        ],
      }),
    );
    expect(status()).toBeUndefined();
    expect(needsOperationsAttention()).toBe(true);
    expect(rows()).toHaveLength(2);
  });

  it('says so when the move could not start', async () => {
    const { run } = await mount();
    refusal = new Error('The file operation queue has closed.');
    pick('index.html');
    await run('server-trash');
    fireEvent.click(screen.getByRole('button', { name: 'Move to Trash' }));
    await waitFor(() => expect(getState().notice).toBe(refusal!.message));
    expect(getState().noticeKind).toBe('error');
    expect(status()).toBeUndefined();
  });

  it('drops the offer of Undo from the plane when it shows another folder', async () => {
    const { run, id, command } = await mount();
    pick('index.html');
    await run('server-trash');
    fireEvent.click(screen.getByRole('button', { name: 'Move to Trash' }));
    await waitFor(() => expect(remoteOperate).toHaveBeenCalled());
    report(moveJob('index.html'));
    expect(status()).toBeTruthy();
    act(() => navigate(id, root + '/srv'));
    await waitFor(() => expect(status()).toBeUndefined());
    // the command still undoes it
    expect(command('server-trash-undo')).toBeTruthy();
  });

  it('offers no Undo in the plane for a move another window or plane made', async () => {
    const { command } = await mount();
    report(moveJob('index.html'));
    expect(status()).toBeUndefined();
    expect(command('server-trash-undo')).toBeTruthy();
  });
});

describe('Undo Move to Server Trash', () => {
  it('is offered for the newest move that can be undone, also while disconnected', async () => {
    const { command, run } = await mount('offline');
    report(moveJob('a.txt', 1));
    report(moveJob('b.txt', 2));
    expect(command('server-trash-undo')?.label).toBe('Undo Move of “b.txt” to Server Trash');
    await run('server-trash-undo');
    expect(undo).toHaveBeenCalledExactlyOnceWith(jobID(2));
    report(moveJob('b.txt', 2, { revision: 4, undoable: false, historyOrder: undefined }));
    expect(command('server-trash-undo')?.label).toBe('Undo Move of “a.txt” to Server Trash');
  });

  it('says why a move stays as it is, and keeps the offer', async () => {
    const { command, run } = await mount();
    report(moveJob('a.txt'));
    refusal = new Error('“a.txt” is no longer in the server’s Trash.');
    await expect(run('server-trash-undo')).rejects.toThrow(refusal.message);
    expect(command('server-trash-undo')).toBeTruthy();
  });

  it('is absent when nothing was moved, and for what is no move to this server’s Trash', async () => {
    const { command } = await mount();
    expect(command('server-trash-undo')).toBeUndefined();
    // a rename on this server, a move on another server, a move on this Mac, a move not done
    report(moveJob('a.txt', 1, { kind: 'rename' }));
    report(moveJob('b.txt', 2, { sources: ['viewer-sftp://server02/srv/site/b.txt'] }));
    report(moveJob('c.txt', 3, { sources: ['/Users/al/c.txt'] }));
    report(moveJob('d.txt', 4, { status: 'failed', undoable: false }));
    expect(command('server-trash-undo')).toBeUndefined();
  });
});

describe('Server Trash…', () => {
  const listed = (): ServerTrashListing => ({
    more: 0,
    items: [
      {
        name: 'index.html',
        root: '/home/al/.viewer-trash',
        kind: 'file',
        size: 1200,
        original: '/srv/site/index.html',
        // what the record states (no zone), and when the server says it was written
        deleted: '2026-12-20T10:11:12',
        removed: Date.parse('2026-12-20T12:11:12+02:00'),
      },
      {
        name: 'Old photos',
        root: '/home/al/.local/share/Trash',
        kind: 'directory',
        original: '/home/al/Old photos',
        deleted: '2025-03-04T05:06:07',
      },
      { name: 'stray', root: '/home/al/.viewer-trash', kind: 'file', size: 5 },
    ],
  });

  it('is offered on a connected server and lists what can be put back', async () => {
    held = listed();
    const { command, run } = await mount();
    expect(command('server-trash-list')).toMatchObject({ label: 'Server Trash…', group: 'Server' });
    await run('server-trash-list');
    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('header strong')?.textContent).toBe('Trash on Build box');
    const items = await within(dialog).findAllByRole('listitem');
    expect(items.map((entry) => entry.querySelector('.server-trash-item')!.textContent)).toEqual([
      // on this Mac's clock, from the server's date of the record
      `index.htmlFrom /srv/site · removed ${local.format(Date.parse('2026-12-20T10:11:12Z'))} · 1.2 KB`,
      // a record the server gave no date for: its own words, as written
      'Old photosFrom /home/al · removed 2025-03-04 05:06',
      'strayIts Trash record does not say where it was · 5 B',
    ]);
    expect(dialog.textContent).toContain('Viewer never empties a server’s Trash.');
    // an item that does not say where it was has nowhere to go back to
    expect(
      within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Put back stray' }).disabled,
    ).toBe(true);
  });

  it('puts an item back and lists what is left', async () => {
    held = listed();
    const { run } = await mount();
    await run('server-trash-list');
    fireEvent.click(await screen.findByRole('button', { name: 'Put back Old photos' }));
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2));
    expect(remoteTrash).toHaveBeenLastCalledWith({
      type: 'restore',
      connection: 'server01',
      root: '/home/al/.local/share/Trash',
      name: 'Old photos',
    });
  });

  it('keeps the list and says why when an item cannot go back', async () => {
    held = listed();
    const { run } = await mount();
    await run('server-trash-list');
    const button = await screen.findByRole('button', { name: 'Put back index.html' });
    refusal = new Error('Another item is now named “index.html” in that folder.');
    fireEvent.click(button);
    expect((await screen.findByRole('alert')).textContent).toBe(refusal.message);
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });

  it('says an empty Trash is empty, and counts what it does not list', async () => {
    const { run } = await mount();
    await run('server-trash-list');
    expect((await screen.findByRole('dialog')).textContent).toContain(
      'The Trash of your account on Build box is empty.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    held = { ...listed(), more: 12 };
    await run('server-trash-list');
    await waitFor(() =>
      expect(screen.getByRole('dialog').textContent).toContain(
        '12 more items are in the Trash. The newest are listed.',
      ),
    );
  });

  it('says so when the server does not answer', async () => {
    const { run } = await mount();
    refusal = new Error('Connect to this server first.');
    await run('server-trash-list');
    expect((await screen.findByRole('alert')).textContent).toBe('Connect to this server first.');
  });
});

describe('the three commands', () => {
  it('answer for their own plane: another plane of the same server is not offered this one’s', async () => {
    const { registry, id } = await mount();
    report(moveJob('a.txt'));
    pick('index.html');
    const other = addPane(root + '/srv', 'folder', true);
    const about = (paneID: string, selection: FileEntry[]): CommandContext => ({
      scope: 'folder',
      workspaceID: activeWorkspace().id,
      paneID,
      directory: root + '/srv',
      path: root + '/srv',
      selection,
      clipboard: null,
      jobs: [],
    });
    const offered = (paneID: string) =>
      registry
        .list({ sources: ['folder:' + id], context: about(paneID, [item('index.html')]) })
        .map((command) => command.id)
        .filter((name) => name.startsWith('server-trash'));
    expect(offered(id)).toEqual(['server-trash', 'server-trash-undo', 'server-trash-list']);
    expect(offered(other.id)).toEqual([]);
  });

  it('are the person’s own: marked for servers, and closed to custom actions', async () => {
    const { registry, id } = await mount();
    report(moveJob('a.txt'));
    pick('index.html');
    for (const name of ['server-trash', 'server-trash-undo', 'server-trash-list']) {
      const found = registry.list({ paneID: id }).find((entry) => entry.id === name)!;
      expect(found, name).toBeTruthy();
      await expect(
        registry.run({ ...found, context: { ...found.context, invocation: 'custom-action' } }),
      ).rejects.toThrow('This action cannot run from a custom action. Choose it directly.');
    }
    expect(remoteOperate).not.toHaveBeenCalled();
    expect(undo).not.toHaveBeenCalled();
    expect(remoteTrash).not.toHaveBeenCalled();
  });
});

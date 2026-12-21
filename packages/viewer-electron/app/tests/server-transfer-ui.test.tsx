// @vitest-environment jsdom
/**
 * Copy and Move between this Mac and a server, and between servers, in the window (ADR 0023,
 * package 9): the commands of a pair whose other plane is on a server, the job each starts, and how
 * File Operations names both places. Only the person starts one.
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopEvent, FileEntry, FolderPane, OperationJob } from '../src/domain/contracts';
import type {
  RemoteConnectionSnapshot,
  RemoteOperationRequest,
} from '../src/domain/remote/contracts';
import { agentCommandID } from '../src/domain/agents/safety';
import { remoteConnection } from '../src/domain/remote/connections';
import type { RemoteConnectionState } from '../src/domain/remote/status';
import type { CommandContext, CommandDefinition } from '../src/renderer/commands/registry';
import { CommandRegistry } from '../src/renderer/commands/registry';
import { pairCommands } from '../src/renderer/commands/window-commands/pair';
import { windowScopes } from '../src/renderer/commands/window-commands/scope';
import type { WindowActions } from '../src/renderer/commands/window-commands/scope';
import { OperationsPanel } from '../src/renderer/operations/OperationsPanel';
import { startServers } from '../src/renderer/remote/servers';
import {
  serverToPairCommands,
  serverTransferCommandIDs,
} from '../src/renderer/remote/transfer-commands';
import { addPane, pairPanes } from '../src/renderer/state/panes';
import {
  activeWorkspace,
  getState,
  initialize,
  navigate,
  receiveJob,
  setOperationsOpen,
} from '../src/renderer/state/store';

const at = (file: string, connection = 'server01') => `viewer-sftp://${connection}${file}`;
const snapshot = (
  id: string,
  name: string,
  state: RemoteConnectionState = 'ready',
): RemoteConnectionSnapshot => ({
  connection: remoteConnection.parse({ id, name, host: `${id}.example.com`, user: 'al' }),
  state,
  attempt: 0,
  since: 0,
  ...(state === 'ready' ? { home: '/home/al' } : {}),
});
const listeners = new Set<(event: DesktopEvent) => void>();
const remoteOperate = vi.fn(async (_request: RemoteOperationRequest) => 'job');
const operate = vi.fn(async () => 'job');
const report = vi.fn();

function servers(connections: RemoteConnectionSnapshot[]) {
  act(() => {
    for (const listener of listeners) listener({ type: 'remote', connections });
  });
}

beforeEach(() => {
  remoteOperate.mockClear();
  operate.mockClear();
  Object.assign(window, {
    viewer: {
      onEvent: (listener: (event: DesktopEvent) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      remote: vi.fn(async () => ({ connections: [] })),
      remoteOperate,
      operate,
      save: vi.fn(async () => {}),
      clipboard: vi.fn(async () => null),
      undo: vi.fn(async () => {}),
      reportError: report,
    },
  });
  initialize({
    home: '/Users/al',
    platform: 'darwin',
    state: null,
    locations: [],
    openPaths: [],
    serversAvailable: true,
  });
  startServers();
});
afterEach(() => {
  cleanup();
  servers([]);
});

const pane = (id: string) =>
  activeWorkspace().panes.find((item) => item.id === id) as FolderPane | undefined;
const entry = (path: string): FileEntry =>
  ({ path, name: path.slice(path.lastIndexOf('/') + 1) }) as FileEntry;
const label = (command: CommandDefinition, context: CommandContext) =>
  typeof command.label === 'function' ? command.label(context) : command.label;

/** A plane of this Mac paired with a plane showing `other`. */
function pair(other: string) {
  const mac = getState().activePane;
  navigate(mac, '/Users/al/Projects');
  const partner = addPane(other, 'folder', true);
  act(() => pairPanes(mac, partner.id));
  return { mac, partner: partner.id };
}
const actions = {
  workspace: { focusPane: vi.fn() },
  ready: true,
  palette: vi.fn(),
} as unknown as WindowActions;
const windowCommand = (id: string) =>
  pairCommands(windowScopes(actions)).find((command) => command.id === id)!;
const macContext = (id: string, selection: string[]): CommandContext =>
  ({
    scope: 'window',
    workspaceID: activeWorkspace().id,
    paneID: id,
    folder: pane(id),
    directory: pane(id)?.path,
    selection: selection.map(entry),
  }) as unknown as CommandContext;

describe('Copy and Move from this Mac to a server’s plane', () => {
  it('copies the selection to the server folder of the pair, as a job', async () => {
    const { mac } = pair(at('/srv/site'));
    servers([snapshot('server01', 'Build box')]);
    const chosen = macContext(mac, ['/Users/al/Projects/notes.txt', '/Users/al/Projects/www']);
    const copy = windowCommand('copy-to-server-pair');

    expect(copy.when(chosen)).toBe(true);
    expect(label(copy, chosen)).toBe('Copy to site');
    await copy.run(chosen);
    expect(remoteOperate).toHaveBeenCalledWith({
      type: 'copy',
      sources: ['/Users/al/Projects/notes.txt', '/Users/al/Projects/www'],
      destination: at('/srv/site'),
    });
    await windowCommand('move-to-server-pair').run(chosen);
    expect(remoteOperate).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'move' }));
    // the copy between this Mac's folders never reaches a server
    expect(windowCommand('copy-to-pair').when(chosen)).toBe(false);
    expect(windowCommand('move-to-pair').when(chosen)).toBe(false);
    expect(operate).not.toHaveBeenCalled();
  });

  it('names a server’s root by the server', () => {
    const { mac } = pair(at('/'));
    servers([snapshot('server01', 'Build box')]);
    const chosen = macContext(mac, ['/Users/al/Projects/notes.txt']);
    expect(label(windowCommand('copy-to-server-pair'), chosen)).toBe('Copy to Build box');
  });

  it('is not offered without a selection, a connected server or a server plane in the pair', () => {
    const { mac } = pair(at('/srv/site'));
    const copy = windowCommand('copy-to-server-pair');
    servers([snapshot('server01', 'Build box', 'disconnected')]);
    expect(copy.when(macContext(mac, ['/Users/al/Projects/notes.txt']))).toBe(false);
    servers([snapshot('server01', 'Build box')]);
    expect(copy.when(macContext(mac, []))).toBe(false);
    navigate(getState().activePane, '/Users/al/Projects');
    const other = pane(mac)!.pair!;
    navigate(other, '/Users/al/Archive');
    expect(copy.when(macContext(mac, ['/Users/al/Projects/notes.txt']))).toBe(false);
    expect(
      windowCommand('copy-to-pair').when(macContext(mac, ['/Users/al/Projects/notes.txt'])),
    ).toBe(true);
  });
});

describe('Copy and Move from a server’s plane to the other of its pair', () => {
  const commands = (cursor: FileEntry | undefined, owner: string) =>
    serverToPairCommands({
      owns: (paneID) => paneID === owner,
      cursor: () => cursor,
      usable: () => true,
    });
  const serverContext = (id: string) => ({ scope: 'folder', paneID: id }) as CommandContext;

  it('copies the item under the cursor to a folder of this Mac', async () => {
    const { mac, partner } = pair(at('/srv/site'));
    servers([snapshot('server01', 'Build box')]);
    const [copy, move] = commands(entry(at('/srv/site/notes.txt')), partner);

    expect(copy!.when(serverContext(partner))).toBe(true);
    expect(label(copy!, serverContext(partner))).toBe('Copy to Projects');
    expect(copy).toMatchObject({ servers: true, humanOnly: true, remember: false });
    await copy!.run(serverContext(partner));
    expect(remoteOperate).toHaveBeenCalledWith({
      type: 'copy',
      sources: [at('/srv/site/notes.txt')],
      destination: pane(mac)!.path,
    });
    await move!.run(serverContext(partner));
    expect(remoteOperate).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'move' }));
  });

  it('copies to a plane of another server, once that one is connected too', async () => {
    const { mac, partner } = pair(at('/srv/site'));
    navigate(mac, at('/home/al', 'server02'));
    servers([snapshot('server01', 'Build box'), snapshot('server02', 'Mirror', 'disconnected')]);
    const [copy] = commands(entry(at('/srv/site/notes.txt')), partner);
    expect(copy!.when(serverContext(partner))).toBe(false);
    servers([snapshot('server01', 'Build box'), snapshot('server02', 'Mirror')]);
    expect(copy!.when(serverContext(partner))).toBe(true);
    await copy!.run(serverContext(partner));
    expect(remoteOperate).toHaveBeenCalledWith({
      type: 'copy',
      sources: [at('/srv/site/notes.txt')],
      destination: at('/home/al', 'server02'),
    });
  });

  it('is not offered without an item under the cursor, or without a pair', () => {
    const { partner } = pair(at('/srv/site'));
    servers([snapshot('server01', 'Build box')]);
    expect(commands(undefined, partner)[0]!.when(serverContext(partner))).toBe(false);
    const alone = addPane(at('/srv'), 'folder', true);
    expect(commands(entry(at('/srv/x')), alone.id)[0]!.when(serverContext(alone.id))).toBe(false);
  });
});

describe('who may start one', () => {
  it('is no command an agent may propose, and no custom action can run one', async () => {
    for (const id of serverTransferCommandIDs) expect(() => agentCommandID(id, []), id).toThrow();
    const { mac } = pair(at('/srv/site'));
    servers([snapshot('server01', 'Build box')]);
    const copy = windowCommand('copy-to-server-pair');
    const registry = new CommandRegistry();
    registry.register('window', {
      context: () => macContext(mac, ['/Users/al/Projects/notes.txt']),
      definitions: () => [copy],
    });
    await expect(
      registry.invoke('copy-to-server-pair', {
        sources: ['window'],
        context: { invocation: 'custom-action' },
      }),
    ).rejects.toThrow('This action cannot run from a custom action. Choose it directly.');
    expect(remoteOperate).not.toHaveBeenCalled();
  });
});

describe('a transfer in File Operations', () => {
  const transfer = (changes: Partial<OperationJob>): OperationJob => ({
    id: '11111111-2222-4333-8444-555555555555',
    revision: 2,
    kind: 'copy',
    status: 'running',
    sources: ['/Users/al/Projects/notes.txt'],
    destination: at('/srv/site'),
    current: '/Users/al/Projects/notes.txt',
    bytesDone: 1_048_576,
    bytesTotal: 4_194_304,
    itemsDone: 0,
    itemsTotal: 1,
    completed: [],
    errors: [],
    errorCount: 0,
    undoable: false,
    ...changes,
  });
  const show = (job: OperationJob) => {
    receiveJob({ ...job, revision: 1 });
    receiveJob(job);
    setOperationsOpen(true, true);
    render(<OperationsPanel />);
    servers([snapshot('server01', 'Build box')]);
  };

  it('names the item and the server folder it goes to, with the bytes sent of all', async () => {
    show(transfer({}));
    await waitFor(() =>
      expect(screen.getAllByText(/al@server01\.example\.com:\/srv\/site/).length).toBeGreaterThan(
        0,
      ),
    );
    const places = document.querySelector('.operation-places')!.textContent;
    expect(places).toContain('notes.txt');
    expect(places).toContain(' to ');
    expect(document.body.textContent).toContain('1 MB of 4.2 MB transferred');
    expect(document.body.textContent).toContain('0 of 1 item');
    expect(document.body.textContent).not.toContain('viewer-sftp');
  });

  it('names a server item and the folder of this Mac it goes to', async () => {
    show(
      transfer({
        kind: 'move',
        sources: [at('/srv/site/notes.txt')],
        current: at('/srv/site/notes.txt'),
        destination: '/Users/al/Downloads',
      }),
    );
    await waitFor(() =>
      expect(
        screen.getAllByText(/al@server01\.example\.com:\/srv\/site\/notes\.txt/).length,
      ).toBeGreaterThan(0),
    );
    expect(document.querySelector('.operation-places')!.textContent).toContain('Downloads');
  });

  it('names one place for a copy between this Mac’s folders, as before', () => {
    show(transfer({ destination: '/Users/al/Archive' }));
    expect(document.querySelector('.operation-places')).toBeNull();
  });
});

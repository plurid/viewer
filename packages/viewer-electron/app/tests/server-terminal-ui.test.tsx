// @vitest-environment jsdom
/**
 * A terminal on a server in the window (ADR 0023, package 11): Open Terminal Plane on a server
 * folder, the plane's title, the Start panel a reopened plane shows, and the one button that
 * connects again once the connection ended.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluridPlaneChromeContext } from '@plurid/plurid-data';
import type { CapturedTarget, TerminalStart } from '../src/domain/automation/actions';
import type { DesktopEvent, FileEntry, FolderListing, TerminalPane } from '../src/domain/contracts';
import type { RemoteConnectionSnapshot, RemoteRequest } from '../src/domain/remote/contracts';
import { remoteConnection } from '../src/domain/remote/connections';
import type { RemoteConnectionState } from '../src/domain/remote/status';
import type { RemoteTerminalRequest } from '../src/domain/remote/terminal';
import { serverTerminalEnded, serverTerminalProfileID } from '../src/domain/remote/terminal';
import type * as WorkspaceModule from '../src/renderer/workspace/context';
import type { WorkspaceController } from '../src/renderer/workspace/context';
import { WorkspaceContext } from '../src/renderer/workspace/context';
import { CommandsContext } from '../src/renderer/commands/context';
import { CommandRegistry } from '../src/renderer/commands/registry';
import { ServerFolder } from '../src/renderer/remote/ServerFolder';
import { serverTerminalStarted } from '../src/renderer/remote/server-terminals';
import { startServers } from '../src/renderer/remote/servers';
import { changeWorkspace } from '../src/renderer/state/core';
import { addTerminalPane } from '../src/renderer/state/panes';
import { activeWorkspace, getState, initialize, navigate } from '../src/renderer/state/store';
import { PlaneHeader } from '../src/renderer/workspace/PlaneHeader';
import { TerminalContent } from '../src/renderer/workspace/WorkspaceSurface';

const plane = vi.hoisted(() => ({ id: 'terminal' }));
vi.mock('@plurid/plurid-react', () => ({
  PluridApplication: () => null,
  usePluridApi: () => ({ store: { subscribe: () => () => {} }, getSnapshot: () => ({}) }),
  usePluridPlane: () => ({ parameters: { id: plane.id } }),
}));
// the plane starts its shell as it mounts, through the route it was given
vi.mock('../src/renderer/terminals/TerminalPlane', () => ({
  TerminalPlane: ({
    pane,
    start,
  }: {
    pane: TerminalPane;
    start?(request: TerminalStart): Promise<void>;
  }) => {
    useEffect(() => {
      void start?.({
        id: pane.id,
        workspaceID: 'workspace',
        rootID: pane.id,
        cwd: pane.path,
        profileID: pane.profileID,
        cols: 100,
        rows: 30,
      });
      // one shell a plane, as the real plane starts it
    }, [pane.id]);
    return <div data-testid="running-terminal" />;
  },
}));
const newTerminal = vi.fn((target: CapturedTarget, profileID?: string) => {
  addTerminalPane(target.directory, profileID!, true);
});
vi.mock('../src/renderer/workspace/context', async (original) => ({
  ...(await original<typeof WorkspaceModule>()),
  useWorkspace: () => ({
    rootID: () => undefined,
    open: vi.fn(),
    focusPane: vi.fn(),
    newTerminal,
    selectForDrag: vi.fn(),
    subscribeLinks: () => () => {},
    subtree: () => [],
    parentPaneID: () => undefined,
  }),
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

const listeners = new Set<(event: DesktopEvent) => void>();
let saved: RemoteConnectionSnapshot[] = [];
let connectsTo: RemoteConnectionState = 'ready';
const remote = vi.fn(async (request: RemoteRequest) => {
  if (request.type === 'connect') saved = [snapshot(connectsTo)];
  return { connections: saved };
});
const remoteTerminal = vi.fn(async (_request: RemoteTerminalRequest) => {});
const viewer = {
  onEvent: (listener: (event: DesktopEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  remote,
  remoteTerminal,
  terminalStart: vi.fn(async () => {}),
  terminalClose: vi.fn(async () => {}),
  remoteTrash: vi.fn(async () => ({ listing: { items: [], more: 0 } })),
  list: vi.fn(async (location: string): Promise<FolderListing> => ({
    path: location,
    parent: location,
    entries: [],
  })),
  stat: vi.fn(async (location: string): Promise<FileEntry> => ({
    path: location,
    name: 'site',
    parent: root + '/srv',
    extension: '',
    kind: 'directory',
    directory: true,
    size: 0,
    modified: 0,
    created: 0,
    hidden: false,
    mime: 'inode/directory',
    identity: 'sftp.server01:directory:site',
  })),
  watch: vi.fn(async () => {}),
  unwatch: vi.fn(async () => {}),
  save: vi.fn(async () => {}),
  openSettings: vi.fn(async () => {}),
};

function send(event: DesktopEvent) {
  act(() => {
    for (const listener of listeners) listener(event);
  });
}
function servers(connections: RemoteConnectionSnapshot[]) {
  saved = connections;
  send({ type: 'remote', connections });
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  Object.assign(window, { viewer });
  remote.mockClear();
  remoteTerminal.mockClear();
  newTerminal.mockClear();
  connectsTo = 'ready';
  saved = [];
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

describe('Open Terminal Plane on a server folder', () => {
  function mount(state: RemoteConnectionState = 'ready') {
    const id = getState().activePane;
    navigate(id, folder);
    const registry = new CommandRegistry();
    render(
      <CommandsContext.Provider value={registry}>
        <ServerFolder id={id} />
      </CommandsContext.Provider>,
    );
    servers([snapshot(state)]);
    const command = () =>
      registry.list({ paneID: id }).find((entry) => entry.id === 'server-terminal');
    return { id, registry, command };
  }

  it('is offered by the local command’s name on a connected server’s folder, and only then', () => {
    const { command } = mount();
    expect(command()).toMatchObject({ label: 'Open Terminal Plane', group: 'Terminal' });
    for (const state of ['offline', 'saved', 'connecting', 'needs-sign-in'] as const) {
      servers([snapshot(state)]);
      expect(command(), state).toBeUndefined();
    }
  });

  it('opens a terminal plane on the folder, whose shell starts at once', async () => {
    const { registry, command } = mount();
    await act(() => registry.run(command()!));
    expect(newTerminal).toHaveBeenCalledWith(
      expect.objectContaining({ directory: folder }),
      serverTerminalProfileID,
    );
    const pane = activeWorkspace().panes.find((item) => item.type === 'terminal')!;
    expect(pane).toMatchObject({ path: folder, profileID: serverTerminalProfileID });
    expect(serverTerminalStarted(pane.id)).toBe(true);
  });

  it('is the person’s own: closed to custom actions', async () => {
    const { registry, command } = mount();
    const found = command()!;
    await expect(
      registry.run({ ...found, context: { ...found.context, invocation: 'custom-action' } }),
    ).rejects.toThrow('This action cannot run from a custom action. Choose it directly.');
    expect(newTerminal).not.toHaveBeenCalled();
  });
});

describe('a terminal plane on a server', () => {
  const controller = { rootID: (id: string) => id } as unknown as WorkspaceController;
  function reopened(id = 'terminal') {
    plane.id = id;
    changeWorkspace((space) => ({
      ...space,
      roots: [id],
      activePane: id,
      panes: [{ id, type: 'terminal', path: folder, profileID: serverTerminalProfileID }],
    }));
  }
  const content = () =>
    render(
      <WorkspaceContext.Provider value={controller}>
        <TerminalContent />
      </WorkspaceContext.Provider>,
    );

  it('shows a reopened plane’s server and folder with one button, and connects nothing', () => {
    reopened('reopened');
    servers([snapshot('saved')]);
    content();
    expect(screen.getByText('Terminal on Build box')).toBeTruthy();
    expect(screen.getAllByText('al@build.example.com:/srv/site').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Start Terminal' })).toHaveLength(1);
    expect(screen.queryByTestId('running-terminal')).toBeNull();
    expect(remote).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'connect' }));
    expect(remoteTerminal).not.toHaveBeenCalled();
  });

  it('connects when it must, then starts the shell in that folder, from one click', async () => {
    reopened('connects');
    servers([snapshot('saved')]);
    content();
    fireEvent.click(screen.getByRole('button', { name: 'Start Terminal' }));
    await screen.findByTestId('running-terminal');
    expect(remote).toHaveBeenCalledWith({ type: 'connect', id: 'server01' });
    await waitFor(() =>
      expect(remoteTerminal).toHaveBeenCalledWith({
        id: 'connects',
        workspaceID: 'workspace',
        rootID: 'connects',
        location: folder,
        cols: 100,
        rows: 30,
      }),
    );
    expect(viewer.terminalStart).not.toHaveBeenCalled();
  });

  it('says why when the server can not be reached, and starts nothing', async () => {
    reopened('unreachable');
    servers([snapshot('saved')]);
    connectsTo = 'unreachable';
    content();
    fireEvent.click(screen.getByRole('button', { name: 'Start Terminal' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Can’t reach Build box. Check your network, and that the server accepts SSH connections.',
    );
    expect(screen.queryByTestId('running-terminal')).toBeNull();
    expect(remoteTerminal).not.toHaveBeenCalled();
  });

  it('offers to connect again once its connection ended, and starts a new shell from that button', async () => {
    reopened('ended');
    servers([snapshot('ready')]);
    content();
    fireEvent.click(screen.getByRole('button', { name: 'Start Terminal' }));
    await waitFor(() => expect(remoteTerminal).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: 'Connect to Build box' })).toBeNull();
    servers([snapshot('offline')]);
    send({
      type: 'terminal',
      event: { type: 'error', id: 'ended', message: serverTerminalEnded('Build box') },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Connect to Build box' }));
    await waitFor(() => expect(remoteTerminal).toHaveBeenCalledTimes(2));
    expect(remote).toHaveBeenCalledWith({ type: 'connect', id: 'server01' });
    expect(viewer.terminalClose).toHaveBeenCalledWith('ended');
    expect(screen.queryByRole('button', { name: 'Connect to Build box' })).toBeNull();
  });

  it('names the server, then the folder, in its header, and the place as the person types it', () => {
    reopened('titled');
    servers([snapshot('ready')]);
    const view = render(
      createElement(
        WorkspaceContext.Provider,
        {
          value: {
            selectForDrag: vi.fn(),
            subscribeLinks: () => () => {},
            subtree: () => [],
            parentPaneID: () => undefined,
          } as unknown as WorkspaceController,
        },
        createElement(
          CommandsContext.Provider,
          { value: new CommandRegistry() },
          createElement(PlaneHeader, {
            context: {
              treePlane: {
                routeDivisions: {
                  plane: { parameters: { id: 'titled' } },
                  path: { parameters: {} },
                },
              },
            } as unknown as PluridPlaneChromeContext,
          }),
        ),
      ),
    );
    const title = view.container.querySelector('.plane-title')!;
    expect(title.textContent).toBe('Terminal on Build box · site');
    expect(view.container.querySelector('[title="al@build.example.com:/srv/site"]')).toBeTruthy();
  });
});

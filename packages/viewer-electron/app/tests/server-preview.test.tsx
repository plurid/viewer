// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { schemas } from '../src/desktop/ipc/schemas';
import type { DesktopEvent, FileEntry, Resource, ViewerAPI } from '../src/domain/contracts';
import type { RemoteConnectionSnapshot, RemoteReply } from '../src/domain/remote/contracts';
import { remoteConnection } from '../src/domain/remote/connections';
import type { RemoteConnectionState } from '../src/domain/remote/status';
import { useAgentCatalog } from '../src/renderer/app/useAgentCatalog';
import { CommandsContext } from '../src/renderer/commands/context';
import { CommandRegistry } from '../src/renderer/commands/registry';
import type { CommandContext } from '../src/renderer/commands/registry';
import { openServerFile, opensAsServerFile } from '../src/renderer/remote/open';
import { ServerPreview } from '../src/renderer/remote/ServerPreview';
import { startServers } from '../src/renderer/remote/servers';
import { update } from '../src/renderer/state/core';
import { addPane, setActivePane } from '../src/renderer/state/panes';
import { activeWorkspace, getState, initialize } from '../src/renderer/state/store';
import { NativeOpenActions } from '../src/renderer/ui/navigation/NativeOpenActions';

// the host that shows the bytes is not under test: it says what it was given
const hostProps = vi.fn();
vi.mock('../src/renderer/previews/PreviewHost', () => ({
  PreviewHost: (props: { resource?: Resource; path?: string; editable?: boolean }) => {
    hostProps(props);
    return <div data-testid="shown">{props.resource?.entry.name}</div>;
  },
}));

const root = 'viewer-sftp://server01';
const file = root + '/srv/notes.txt';
const snapshot = (
  state: RemoteConnectionState,
  changes: Partial<RemoteConnectionSnapshot> = {},
): RemoteConnectionSnapshot => ({
  connection: remoteConnection.parse({
    id: 'server01',
    name: 'Build box',
    host: 'build.example.com',
    user: 'al',
  }),
  state,
  attempt: 0,
  since: 0,
  ...changes,
});
const entry = (location: string, changes: Partial<FileEntry> = {}): FileEntry => {
  const name = location.slice(location.lastIndexOf('/') + 1);
  return {
    path: location,
    name,
    parent: location.slice(0, location.lastIndexOf('/')),
    extension: name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '',
    kind: 'file',
    directory: false,
    size: 1200,
    modified: 0,
    created: 0,
    hidden: false,
    mime: 'text/plain',
    identity: 'sftp.server01:file:' + name,
    ...changes,
  };
};
let granted = 0;
const resourceOf = (location: string): Resource => {
  const id = `resource-${++granted}`;
  return { id, url: `viewer-resource://${id}/asset/notes.txt`, entry: entry(location) };
};
const failure = (code: string, message = 'sftp: status 4 from /srv/notes.txt') =>
  Object.assign(new Error(message), { code });

const listeners = new Set<(event: DesktopEvent) => void>();
let saved: RemoteConnectionSnapshot[] = [];
const resource = vi.fn(async (location: string, _requestID?: string) => resourceOf(location));
const viewer = {
  onEvent: (listener: (event: DesktopEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  remote: vi.fn(async (): Promise<RemoteReply> => ({ connections: saved })),
  resource,
  release: vi.fn(async () => {}),
  // the plane follows its file: it watches the file's folder and looks at the file on a change
  watch: vi.fn(async () => {}),
  unwatch: vi.fn(async () => {}),
  stat: vi.fn(async (location: string) => entry(location)),
  clipboardWriteText: vi.fn(async () => {}),
  openSettings: vi.fn(async () => {}),
  diagnosticReport: vi.fn(async () => {}),
  save: vi.fn(async () => {}),
  openExternal: vi.fn(async () => {}),
  applications: vi.fn(async () => ({ defaultName: 'TextEdit', applications: [] })),
};
function servers(connections: RemoteConnectionSnapshot[]) {
  saved = connections;
  act(() => {
    for (const listener of listeners) {
      listener({ type: 'remote', connections });
    }
  });
}
function mount(active = true, location = file) {
  const registry = new CommandRegistry();
  const tree = (path: string, shown: boolean) => (
    <CommandsContext.Provider value={registry}>
      <ServerPreview path={path} paneID="pane-1" active={shown} interactive />
    </CommandsContext.Provider>
  );
  const view = render(tree(location, active));
  return {
    registry,
    view,
    show: (path: string, shown = true) => view.rerender(tree(path, shown)),
  };
}
const shown = () => screen.queryByTestId('shown')?.textContent;
const reads = () => resource.mock.calls.length;

beforeEach(() => {
  initialize({
    home: '/Users/al',
    platform: 'darwin',
    state: null,
    locations: [],
    openPaths: [],
    serversAvailable: true,
  });
  Object.assign(window, { viewer });
  for (const mock of Object.values(viewer)) {
    if (vi.isMockFunction(mock)) mock.mockClear();
  }
  resource.mockReset();
  resource.mockImplementation(async (location: string) => resourceOf(location));
  hostProps.mockClear();
  saved = [];
  startServers();
});
afterEach(() => {
  cleanup();
  servers([]);
});

describe('a server file’s preview plane', () => {
  it('reads the file when its server is connected and shows what it read', async () => {
    let answer: ((value: Resource) => void) | undefined;
    resource.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    servers([snapshot('ready')]);
    mount();
    expect(screen.getByRole('status').textContent).toBe('Reading notes.txt from Build box…');
    expect(resource).toHaveBeenCalledExactlyOnceWith(file, expect.any(String));
    await act(async () => answer!(resourceOf(file)));
    expect(shown()).toBe('notes.txt');
    // the host is given the bytes and no path: it asks nothing of this Mac, and edits nothing
    const props = hostProps.mock.calls.at(-1)![0];
    expect(props.path).toBeUndefined();
    expect(props.editable).toBeUndefined();
    expect(props.paneID).toBe('pane-1');
    expect(viewer.release).not.toHaveBeenCalled();
  });

  it('asks for nothing until the server is connected, and offers to connect', async () => {
    servers([snapshot('saved')]);
    mount();
    expect(screen.getByRole('button', { name: 'Connect' })).toBeTruthy();
    expect(reads()).toBe(0);
    servers([snapshot('connecting')]);
    expect(reads()).toBe(0);
    servers([snapshot('ready')]);
    await waitFor(() => expect(shown()).toBe('notes.txt'));
    expect(reads()).toBe(1);
  });

  it('waits until its plane is in view', async () => {
    servers([snapshot('ready')]);
    const { show } = mount(false);
    expect(screen.getByText('Preview paused')).toBeTruthy();
    expect(reads()).toBe(0);
    show(file, true);
    await waitFor(() => expect(shown()).toBe('notes.txt'));
    // out of view again, what was read stays
    show(file, false);
    expect(shown()).toBe('notes.txt');
    expect(reads()).toBe(1);
  });

  it('says why a file cannot be shown, in its own words', async () => {
    const cases: [Error, string, string][] = [
      [
        failure(
          'VIEWER_REMOTE_TOO_LARGE',
          'Viewer previews files up to 64 MB from a server. This one is 3 GB.',
        ),
        'Too large to preview',
        'Viewer previews files up to 64 MB from a server. This one is 3 GB.',
      ],
      [failure('ENOENT'), 'Can’t show this file', 'It is no longer on the server.'],
      [
        failure('VIEWER_REMOTE_DENIED'),
        'Can’t show this file',
        'The server does not let this account read it.',
      ],
      [failure('VIEWER_REMOTE_NOT_A_FILE'), 'Can’t show this file', 'It is not a regular file.'],
      [
        failure('VIEWER_REMOTE_CHANGED'),
        'Can’t show this file',
        'It changed on the server while Viewer read it.',
      ],
      [
        failure('VIEWER_REMOTE_TIMEOUT', 'The server took too long to answer.'),
        'Can’t show this file',
        'The server took too long to answer.',
      ],
      // text of the server's own is not shown
      [failure('EIO'), 'Can’t show this file', 'The server did not send it.'],
    ];
    for (const [error, title, detail] of cases) {
      resource.mockRejectedValueOnce(error);
      servers([snapshot('ready')]);
      mount();
      await waitFor(() => expect(screen.getByText(title)).toBeTruthy());
      expect(screen.getByText(detail)).toBeTruthy();
      expect(document.body.textContent).not.toContain('sftp: status');
      cleanup();
    }
  });

  it('reads again on Try Again', async () => {
    resource.mockRejectedValueOnce(failure('ENOENT'));
    servers([snapshot('ready')]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Try Again' }));
    await waitFor(() => expect(shown()).toBe('notes.txt'));
    expect(reads()).toBe(2);
  });

  it('keeps what it read when the server goes away, and reads once more only when asked', async () => {
    servers([snapshot('ready')]);
    const { registry } = mount();
    await waitFor(() => expect(shown()).toBe('notes.txt'));
    servers([snapshot('offline')]);
    servers([snapshot('reconnecting')]);
    expect(shown()).toBe('notes.txt');
    expect(viewer.release).not.toHaveBeenCalled();
    // no Refresh without the server
    const ids = () => registry.list({ paneID: 'pane-1' }).map((command) => command.id);
    expect(ids()).toEqual(['copy-server-path']);
    servers([snapshot('ready')]);
    expect(reads()).toBe(1);
    expect(ids()).toEqual(['refresh', 'copy-server-path']);
    const refresh = registry.list({ paneID: 'pane-1' }).find((item) => item.id === 'refresh')!;
    await act(() => registry.run(refresh));
    await waitFor(() => expect(reads()).toBe(2));
    await waitFor(() => expect(shown()).toBe('notes.txt'));
    // the copy read before is let go once the new one is asked for
    expect(viewer.release).toHaveBeenCalledExactlyOnceWith('resource-' + (granted - 1));
  });

  it('reads once more when the server comes back after a failed read', async () => {
    resource.mockRejectedValueOnce(failure('VIEWER_REMOTE_DISCONNECTED', 'The connection closed.'));
    servers([snapshot('ready')]);
    mount();
    await waitFor(() => expect(screen.getByText('Can’t show this file')).toBeTruthy());
    // the server's own state takes the plane while it is away
    servers([snapshot('offline')]);
    expect(screen.getByText('Build box is offline')).toBeTruthy();
    expect(screen.queryByText('Can’t show this file')).toBeNull();
    servers([snapshot('ready')]);
    await waitFor(() => expect(shown()).toBe('notes.txt'));
    expect(reads()).toBe(2);
  });

  it('lets go of what it holds when the plane closes, and of a read still under way', async () => {
    servers([snapshot('ready')]);
    const first = mount();
    await waitFor(() => expect(shown()).toBe('notes.txt'));
    first.view.unmount();
    expect(viewer.release).toHaveBeenCalledExactlyOnceWith('resource-' + granted);
    viewer.release.mockClear();
    let answer: ((value: Resource) => void) | undefined;
    resource.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const second = mount();
    const requestID = resource.mock.calls.at(-1)![1];
    second.view.unmount();
    expect(viewer.release).toHaveBeenCalledExactlyOnceWith(requestID);
    // an answer that arrives after the plane closed is let go too
    const late = resourceOf(file);
    await act(async () => answer!(late));
    expect(viewer.release).toHaveBeenLastCalledWith(late.id);
  });

  it('shows another file in place of the first, letting the first go', async () => {
    servers([snapshot('ready')]);
    const { show } = mount();
    await waitFor(() => expect(shown()).toBe('notes.txt'));
    const before = 'resource-' + granted;
    show(root + '/srv/other.txt');
    expect(shown()).toBeUndefined();
    await waitFor(() => expect(shown()).toBe('other.txt'));
    expect(viewer.release).toHaveBeenCalledExactlyOnceWith(before);
  });

  it('lets go of the file and says so when its server is no longer saved', async () => {
    servers([snapshot('ready')]);
    mount();
    await waitFor(() => expect(shown()).toBe('notes.txt'));
    servers([]);
    expect(shown()).toBeUndefined();
    expect(viewer.release).toHaveBeenCalledExactlyOnceWith('resource-' + granted);
    expect(screen.getByText(/no longer saved/i)).toBeTruthy();
  });

  it('copies the file’s place as the person would type it, and marks its commands for servers', async () => {
    servers([snapshot('ready')]);
    const { registry } = mount();
    await waitFor(() => expect(shown()).toBe('notes.txt'));
    const commands = registry.list({ paneID: 'pane-1' });
    expect(commands.map((command) => [command.id, command.label])).toEqual([
      ['refresh', 'Refresh'],
      ['copy-server-path', 'Copy Server Path'],
    ]);
    await act(() => registry.run(commands[1]!));
    expect(viewer.clipboardWriteText).toHaveBeenCalledExactlyOnceWith(
      'al@build.example.com:/srv/notes.txt',
    );
    // asked about another plane, as a key's label asks, they have no answer
    const elsewhere = registry.list({
      sources: ['server-file:pane-1'],
      context: { paneID: 'another-plane' },
    });
    expect(elsewhere).toEqual([]);
  });
});

describe('opening a server file', () => {
  it('opens a regular file, and a link that leads to one, and nothing else', () => {
    expect(opensAsServerFile(entry(file))).toBe(true);
    expect(opensAsServerFile(entry(file, { kind: 'symlink' }))).toBe(true);
    expect(
      opensAsServerFile(entry(file, { kind: 'symlink', error: 'The item is not there.' })),
    ).toBe(false);
    expect(opensAsServerFile(entry(file, { kind: 'symlink', directory: true }))).toBe(false);
    expect(opensAsServerFile(entry(file, { kind: 'directory', directory: true }))).toBe(false);
    expect(opensAsServerFile(entry(file, { kind: 'other' }))).toBe(false);
  });

  it('opens it in a plane beside the folder it came from', async () => {
    const open = vi.fn(async () => {});
    await openServerFile(entry(file), { open } as never, 'folder-1');
    expect(open).toHaveBeenCalledExactlyOnceWith(entry(file), 'folder-1');
  });

  it('offers no app on this Mac for a file that is not on it', () => {
    const { container } = render(<NativeOpenActions path={file} />);
    expect(container.textContent).toBe('');
    cleanup();
    render(<NativeOpenActions path="/Users/al/notes.txt" />);
    expect(screen.getByRole('button', { name: 'Open With…' })).toBeTruthy();
  });
});

describe('what the window tells the desktop for agents about a server file', () => {
  it('leaves the file’s plane, its place and its commands out', async () => {
    const local = getState().activePane;
    const preview = addPane(file, 'preview', true);
    setActivePane(preview.id);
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
    servers([snapshot('ready')]);
    const registry = new CommandRegistry();
    render(
      <CommandsContext.Provider value={registry}>
        <ServerPreview path={file} paneID={preview.id} active interactive />
      </CommandsContext.Provider>,
    );
    await waitFor(() => expect(shown()).toBe('notes.txt'));
    const windowContext = (): CommandContext => ({
      scope: 'window',
      workspaceID: activeWorkspace().id,
      paneID: preview.id,
      path: file,
      selection: [],
      clipboard: null,
      jobs: [],
    });
    registry.register('window', {
      context: windowContext,
      definitions: () => [
        { id: 'settings', label: 'Settings…', group: 'Viewer', when: () => true, run: vi.fn() },
      ],
    });
    const commandsPublish = vi.fn(async (..._args: Parameters<ViewerAPI['commandsPublish']>) => {});
    Object.assign(viewer, { commandsPublish });
    const controller = {
      rootID: (id: string) => (activeWorkspace().roots.includes(id) ? id : undefined),
    };
    renderHook(() => useAgentCatalog({ registry, controller, context: windowContext }));
    await waitFor(() => expect(commandsPublish).toHaveBeenCalled());
    const [target, commands, workspaces, owners] = commandsPublish.mock.calls.at(-1)!;
    expect(() =>
      schemas.commandsPublish.parse([target, commands, workspaces, owners]),
    ).not.toThrow();
    expect(JSON.stringify([target, commands, workspaces, owners])).not.toContain('viewer-sftp');
    expect(target).toMatchObject({ rootID: 'none', paneID: 'none', selection: [] });
    expect(commands.map((command) => command.id)).toEqual(['settings']);
    expect(workspaces!.workspaces[0]!.panes.map((item) => item.id)).toEqual([local]);
    expect(Object.keys(owners!)).toEqual([local]);
  });
});

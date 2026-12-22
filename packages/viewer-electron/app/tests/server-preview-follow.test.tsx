// @vitest-environment jsdom
/**
 * A server file's preview plane follows its file (ADR 0023, package 6): a rename of Viewer's moves
 * the plane to the new name, a change on the server is read again, and a file moved to the
 * server's Trash or gone says so. It watches the file's folder through the folder views' polling,
 * and asks nothing new of the server.
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopEvent, FileEntry, OperationJob, Pane, Resource } from '@/domain/contracts';
import type { RemoteConnectionSnapshot, RemoteReply } from '@/domain/remote/contracts';
import { remoteConnection } from '@/domain/remote/connections';
import { serverRenameMoves } from '@/domain/remote/follow';
import { CommandsContext } from '@/renderer/commands/context';
import { CommandRegistry } from '@/renderer/commands/registry';
import { ServerPreview } from '@/renderer/remote/ServerPreview';
import { startServers } from '@/renderer/remote/servers';
import { useViewer } from '@/renderer/state/core';
import { receiveJob } from '@/renderer/state/jobs';
import { addPane } from '@/renderer/state/panes';
import { activeWorkspace, initialize } from '@/renderer/state/store';

// the host that shows the bytes is not under test: it says what it was given
vi.mock('@/renderer/previews/PreviewHost', () => ({
  PreviewHost: (props: { resource: Resource }) => (
    <div data-testid="shown" data-url={props.resource.url}>
      {props.resource.entry.name}
    </div>
  ),
}));

const root = 'viewer-sftp://server01';
const file = root + '/srv/notes.txt';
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
const entry = (location: string, changes: Partial<FileEntry> = {}): FileEntry => {
  const name = location.slice(location.lastIndexOf('/') + 1);
  return {
    path: location,
    name,
    parent: location.slice(0, location.lastIndexOf('/')),
    extension: name.slice(name.lastIndexOf('.') + 1),
    kind: 'file',
    directory: false,
    size: 1200,
    modified: 1_750_000_000_000,
    created: 0,
    hidden: false,
    mime: 'text/plain',
    identity: 'sftp.server01:file:' + name,
    ...changes,
  };
};
let granted = 0;
let ranged = false;
const resource = vi.fn(async (location: string): Promise<Resource> => {
  const id = `resource-${++granted}`;
  return {
    id,
    url: `viewer-resource://${id}/asset/file`,
    entry: entry(location),
    ...(ranged ? { ranged } : {}),
  };
});
const failure = (code: string) => Object.assign(new Error('sftp: status 2'), { code });
const listeners = new Set<(event: DesktopEvent) => void>();
const send = (event: DesktopEvent) =>
  act(() => {
    for (const listener of listeners) listener(event);
  });
const viewer = {
  onEvent: (listener: (event: DesktopEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  remote: vi.fn(async (): Promise<RemoteReply> => ({ connections: [snapshot] })),
  resource,
  release: vi.fn(async () => {}),
  watch: vi.fn(async () => {}),
  unwatch: vi.fn(async () => {}),
  stat: vi.fn(async (location: string) => entry(location)),
  clipboardWriteText: vi.fn(async () => {}),
};

let revision = 0;
const job = (changes: Partial<OperationJob>): OperationJob => ({
  id: 'job-1',
  revision: ++revision,
  kind: 'rename',
  status: 'running',
  sources: [file],
  bytesDone: 0,
  bytesTotal: 0,
  itemsDone: 0,
  itemsTotal: 1,
  completed: [],
  errors: [],
  errorCount: 0,
  undoable: false,
  ...changes,
});
/** A job of Viewer's as this window hears of it: under way, then over. */
function runs(changes: Partial<OperationJob>, done: Partial<OperationJob>) {
  act(() => receiveJob(job(changes)));
  act(() => receiveJob(job({ ...changes, status: 'completed', itemsDone: 1, ...done })));
}
const renames = (from: string, to: string, id = 'job-1') =>
  runs(
    { id, kind: 'rename', sources: [from] },
    { completed: [{ source: from, destination: to }], undoable: true },
  );

/** The plane as the workspace shows it: at the place its record names. */
function Plane({ id }: { id: string }) {
  const path = useViewer(
    (state) => activeWorkspace(state).panes.find((pane: Pane) => pane.id === id)?.path,
  );
  return path ? <ServerPreview path={path} paneID={id} active interactive /> : null;
}
function mount(location = file) {
  const pane = addPane(location, 'preview', true);
  const view = render(
    <CommandsContext.Provider value={new CommandRegistry()}>
      <Plane id={pane.id} />
    </CommandsContext.Provider>,
  );
  send({ type: 'remote', connections: [snapshot] });
  return { id: pane.id, view };
}
const shown = () => screen.queryByTestId('shown');
const pathOf = (id: string) => activeWorkspace().panes.find((pane) => pane.id === id)?.path;
const said = () => document.body.textContent ?? '';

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
  viewer.stat.mockImplementation(async (location: string) => entry(location));
  ranged = false;
  startServers();
});
afterEach(() => {
  cleanup();
  listeners.clear();
});

describe('a server file’s preview plane, after a rename of Viewer’s', () => {
  it('shows the file under its new name, without reading it again', async () => {
    const { id } = mount();
    await waitFor(() => expect(shown()?.textContent).toBe('notes.txt'));
    const url = shown()!.dataset.url;
    renames(file, root + '/srv/plans.md');
    expect(pathOf(id)).toBe(root + '/srv/plans.md');
    await waitFor(() => expect(shown()?.textContent).toBe('plans.md'));
    expect(shown()!.dataset.url).toBe(url);
    expect(resource).toHaveBeenCalledOnce();
    expect(viewer.release).not.toHaveBeenCalled();
    // its folder is the same one, watched under the plane's new name
    await waitFor(() => expect(viewer.watch).toHaveBeenCalledTimes(2));
    expect(viewer.watch).toHaveBeenLastCalledWith(root + '/srv', expect.any(String));
  });

  it('goes back to the old name when the rename is undone', async () => {
    const { id } = mount();
    await waitFor(() => expect(shown()).toBeTruthy());
    renames(file, root + '/srv/plans.md');
    expect(pathOf(id)).toBe(root + '/srv/plans.md');
    act(() =>
      receiveJob(
        job({
          status: 'completed',
          completed: [{ source: file, destination: root + '/srv/plans.md' }],
          undoable: false,
        }),
      ),
    );
    expect(pathOf(id)).toBe(file);
    await waitFor(() => expect(shown()?.textContent).toBe('notes.txt'));
    expect(resource).toHaveBeenCalledOnce();
  });

  it('follows a rename of a folder that holds the file', async () => {
    const { id } = mount();
    await waitFor(() => expect(shown()).toBeTruthy());
    renames(root + '/srv', root + '/srv-old');
    expect(pathOf(id)).toBe(root + '/srv-old/notes.txt');
    await waitFor(() =>
      expect(viewer.watch).toHaveBeenLastCalledWith(root + '/srv-old', expect.any(String)),
    );
    expect(resource).toHaveBeenCalledOnce();
  });

  it('reads a file shown from ranges again under its new name, letting the old read go', async () => {
    ranged = true;
    const { id } = mount(root + '/srv/film.mp4');
    await waitFor(() => expect(shown()?.textContent).toBe('film.mp4'));
    renames(root + '/srv/film.mp4', root + '/srv/trip.mp4');
    expect(pathOf(id)).toBe(root + '/srv/trip.mp4');
    await waitFor(() => expect(shown()?.textContent).toBe('trip.mp4'));
    expect(resource).toHaveBeenLastCalledWith(root + '/srv/trip.mp4', expect.any(String));
    expect(viewer.release).toHaveBeenCalledExactlyOnceWith('resource-' + (granted - 1));
  });

  it('moves no plane for a rename that was over before this window heard of it, or one of another file', async () => {
    const { id } = mount();
    await waitFor(() => expect(shown()).toBeTruthy());
    act(() =>
      receiveJob(
        job({
          id: 'job-old',
          status: 'completed',
          completed: [{ source: file, destination: root + '/srv/plans.md' }],
          undoable: true,
        }),
      ),
    );
    renames(root + '/srv/other.txt', root + '/srv/plans.txt', 'job-2');
    expect(pathOf(id)).toBe(file);
    // and none for a job of this Mac's files
    expect(
      serverRenameMoves(
        job({ sources: ['/Users/al/notes.txt'] }),
        job({
          status: 'completed',
          completed: [{ source: '/Users/al/notes.txt', destination: '/Users/al/plans.txt' }],
        }),
      ),
    ).toEqual([]);
  });

  it('waits for a rename under way, and does not say the file is gone', async () => {
    const { id } = mount();
    await waitFor(() => expect(viewer.watch).toHaveBeenCalled());
    act(() => receiveJob(job({ sources: [file] })));
    // the server renamed it, and the folder views heard so before the job was over
    viewer.stat.mockRejectedValue(failure('ENOENT'));
    send({ type: 'folder-changed', path: root + '/srv' });
    await waitFor(() => expect(viewer.stat).toHaveBeenCalled());
    await act(async () => {});
    expect(shown()?.textContent).toBe('notes.txt');
    viewer.stat.mockImplementation(async (location: string) => entry(location));
    act(() =>
      receiveJob(
        job({
          status: 'completed',
          completed: [{ source: file, destination: root + '/srv/plans.md' }],
          undoable: true,
        }),
      ),
    );
    expect(pathOf(id)).toBe(root + '/srv/plans.md');
    await waitFor(() => expect(shown()?.textContent).toBe('plans.md'));
  });
});

describe('a server file’s preview plane, after a change on the server', () => {
  it('reads the file again when its size or time differs, and not for another change in its folder', async () => {
    mount();
    await waitFor(() => expect(viewer.watch).toHaveBeenCalledOnce());
    expect(viewer.watch).toHaveBeenCalledWith(root + '/srv', expect.any(String));
    // another file of the folder changed: the plane's is as it was read
    send({ type: 'folder-changed', path: root + '/srv' });
    await waitFor(() => expect(viewer.stat).toHaveBeenCalledOnce());
    // a change in another folder is not looked at
    send({ type: 'folder-changed', path: root + '/srv/site' });
    await act(async () => {});
    expect(viewer.stat).toHaveBeenCalledOnce();
    expect(resource).toHaveBeenCalledOnce();
    // saved again on the server
    viewer.stat.mockImplementation(async (location: string) => entry(location, { size: 1300 }));
    send({ type: 'folder-changed', path: root + '/srv' });
    await waitFor(() => expect(resource).toHaveBeenCalledTimes(2));
    expect(viewer.release).toHaveBeenCalledExactlyOnceWith('resource-' + (granted - 1));
    await waitFor(() => expect(shown()).toBeTruthy());
    // and with another time only
    viewer.stat.mockImplementation(async (location: string) =>
      entry(location, { modified: 1_760_000_000_000 }),
    );
    send({ type: 'folder-changed', path: root + '/srv' });
    await waitFor(() => expect(resource).toHaveBeenCalledTimes(3));
  });

  it('says so when another program took the file away', async () => {
    mount();
    await waitFor(() => expect(viewer.watch).toHaveBeenCalled());
    viewer.stat.mockRejectedValue(failure('ENOENT'));
    send({ type: 'folder-changed', path: root + '/srv' });
    await waitFor(() => expect(said()).toContain('It is no longer on the server.'));
    expect(shown()).toBeNull();
    expect(viewer.release).toHaveBeenCalledOnce();
    // the watch ends in the effect after the notice shows
    await waitFor(() => expect(viewer.unwatch).toHaveBeenCalledOnce());
  });

  it('keeps showing the file when the server could not be asked', async () => {
    mount();
    await waitFor(() => expect(viewer.watch).toHaveBeenCalled());
    viewer.stat.mockRejectedValue(failure('VIEWER_REMOTE_DISCONNECTED'));
    send({ type: 'folder-changed', path: root + '/srv' });
    await waitFor(() => expect(viewer.stat).toHaveBeenCalled());
    await act(async () => {});
    expect(shown()?.textContent).toBe('notes.txt');
  });

  it('looks at nothing before the file is read, and stops watching when the plane closes', async () => {
    let answer: ((value: Resource) => void) | undefined;
    resource.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const { view } = mount();
    send({ type: 'folder-changed', path: root + '/srv' });
    expect(viewer.watch).not.toHaveBeenCalled();
    expect(viewer.stat).not.toHaveBeenCalled();
    await act(async () => answer!(await resource.getMockImplementation()!(file)));
    await waitFor(() => expect(viewer.watch).toHaveBeenCalledOnce());
    const subscriber = (viewer.watch.mock.calls[0] as unknown as [string, string])[1];
    view.unmount();
    expect(viewer.unwatch).toHaveBeenCalledExactlyOnceWith(subscriber);
  });
});

describe('a server file’s preview plane, after a move to the server’s Trash', () => {
  it('says so as soon as the job of Viewer’s is over, asking the server nothing', async () => {
    mount();
    await waitFor(() => expect(viewer.watch).toHaveBeenCalled());
    runs({ kind: 'trash', sources: [file] }, { undoable: true });
    await waitFor(() => expect(said()).toContain('It was moved to the server’s Trash.'));
    expect(viewer.stat).not.toHaveBeenCalled();
    expect(viewer.release).toHaveBeenCalledExactlyOnceWith('resource-' + granted);
  });

  it('says so when the folder that held it went to the Trash', async () => {
    mount();
    await waitFor(() => expect(viewer.watch).toHaveBeenCalled());
    act(() => receiveJob(job({ kind: 'trash', sources: [root + '/srv'] })));
    viewer.stat.mockRejectedValue(failure('ENOENT'));
    send({ type: 'folder-changed', path: root + '/srv' });
    await waitFor(() => expect(said()).toContain('It was moved to the server’s Trash.'));
  });

  it('says so for a file shown from ranges, whose read ended with it', async () => {
    ranged = true;
    mount(root + '/srv/film.mp4');
    await waitFor(() => expect(shown()).toBeTruthy());
    act(() => receiveJob(job({ kind: 'trash', sources: [root + '/srv/film.mp4'] })));
    send({ type: 'remote-preview-ended', resource: 'resource-' + granted, code: 'ENOENT' });
    await waitFor(() => expect(said()).toContain('It was moved to the server’s Trash.'));
  });

  it('does not take a move to the Trash that was over before the file was read for its going', async () => {
    act(() => receiveJob(job({ id: 'job-before', kind: 'trash', sources: [file] })));
    act(() =>
      receiveJob(job({ id: 'job-before', kind: 'trash', sources: [file], status: 'completed' })),
    );
    // put back, or made again with the same name, and read since
    mount();
    await waitFor(() => expect(viewer.watch).toHaveBeenCalled());
    expect(shown()?.textContent).toBe('notes.txt');
    viewer.stat.mockRejectedValue(failure('ENOENT'));
    send({ type: 'folder-changed', path: root + '/srv' });
    await waitFor(() => expect(said()).toContain('It is no longer on the server.'));
  });
});

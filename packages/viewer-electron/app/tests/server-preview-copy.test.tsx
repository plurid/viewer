// @vitest-environment jsdom
/**
 * A server file's preview plane while the file is copied to this Mac for a reader that needs a
 * file (ADR 0023, package 6): how far the copy came, **Cancel**, and plain words when no room is
 * left. Nothing the plane shows names where the copy is.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopEvent, FileEntry, Resource } from '../src/domain/contracts';
import type { RemoteConnectionSnapshot, RemoteReply } from '../src/domain/remote/contracts';
import { remoteConnection } from '../src/domain/remote/connections';
import type { RemoteConnectionState } from '../src/domain/remote/status';
import { CommandsContext } from '../src/renderer/commands/context';
import { CommandRegistry } from '../src/renderer/commands/registry';
import { ServerPreview } from '../src/renderer/remote/ServerPreview';
import { startServers } from '../src/renderer/remote/servers';
import { initialize } from '../src/renderer/state/store';

// the host that shows the bytes is not under test: it says what it was given
vi.mock('../src/renderer/previews/PreviewHost', () => ({
  PreviewHost: (props: { resource?: Resource }) => (
    <div data-testid="shown">{props.resource?.entry.name}</div>
  ),
}));

const file = 'viewer-sftp://server01/srv/backup.zip';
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
});
const entry: FileEntry = {
  path: file,
  name: 'backup.zip',
  parent: 'viewer-sftp://server01/srv',
  extension: 'zip',
  kind: 'file',
  directory: false,
  size: 2_000_000_000,
  modified: 0,
  created: 0,
  hidden: false,
  mime: 'application/zip',
  identity: 'sftp.server01:file:backup',
};
let granted = 0;
const resourceOf = (ranged: boolean): Resource => {
  const id = `resource-${++granted}`;
  return {
    id,
    url: `viewer-resource://${id}/asset/backup.zip`,
    entry,
    ...(ranged ? { ranged } : {}),
  };
};

const listeners = new Set<(event: DesktopEvent) => void>();
let saved: RemoteConnectionSnapshot[] = [];
const resource = vi.fn(async (_location: string, _requestID?: string) => resourceOf(false));
const viewer = {
  onEvent: (listener: (event: DesktopEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  remote: vi.fn(async (): Promise<RemoteReply> => ({ connections: saved })),
  resource,
  release: vi.fn(async () => {}),
  watch: vi.fn(async () => {}),
  unwatch: vi.fn(async () => {}),
  stat: vi.fn(async () => entry),
  clipboardWriteText: vi.fn(async () => {}),
  openSettings: vi.fn(async () => {}),
};
const send = (event: DesktopEvent) =>
  act(() => {
    for (const listener of listeners) listener(event);
  });
const servers = (connections: RemoteConnectionSnapshot[]) => {
  saved = connections;
  send({ type: 'remote', connections });
};
const mount = () =>
  render(
    <CommandsContext.Provider value={new CommandRegistry()}>
      <ServerPreview path={file} paneID="pane-1" active interactive />
    </CommandsContext.Provider>,
  );
const shown = () => screen.queryByTestId('shown')?.textContent;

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
  resource.mockImplementation(async () => resourceOf(false));
  saved = [];
  startServers();
});
afterEach(() => {
  cleanup();
  servers([]);
});

/** A resource request that waits until the test answers it. */
function waiting() {
  let answer!: (resource: Resource) => void;
  let fail!: (error: unknown) => void;
  resource.mockImplementationOnce(
    () =>
      new Promise<Resource>((resolve, reject) => {
        answer = resolve;
        fail = reject;
      }),
  );
  return {
    answer: (value: Resource) => act(() => answer(value)),
    fail: (error: unknown) => act(() => fail(error)),
  };
}
const progress = (resource: string, cancel: string, done: number, total: number) =>
  send({ type: 'remote-preview-progress', resource, cancel, done, total });

describe('a server file copied for its reader', () => {
  it('shows how far the copy came, then the preview', async () => {
    servers([snapshot('ready')]);
    const pending = waiting();
    mount();
    await waitFor(() => expect(resource).toHaveBeenCalledTimes(1));
    const requestID = resource.mock.calls[0]![1]!;
    progress(requestID, requestID, 40_000_000, 100_000_000);
    expect(screen.getByRole('status').textContent).toContain(
      'Copying “backup.zip” from Build box to this Mac for its preview…',
    );
    expect(screen.getByRole('status').textContent).toContain('40 MB of 100 MB');
    expect(screen.getByRole('status').querySelector('progress')?.value).toBe(40_000_000);
    // another plane's copy is not this one's
    progress('another-request', 'another-request', 90_000_000, 100_000_000);
    expect(screen.getByRole('status').textContent).toContain('40 MB of 100 MB');
    progress(requestID, requestID, 100_000_000, 100_000_000);
    await pending.answer(resourceOf(false));
    expect(shown()).toBe('backup.zip');
    expect(screen.queryByText(/Copying/)).toBeNull();
  });

  it('stops the copy on Cancel, and copies again on Try Again', async () => {
    servers([snapshot('ready')]);
    const pending = waiting();
    mount();
    await waitFor(() => expect(resource).toHaveBeenCalledTimes(1));
    const requestID = resource.mock.calls[0]![1]!;
    progress(requestID, requestID, 10_000_000, 100_000_000);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(viewer.release).toHaveBeenCalledWith(requestID);
    await screen.findByText('The copy was stopped.');
    // the stopped request's answer is not shown
    await pending.fail(Object.assign(new Error('Preview closed.'), { code: 'ABORT_ERR' }));
    expect(screen.getByText('The copy was stopped.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    await waitFor(() => expect(shown()).toBe('backup.zip'));
    expect(resource).toHaveBeenCalledTimes(2);
  });

  it('shows a reader’s own copy under the preview, which Cancel stops and the preview stays', async () => {
    servers([snapshot('ready')]);
    mount();
    await waitFor(() => expect(shown()).toBe('backup.zip'));
    const { id } = await (resource.mock.results[0]!.value as Promise<Resource>);
    progress(id, 'copy-1', 5_000_000, 20_000_000);
    expect(screen.getByRole('status').className).toContain('server-copy-bar');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(viewer.release).toHaveBeenCalledWith('copy-1');
    expect(viewer.release).not.toHaveBeenCalledWith(id);
    expect(shown()).toBe('backup.zip');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says so plainly when no room can be made', async () => {
    servers([snapshot('ready')]);
    const message =
      'Previews of large server files hold all 1.1 GB Viewer keeps for copies. Close one of them, then try again.';
    resource.mockImplementationOnce(async () => {
      throw Object.assign(new Error(message), { code: 'VIEWER_REMOTE_CACHE_FULL' });
    });
    mount();
    await screen.findByText(message);
    expect(screen.getByRole('button', { name: 'Try Again' })).toBeTruthy();
  });
});

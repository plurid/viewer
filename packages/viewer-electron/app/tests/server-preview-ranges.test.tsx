// @vitest-environment jsdom
/**
 * A server file's preview plane for a large video, sound or PDF, read in ranges (ADR 0023,
 * package 6): it is shown while its server is there, and ends with a plain message when the file
 * changes or goes on the server.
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

const file = 'viewer-sftp://server01/srv/film.mp4';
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
  name: 'film.mp4',
  parent: 'viewer-sftp://server01/srv',
  extension: 'mp4',
  kind: 'file',
  directory: false,
  size: 2_000_000_000,
  modified: 0,
  created: 0,
  hidden: false,
  mime: 'video/mp4',
  identity: 'sftp.server01:file:film',
};
let granted = 0;
const resourceOf = (ranged: boolean): Resource => {
  const id = `resource-${++granted}`;
  return { id, url: `viewer-resource://${id}/asset/film.mp4`, entry, ranged };
};

const listeners = new Set<(event: DesktopEvent) => void>();
let saved: RemoteConnectionSnapshot[] = [];
const resource = vi.fn(async (_location: string, _requestID?: string) => resourceOf(true));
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
  resource.mockImplementation(async () => resourceOf(true));
  saved = [];
  startServers();
});
afterEach(() => {
  cleanup();
  servers([]);
});

describe('a large server file read in ranges', () => {
  it('ends with a plain message when the file changes on the server, and reads again on Try Again', async () => {
    servers([snapshot('ready')]);
    mount();
    await waitFor(() => expect(shown()).toBe('film.mp4'));
    const first = resource.mock.results[0]!.value as Promise<Resource>;
    const { id } = await first;
    // another preview's file ending is not this one's
    send({
      type: 'remote-preview-ended',
      resource: 'resource-other',
      code: 'VIEWER_REMOTE_CHANGED',
    });
    expect(shown()).toBe('film.mp4');
    send({ type: 'remote-preview-ended', resource: id, code: 'VIEWER_REMOTE_CHANGED' });
    expect(shown()).toBeUndefined();
    expect(screen.getByText('It changed on the server while Viewer read it.')).toBeTruthy();
    expect(viewer.release).toHaveBeenCalledExactlyOnceWith(id);
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    await waitFor(() => expect(shown()).toBe('film.mp4'));
    expect(resource).toHaveBeenCalledTimes(2);
  });

  it('says when the file is gone from the server', async () => {
    servers([snapshot('ready')]);
    mount();
    await waitFor(() => expect(shown()).toBe('film.mp4'));
    const { id } = await (resource.mock.results[0]!.value as Promise<Resource>);
    send({ type: 'remote-preview-ended', resource: id, code: 'ENOENT' });
    expect(screen.getByText('It is no longer on the server.')).toBeTruthy();
  });

  it('lets go of the file when its server goes away, and reads it again when it is back', async () => {
    servers([snapshot('ready')]);
    mount();
    await waitFor(() => expect(shown()).toBe('film.mp4'));
    const { id } = await (resource.mock.results[0]!.value as Promise<Resource>);
    servers([snapshot('offline')]);
    expect(shown()).toBeUndefined();
    expect(viewer.release).toHaveBeenCalledExactlyOnceWith(id);
    expect(screen.queryByText(/changed/)).toBeNull();
    // the window hears of it after the server's state: nothing more happens
    send({ type: 'remote-preview-ended', resource: id, code: 'VIEWER_REMOTE_DISCONNECTED' });
    expect(resource).toHaveBeenCalledTimes(1);
    servers([snapshot('ready')]);
    await waitFor(() => expect(shown()).toBe('film.mp4'));
    expect(resource).toHaveBeenCalledTimes(2);
  });

  it('keeps a file read whole shown when its server goes away, as before', async () => {
    resource.mockImplementation(async () => resourceOf(false));
    servers([snapshot('ready')]);
    mount();
    await waitFor(() => expect(shown()).toBe('film.mp4'));
    servers([snapshot('offline')]);
    expect(shown()).toBe('film.mp4');
    expect(viewer.release).not.toHaveBeenCalled();
  });
});

// @vitest-environment jsdom
/**
 * Connect to Server with an https:// address (ADR 0023, package 13): the window reads the address,
 * asks the desktop to mount it, and opens the volume where a volume from Volumes opens; a refusal
 * or a failure is one sentence in the dialog, and closing the dialog ends the mount.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileEntry, FolderPane } from '../src/domain/contracts';
import type { RemoteReply } from '../src/domain/remote/contracts';
import type { WebDAVMountReply, WebDAVMountRequest } from '../src/domain/remote/webdav';
import { webdavInsecureMessage } from '../src/domain/remote/webdav';
import { WindowDialogs } from '../src/renderer/app/WindowDialogs';
import { connectToServer } from '../src/renderer/remote/connect';
import { activeWorkspace, getState, initialize, navigate } from '../src/renderer/state/store';
import type { WorkspaceController } from '../src/renderer/workspace/context';

const open = vi.fn(async () => {});
const focusPane = vi.fn();
const workspace = { open, focusPane } as unknown as WorkspaceController;
const team = 'https://files.example.com/team';

const folder = (location: string): FileEntry => ({
  path: location,
  name: location.slice(location.lastIndexOf('/') + 1),
  parent: location.slice(0, location.lastIndexOf('/')) || '/',
  extension: '',
  kind: 'directory',
  directory: true,
  size: 0,
  modified: 0,
  created: 0,
  hidden: false,
  mime: 'inode/directory',
  identity: 'volume:' + location,
});

let mounting: Promise<WebDAVMountReply | undefined> | undefined;
const remoteMount = vi.fn(async (request: WebDAVMountRequest) =>
  request.type === 'mount' ? (mounting ?? { path: '/Volumes/team', already: false }) : undefined,
);
const remote = vi.fn(async (): Promise<RemoteReply> => ({
  connections: [],
  address: { kind: 'share', url: '' },
}));
const viewer = {
  onEvent: () => () => {},
  remote,
  remoteMount,
  connectServer: vi.fn(async () => {}),
  stat: vi.fn(async (location: string) => folder(location)),
  chooseFolder: vi.fn(async () => null),
};

function start(available = true) {
  initialize({
    home: '/Users/al',
    platform: 'darwin',
    state: null,
    locations: [],
    openPaths: [],
    ...(available ? { serversAvailable: true } : {}),
  });
  const id = getState().activePane;
  navigate(id, '/Users/al/Documents');
  return id;
}
const pane = (id: string) => activeWorkspace().panes.find((entry) => entry.id === id) as FolderPane;
/** Everything the window sent to the desktop, as text. */
const sent = () =>
  JSON.stringify([remote.mock.calls, remoteMount.mock.calls, viewer.connectServer.mock.calls]);

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  Object.assign(window, { viewer });
  mounting = undefined;
});
afterEach(() => {
  cleanup();
});

describe('Connect to Server with a WebDAV address', () => {
  it('mounts it and opens the volume in the files plane the person is in', async () => {
    const id = start();
    await connectToServer('  ' + team + '  ', workspace);
    expect(remoteMount).toHaveBeenCalledWith({ type: 'mount', address: team });
    expect(pane(id).path).toBe('/Volumes/team');
    expect(focusPane).toHaveBeenCalledWith(id);
    // the address is read in the window: the saved servers are not asked about it
    expect(remote).not.toHaveBeenCalled();
  });

  it('opens a folder that was mounted already', async () => {
    const id = start();
    mounting = Promise.resolve({ path: '/Volumes/team', already: true });
    await connectToServer('davs://files.example.com/team', workspace);
    expect(remoteMount).toHaveBeenCalledWith({ type: 'mount', address: team });
    expect(pane(id).path).toBe('/Volumes/team');
  });

  it('refuses http:// with its reason and sends nothing', async () => {
    const id = start();
    await expect(connectToServer('http://files.example.com/team', workspace)).rejects.toThrow(
      webdavInsecureMessage,
    );
    expect(sent()).toBe('[[],[],[]]');
    expect(pane(id).path).toBe('/Users/al/Documents');
  });

  it('never sends a name or password typed into the address anywhere', async () => {
    start();
    await expect(
      connectToServer('https://al:hunter2@files.example.com/team', workspace),
    ).rejects.toThrow('Viewer does not keep passwords in addresses.');
    await expect(connectToServer('https://al@files.example.com/team', workspace)).rejects.toThrow(
      'Enter the address without a user name.',
    );
    expect(sent()).not.toMatch(/hunter2|al@/);
    expect(sent()).toBe('[[],[],[]]');
  });

  it('leaves the address to the system’s refusal in a copy of Viewer without servers', async () => {
    start(false);
    await connectToServer(team, workspace);
    expect(viewer.connectServer).toHaveBeenCalledWith(team);
    expect(remoteMount).not.toHaveBeenCalled();
  });
});

describe('the Connect to Server dialog', () => {
  function dialog() {
    render(
      <WindowDialogs
        dialog={{ type: 'connect' }}
        onChange={() => {}}
        onClose={() => {}}
        workspace={workspace}
        transitionWorkspace={(change) => change()}
      />,
    );
    fireEvent.change(screen.getByLabelText('Server address'), { target: { value: team } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
  }

  it('says why a mount failed in one sentence, and keeps the address to try again', async () => {
    start();
    mounting = Promise.reject(
      Object.assign(
        new Error(
          'Can’t reach files.example.com. Check the address, and that this Mac is on the server’s network.',
        ),
        { code: 'VIEWER_WEBDAV_UNREACHABLE' },
      ),
    );
    mounting.catch(() => {});
    dialog();
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Can’t reach files.example.com. Check the address, and that this Mac is on the server’s network.',
    );
    expect(screen.getByLabelText<HTMLInputElement>('Server address').value).toBe(team);
  });

  it('ends the mount when it closes, and opens nothing after', async () => {
    const id = start();
    let finish: (reply: WebDAVMountReply) => void = () => {};
    mounting = new Promise((resolve) => {
      finish = resolve;
    });
    dialog();
    await waitFor(() => expect(remoteMount).toHaveBeenCalledWith({ type: 'mount', address: team }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(remoteMount).toHaveBeenCalledWith({ type: 'cancel' }));
    await act(async () => finish({ path: '/Volumes/team', already: false }));
    expect(pane(id).path).toBe('/Users/al/Documents');
    expect(viewer.stat).not.toHaveBeenCalled();
  });
});

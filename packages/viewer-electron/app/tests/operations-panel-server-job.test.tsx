// @vitest-environment jsdom
/**
 * A job on a server in File Operations (ADR 0023, packages 7 and 8): its places read as the window
 * shows a server's, on the panel and on the clipboard, and a move to a server's Trash says so.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DesktopEvent, OperationJob } from '../src/domain/contracts';
import type { RemoteConnectionSnapshot } from '../src/domain/remote/contracts';
import { remoteConnection } from '../src/domain/remote/connections';
import { OperationsPanel } from '../src/renderer/operations/OperationsPanel';
import { startServers } from '../src/renderer/remote/servers';
import { initialize, receiveJob, setOperationsOpen } from '../src/renderer/state/store';

const at = (file: string) => 'viewer-sftp://server01' + file;
const saved: RemoteConnectionSnapshot[] = [
  {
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
  },
];
const listeners = new Set<(event: DesktopEvent) => void>();
const copyPaths = vi.fn(async (_paths: string[]) => {});
const clipboardWriteText = vi.fn(async (_text: string) => {});
const undo = vi.fn(async (_id: string) => {});

const job = (changes: Partial<OperationJob>): OperationJob => ({
  id: '11111111-2222-4333-8444-555555555555',
  revision: 2,
  kind: 'rename',
  status: 'failed',
  sources: [at('/srv/site/notes.txt')],
  bytesDone: 0,
  bytesTotal: 0,
  itemsDone: 1,
  itemsTotal: 1,
  completed: [],
  errors: [{ path: at('/srv/site/notes.txt'), message: 'Permission denied' }],
  errorCount: 1,
  undoable: false,
  ...changes,
});

beforeEach(() => {
  Object.assign(window, {
    viewer: {
      onEvent: (listener: (event: DesktopEvent) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      remote: vi.fn(async () => ({ connections: saved })),
      save: vi.fn(async () => {}),
      refresh: vi.fn(async () => {}),
      clipboard: vi.fn(async () => null),
      copyPaths,
      clipboardWriteText,
      undo,
    },
  });
  copyPaths.mockClear();
  clipboardWriteText.mockClear();
  undo.mockClear();
  initialize({
    home: '/Users/al',
    platform: 'darwin',
    locations: [],
    state: null,
    openPaths: [],
    serversAvailable: true,
  });
  startServers();
});
afterEach(() => {
  cleanup();
  act(() => {
    for (const listener of listeners) listener({ type: 'remote', connections: [] });
  });
});

async function show(shown: OperationJob) {
  receiveJob({ ...shown, status: 'running', revision: 1 });
  receiveJob(shown);
  setOperationsOpen(true, true);
  render(<OperationsPanel />);
  act(() => {
    for (const listener of listeners) listener({ type: 'remote', connections: saved });
  });
}

it('copies a server job’s recovery places as the window shows them', async () => {
  await show(
    job({
      recovery: { source: at('/srv/site/notes.txt'), destination: at('/srv/site/ideas.txt') },
    }),
  );
  await waitFor(() =>
    expect(screen.getAllByText(/al@build\.example\.com:\/srv\/site/).length).toBeGreaterThan(0),
  );
  expect(document.body.textContent).not.toContain('viewer-sftp');
  fireEvent.click(screen.getByRole('button', { name: 'Copy Recovery Paths' }));
  await waitFor(() => expect(clipboardWriteText).toHaveBeenCalledTimes(1));
  expect(clipboardWriteText).toHaveBeenCalledWith(
    'al@build.example.com:/srv/site/notes.txt\nal@build.example.com:/srv/site/ideas.txt',
  );
  expect(copyPaths).not.toHaveBeenCalled();
});

it('still copies the recovery paths of a job on this Mac as paths', async () => {
  await show(
    job({
      sources: ['/Users/al/notes.txt'],
      errors: [{ path: '/Users/al/notes.txt', message: 'Permission denied' }],
      recovery: { source: '/Users/al/notes.txt', destination: '/Users/al/ideas.txt' },
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Copy Recovery Paths' }));
  await waitFor(() => expect(copyPaths).toHaveBeenCalledTimes(1));
  expect(copyPaths).toHaveBeenCalledWith(['/Users/al/notes.txt', '/Users/al/ideas.txt']);
  expect(clipboardWriteText).not.toHaveBeenCalled();
});

it('shows a refused server rename without recovery places, and a finished one with its Undo', async () => {
  await show(
    job({ errors: [{ path: at('/srv/site/notes.txt'), message: 'Enter a different name.' }] }),
  );
  expect(screen.getByText('notes.txt: Enter a different name.')).toBeTruthy();
  expect(screen.queryByText('Recovery paths')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Undo Rename' })).toBeNull();

  act(() =>
    receiveJob(
      job({
        id: '22222222-2222-4333-8444-555555555555',
        status: 'completed',
        errors: [],
        errorCount: 0,
        completed: [{ source: at('/srv/site/notes.txt'), destination: at('/srv/site/ideas.txt') }],
        undoable: true,
      }),
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Undo Rename' }));
  expect(undo).toHaveBeenCalledWith('22222222-2222-4333-8444-555555555555');
});

it('names a move to a server’s Trash apart from one to the Trash of this Mac', async () => {
  const refusal =
    'Viewer can’t move “notes.txt” to the server’s Trash. The server’s disk is full. Nothing was removed.';
  await show(
    job({ kind: 'trash', errors: [{ path: at('/srv/site/notes.txt'), message: refusal }] }),
  );
  expect(screen.getByText('Move to Server Trash')).toBeTruthy();
  expect(screen.getByText('notes.txt: ' + refusal)).toBeTruthy();
  expect(screen.queryByText('Recovery paths')).toBeNull();

  act(() => {
    receiveJob(
      job({
        id: '22222222-2222-4333-8444-555555555555',
        kind: 'trash',
        status: 'completed',
        errors: [],
        errorCount: 0,
        completed: [
          {
            source: at('/srv/site/notes.txt'),
            destination: at('/home/al/.viewer-trash/files/notes.txt'),
          },
        ],
        undoable: true,
      }),
    );
    receiveJob(
      job({
        id: '33333333-2222-4333-8444-555555555555',
        kind: 'trash',
        status: 'completed',
        sources: ['/Users/al/notes.txt'],
        errors: [],
        errorCount: 0,
        undoable: true,
      }),
    );
  });
  fireEvent.click(screen.getByRole('button', { name: 'Undo Move to Server Trash' }));
  expect(undo).toHaveBeenCalledExactlyOnceWith('22222222-2222-4333-8444-555555555555');
  expect(screen.getByRole('button', { name: 'Undo Move to Trash' })).toBeTruthy();
});

it('names the part of a copy on a server that stayed, and says where a cancelled one’s part went', async () => {
  const part = '.notes copy.txt.viewer-copy-0123456789ab';
  const stays = `The server’s disk is full. The part already copied stays in the folder, named “${part}”. The server’s Trash is not usable.`;
  await show(
    job({
      kind: 'duplicate',
      errors: [{ path: at('/srv/site/notes.txt'), message: stays }],
      recovery: {
        source: at('/srv/site/notes.txt'),
        destination: at('/srv/site/notes copy.txt'),
        staging: at('/srv/site/' + part),
      },
    }),
  );
  expect(screen.getByText('Duplicate')).toBeTruthy();
  expect(screen.getByText('notes.txt: ' + stays)).toBeTruthy();
  await waitFor(() => expect(screen.getByText('Temporary copy:')).toBeTruthy());
  expect(document.body.textContent).not.toContain('viewer-sftp');
  fireEvent.click(screen.getByRole('button', { name: 'Copy Recovery Paths' }));
  await waitFor(() => expect(clipboardWriteText).toHaveBeenCalledTimes(1));
  expect(clipboardWriteText).toHaveBeenCalledWith(
    [
      'al@build.example.com:/srv/site/notes.txt',
      'al@build.example.com:/srv/site/notes copy.txt',
      'al@build.example.com:/srv/site/' + part,
    ].join('\n'),
  );

  const inTrash = 'The part already copied is in the Trash of your account on the server.';
  act(() => {
    receiveJob(
      job({
        id: '22222222-2222-4333-8444-555555555555',
        kind: 'duplicate',
        status: 'cancelled',
        itemsDone: 0,
        errors: [],
        errorCount: 0,
        detail: inTrash,
      }),
    );
    receiveJob(
      job({
        id: '33333333-2222-4333-8444-555555555555',
        kind: 'duplicate',
        status: 'completed',
        errors: [],
        errorCount: 0,
        bytesDone: 1200,
        bytesTotal: 1200,
        completed: [
          { source: at('/srv/site/notes.txt'), destination: at('/srv/site/notes copy.txt') },
        ],
        undoable: true,
      }),
    );
  });
  expect(screen.getByText(inTrash, { exact: false })).toBeTruthy();
  // one job keeps places to look at: the one whose part is still in the folder
  expect(screen.getAllByText('Recovery paths')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Undo Duplicate' }));
  expect(undo).toHaveBeenCalledExactlyOnceWith('33333333-2222-4333-8444-555555555555');
});

it('asks about a name another item has on a server, and says where Replace puts that item', async () => {
  const resolveCollision = vi.fn(async () => {});
  Object.assign(window.viewer, { resolveCollision });
  // jsdom has no modal dialogs: the confirmation opens as an ordinary one
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  const asking = job({
    status: 'collision',
    errors: [],
    errorCount: 0,
    itemsDone: 0,
    collision: { source: at('/srv/site/notes.txt'), destination: at('/srv/site/taken.txt') },
  });
  await show(asking);
  expect(screen.getByText('“taken.txt” already exists.')).toBeTruthy();
  expect(
    screen.getByText(
      'Replace moves the existing item to the Trash of your account on the server first.',
    ),
  ).toBeTruthy();
  for (const name of ['Skip', 'Keep Both', 'Replace'])
    expect(screen.getByRole('button', { name })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Replace' }));
  const confirm = screen.getByRole('dialog', { name: 'Replace existing item?' });
  expect(confirm.textContent).toContain(
    '“taken.txt” moves to the Trash of your account on the server, or stays beside its name under another one when that Trash can’t take it.',
  );
  fireEvent.click(within(confirm).getByRole('button', { name: 'Replace' }));
  await waitFor(() => expect(resolveCollision).toHaveBeenCalledTimes(1));
  expect(resolveCollision).toHaveBeenCalledWith(asking.id, 'replace', false, asking.revision);
});

it('says where a server’s Replace kept the item that had the name, when its Trash could not take it', async () => {
  const kept =
    'Viewer can’t move “taken.txt” to the server’s Trash. The server’s disk is full. Nothing was removed. “taken.txt” was kept beside it as “taken (previous).txt”.';
  await show(
    job({
      status: 'completed',
      completed: [{ source: at('/srv/site/notes.txt'), destination: at('/srv/site/taken.txt') }],
      errors: [{ path: at('/srv/site/taken (previous).txt'), message: kept }],
      undoable: true,
    }),
  );
  expect(screen.getByText(`taken (previous).txt: ${kept}`)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Undo Rename' })).toBeTruthy();
});

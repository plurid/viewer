/**
 * The window's route to a server's Trash: what it holds and one item put back, for the person's
 * file windows only, with the folder the item returned to listed again at once and the job that
 * moved it told (ADR 0023, package 7). Moving an item there is a file operation:
 * tests/remote-operation-handlers.test.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRemoteTrashHandlers } from '../src/desktop/ipc/remote-handlers';
import { methodWindows, schemas } from '../src/desktop/ipc/schemas';
import type { RemoteCaller } from '../src/desktop/remote/connections';
import { ServerTrash } from '../src/desktop/remote/server-trash';
import { agentCommandID } from '../src/domain/agents/safety';
import type { FakeSFTPServer } from './support/fake-sftp-server';
import { sftpFixture } from './support/sftp-fixture';
import { performOn } from './support/sftp-perform';

const connection = 'server01';
const at = (file: string) => `viewer-sftp://${connection}${file}`;
const person: RemoteCaller = { owner: 7, role: 'viewer', agentDriven: false };
const servers: FakeSFTPServer[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop();
});

async function fixture(caller: () => RemoteCaller | undefined = () => person) {
  const { client, server } = sftpFixture();
  servers.push(server);
  await client.connect();
  const performed = performOn(client);
  const trash = new ServerTrash({
    remote: performed,
    now: () => new Date('2026-12-20T10:11:12Z'),
  });
  const refresh = vi.fn();
  const remotePutBack = vi.fn(async () => {});
  const handlers = createRemoteTrashHandlers({
    trash,
    folders: { refresh },
    operations: { remotePutBack },
    caller,
  });
  server.directory('/home/site');
  server.file('/home/site/a.txt', Buffer.from('a'));
  return { server, performed, refresh, remotePutBack, handlers, trash };
}

describe('a request about a server’s Trash', () => {
  it('lists the Trash, and puts an item back with its folder listed again', async () => {
    const { handlers, refresh, remotePutBack, trash, server } = await fixture();
    await trash.trash(at('/home/site/a.txt'));
    const item = {
      name: 'a.txt',
      root: '/home/.viewer-trash',
      kind: 'file',
      size: 1,
      original: '/home/site/a.txt',
      deleted: '2026-12-20T10:11:12',
      removed: 1_700_000_000_000,
    };
    // what a window is told: no proof, and no place in the Trash
    expect(await handlers.remoteTrash([{ type: 'list', connection }], 7)).toEqual({
      listing: { items: [item], more: 0 },
    });
    expect(refresh).not.toHaveBeenCalled();
    expect(remotePutBack).not.toHaveBeenCalled();
    expect(
      await handlers.remoteTrash(
        [{ type: 'restore', connection, root: item.root, name: item.name }],
        7,
      ),
    ).toEqual({ listing: { items: [], more: 0 } });
    expect(server.nodes.has('/home/site/a.txt')).toBe(true);
    expect(refresh).toHaveBeenCalledExactlyOnceWith([at('/home/site')]);
    // the job that moved the item hears where in the Trash it was, and offers no Undo any more
    expect(remotePutBack).toHaveBeenCalledExactlyOnceWith(at('/home/.viewer-trash/files/a.txt'));
  });

  it('answers for an item that is back also when its job’s record could not be written', async () => {
    const { handlers, refresh, remotePutBack, trash, server } = await fixture();
    await trash.trash(at('/home/site/a.txt'));
    remotePutBack.mockRejectedValueOnce(new Error('Operation receipts could not be saved.'));
    expect(
      await handlers.remoteTrash(
        [{ type: 'restore', connection, root: '/home/.viewer-trash', name: 'a.txt' }],
        7,
      ),
    ).toEqual({ listing: { items: [], more: 0 } });
    expect(server.nodes.has('/home/site/a.txt')).toBe(true);
    expect(refresh).toHaveBeenCalledExactlyOnceWith([at('/home/site')]);
  });

  it('tells no job of an item that could not be put back', async () => {
    const { handlers, refresh, remotePutBack, trash, server } = await fixture();
    await trash.trash(at('/home/site/a.txt'));
    server.file('/home/site/a.txt', Buffer.from('another'));
    await expect(
      handlers.remoteTrash(
        [{ type: 'restore', connection, root: '/home/.viewer-trash', name: 'a.txt' }],
        7,
      ),
    ).rejects.toMatchObject({ code: 'VIEWER_REMOTE_TRASH_CHANGED' });
    expect(refresh).not.toHaveBeenCalled();
    expect(remotePutBack).not.toHaveBeenCalled();
  });

  it.each([
    ['an agent', { owner: 7, role: 'agent', agentDriven: false }],
    ['a window an agent drives', { owner: 7, role: 'viewer', agentDriven: true }],
    ['Settings', { owner: 7, role: 'settings', agentDriven: false }],
    ['a window that is gone', undefined],
  ] as const)('is refused for %s before the server hears of it', async (_who, caller) => {
    const { handlers, performed, refresh, remotePutBack } = await fixture(() => caller);
    for (const request of [
      { type: 'list', connection },
      { type: 'restore', connection, root: '/home/.viewer-trash', name: 'a.txt' },
    ] as const)
      await expect(handlers.remoteTrash([request], 7)).rejects.toMatchObject({
        code: 'VIEWER_REMOTE_AGENT_REFUSED',
      });
    expect(performed.requests).toEqual([]);
    expect(refresh).not.toHaveBeenCalled();
    expect(remotePutBack).not.toHaveBeenCalled();
  });

  it('withholds the answer from a window an agent took over while the server worked', async () => {
    let agentDriven = false;
    const { handlers, performed } = await fixture(() => ({ ...person, agentDriven }));
    performed.before = () => {
      agentDriven = true;
    };
    await expect(handlers.remoteTrash([{ type: 'list', connection }], 7)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_AGENT_REFUSED',
    });
  });

  it('says so in a copy of Viewer that connects to no servers', async () => {
    const handlers = createRemoteTrashHandlers({ caller: () => person });
    await expect(handlers.remoteTrash([{ type: 'list', connection }], 7)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DISABLED',
    });
  });
});

describe('what a window may ask', () => {
  const accepts = (request: unknown) => schemas.remoteTrash.safeParse([request]).success;

  it('is one of two requests, each with exactly its own fields', () => {
    for (const request of [
      { type: 'list', connection },
      { type: 'restore', connection, root: '/home/.viewer-trash', name: 'a.txt' },
    ])
      expect(accepts(request), JSON.stringify(request)).toBe(true);
    for (const request of [
      { type: 'empty', connection },
      { type: 'delete', location: at('/home/site/a.txt') },
      // a move and its Undo are file operations, which this route does not start
      { type: 'move', location: at('/home/site/a.txt') },
      { type: 'undo', id: 'move-1' },
      { type: 'undoable', connection },
      { type: 'list', connection, permanent: true },
      { type: 'list', connection: '../x' },
      { type: 'restore', connection, root: 'relative', name: 'a.txt' },
      { type: 'restore', connection, root: '/home/.viewer-trash', name: '../info/a' },
      { type: 'restore', connection, root: '/home/.viewer-trash', name: '..' },
      { type: 'restore', connection, root: '/home/.viewer-trash', name: 'a.txt', to: '/tmp' },
    ])
      expect(accepts(request), JSON.stringify(request)).toBe(false);
  });

  it('is asked by the file window only, and is no command an agent may propose', () => {
    expect(methodWindows.remoteTrash).toBe('viewer');
    // a command for this Mac's files is one, so the check itself is live
    expect(agentCommandID('duplicate', [])).toBe('duplicate');
    for (const id of ['server-trash', 'server-trash-undo', 'server-trash-list'])
      expect(() => agentCommandID(id, []), id).toThrow();
  });
});

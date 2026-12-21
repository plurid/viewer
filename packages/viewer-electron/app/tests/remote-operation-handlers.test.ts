/**
 * The window's route to a file operation on a server: for the person's file windows only, and the
 * one way such a job starts, a rename or a move to the server's Trash (ADR 0023, packages 7 and 8).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileEntry } from '../src/domain/contracts';
import {
  createRemoteInformationHandlers,
  createRemoteOperationHandlers,
} from '../src/desktop/ipc/remote-handlers';
import { methodWindows, schemas } from '../src/desktop/ipc/schemas';
import { Operations } from '../src/desktop/operations/operations';
import { RemoteExecutor } from '../src/desktop/operations/remote-executor';
import type { RemoteCaller } from '../src/desktop/remote/connections';
import type { RemoteOperationRequest } from '../src/domain/remote/contracts';
import { ServerTrash } from '../src/desktop/remote/server-trash';
import { agentCommandID } from '../src/domain/agents/safety';
import { temporaryRoot } from '../tools/temporary';
import type { FakeSFTPServer } from './support/fake-sftp-server';
import { sftpFixture } from './support/sftp-fixture';
import { performOn } from './support/sftp-perform';

const connection = 'server01';
const at = (file: string) => `viewer-sftp://${connection}${file}`;
const person: RemoteCaller = { owner: 7, role: 'viewer', agentDriven: false };
const servers: FakeSFTPServer[] = [];
const services: Operations[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) await service.close();
  for (const server of servers.splice(0)) server.stop();
});

async function fixture(caller: () => RemoteCaller | undefined = () => person) {
  const { client, server } = sftpFixture();
  servers.push(server);
  await client.connect();
  const performed = performOn(client);
  const operations = new Operations(
    async () => {},
    () => {},
    undefined,
    undefined,
    undefined,
    await temporaryRoot('viewer-remote-operations-'),
  );
  operations.useRemote(
    new RemoteExecutor({
      remote: performed,
      trash: new ServerTrash({ remote: performed }),
      changed: () => {},
    }),
  );
  services.push(operations);
  const handlers = createRemoteOperationHandlers({ operations, caller });
  server.directory('/home/site');
  server.file('/home/site/a.txt', Buffer.from('a'));
  return { server, performed, handlers, operations };
}
const rename = { type: 'rename', location: at('/home/site/a.txt'), name: 'b.txt' } as const;
const trash: RemoteOperationRequest = { type: 'trash', locations: [at('/home/site/a.txt')] };
const duplicate: RemoteOperationRequest = {
  type: 'duplicate',
  locations: [at('/home/site/a.txt')],
};
const createFolder: RemoteOperationRequest = {
  type: 'create-folder',
  location: at('/home/site'),
  name: 'Drafts',
};

describe('a request to change an item on a server', () => {
  it('starts a job for the person’s file window and answers with it', async () => {
    const { handlers, operations, server } = await fixture();
    const id = await handlers.remoteOperate([rename], 7);
    await operations.drained();
    expect(operations.all()).toMatchObject([{ id, kind: 'rename', status: 'completed' }]);
    expect(server.nodes.has('/home/site/b.txt')).toBe(true);
    expect(server.nodes.has('/home/site/a.txt')).toBe(false);
  });

  it('starts a move to the server’s Trash as a job too', async () => {
    const { handlers, operations, server } = await fixture();
    const id = await handlers.remoteOperate([trash], 7);
    await operations.drained();
    expect(operations.all()).toMatchObject([
      { id, kind: 'trash', status: 'completed', undoable: true },
    ]);
    expect(server.nodes.has('/home/site/a.txt')).toBe(false);
    expect(server.bytes('/home/.viewer-trash/files/a.txt').toString()).toBe('a');
  });

  it('starts a copy of a file beside it as a job too', async () => {
    const { handlers, operations, server } = await fixture();
    const id = await handlers.remoteOperate([duplicate], 7);
    await operations.drained();
    expect(operations.all()).toMatchObject([
      { id, kind: 'duplicate', status: 'completed', undoable: true },
    ]);
    expect(server.bytes('/home/site/a.txt').toString()).toBe('a');
    expect(server.bytes('/home/site/a copy.txt').toString()).toBe('a');
  });

  it.each([
    ['an agent', { owner: 7, role: 'agent', agentDriven: false }],
    ['a window an agent drives', { owner: 7, role: 'viewer', agentDriven: true }],
    ['Settings', { owner: 7, role: 'settings', agentDriven: false }],
    ['a window that is gone', undefined],
  ] as const)('is refused for %s before a job or the server hears of it', async (_who, caller) => {
    const { handlers, operations, performed, server } = await fixture(() => caller);
    for (const request of [rename, trash, duplicate, createFolder])
      await expect(handlers.remoteOperate([request], 7)).rejects.toMatchObject({
        code: 'VIEWER_REMOTE_AGENT_REFUSED',
      });
    await operations.drained();
    expect(operations.all()).toEqual([]);
    expect(performed.requests).toEqual([]);
    expect(server.nodes.has('/home/site/a.txt')).toBe(true);
  });

  it('says so in a copy of Viewer that connects to no servers', async () => {
    const handlers = createRemoteOperationHandlers({ caller: () => person });
    await expect(handlers.remoteOperate([rename], 7)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DISABLED',
    });
  });
});

describe('what a window may ask', () => {
  const accepts = (request: unknown) => schemas.remoteOperate.safeParse([request]).success;

  it('is a rename, a new folder, or items moved to the Trash or copied beside themselves', () => {
    expect(accepts(rename)).toBe(true);
    expect(accepts(trash)).toBe(true);
    expect(accepts(duplicate)).toBe(true);
    expect(accepts(createFolder)).toBe(true);
    const both = [at('/home/site/a.txt'), at('/home/site/b.txt')];
    expect(accepts({ type: 'trash', locations: both })).toBe(true);
    for (const request of [
      // the items of one job are on one server, and no more than a copy may name
      { type: 'trash', locations: [] },
      { type: 'trash', locations: [both[0], 'viewer-sftp://server02/home/site/b.txt'] },
      { type: 'trash', locations: [both[0], '/Users/al/a.txt'] },
      { type: 'trash', locations: Array.from({ length: 1001 }, (_, n) => at('/srv/' + n)) },
      { type: 'create-folder', location: '/Users/al', name: 'Drafts' },
      { type: 'create-folder', location: at('/home/site'), name: 'a/b' },
      { type: 'create-folder', location: at('/home/site') },
      { type: 'create-folder', location: at('/home/site'), name: 'Drafts', replace: true },
      { type: 'duplicate', locations: ['/Users/al/a.txt'] },
      { type: 'duplicate' },
      // a copy goes beside its original, under a name Viewer chooses: no place or name is asked
      { type: 'duplicate', locations: [at('/home/site/a.txt')], name: 'b.txt' },
      { type: 'duplicate', locations: [at('/home/site/a.txt')], to: at('/tmp') },
      { type: 'duplicate', locations: [at('/home/site/a.txt')], replace: true },
      { type: 'copy', location: at('/home/site/a.txt'), destination: at('/tmp') },
      { type: 'trash', locations: ['/Users/al/a.txt'] },
      { type: 'trash', locations: [at('/home/site/a.txt')], permanent: true },
      { type: 'trash', locations: [at('/home/site/a.txt')], name: 'b.txt' },
      { type: 'trash' },
      { type: 'empty', location: at('/home/site') },
      { type: 'rename', location: '/Users/al/a.txt', name: 'b.txt' },
      { type: 'rename', location: at('/home/site/a.txt'), name: 'sub/b.txt' },
      { type: 'rename', location: at('/home/site/a.txt'), name: '..' },
      { type: 'rename', location: at('/home/site/a.txt'), name: '' },
      { type: 'rename', location: at('/home/site/a.txt') },
      { type: 'rename', location: at('/home/site/a.txt'), name: 'b.txt', replace: true },
      { type: 'rename', location: at('/home/site/a.txt'), name: 'b.txt', to: at('/tmp') },
      { type: 'move', location: at('/home/site/a.txt'), name: 'b.txt' },
      { type: 'delete', location: at('/home/site/a.txt') },
      { type: 'replace', location: at('/home/site/a.txt'), name: 'b.txt' },
    ])
      expect(accepts(request), JSON.stringify(request)).toBe(false);
  });

  it('says how many items one operation takes when more are selected', () => {
    const many = Array.from({ length: 1001 }, (_, index) => at('/srv/' + index));
    const refused = [
      schemas.remoteOperate.safeParse([{ type: 'trash', locations: many }]),
      schemas.remoteOperate.safeParse([{ type: 'duplicate', locations: many }]),
      schemas.remoteOperate.safeParse([{ type: 'copy', sources: many, destination: '/Users/al' }]),
      schemas.remoteClipboard.safeParse([{ type: 'copy', sources: many }]),
      schemas.remoteDrag.safeParse([
        { type: 'start', token: '11111111-2222-4333-8444-555555555555', sources: many },
      ]),
    ];
    for (const { error } of refused)
      // the desktop shows a refusal marked so as it is written
      expect(error?.issues).toEqual([
        expect.objectContaining({
          code: 'custom',
          params: { userFacing: true },
          message: 'One operation with a server takes at most 1,000 items. Select fewer.',
        }),
      ]);
  });

  it('never reaches a server through the request for this Mac’s files', () => {
    const local = (request: unknown) => schemas.operate.safeParse([request]).success;
    expect(local({ kind: 'rename', sources: ['/Users/al/a.txt'], name: 'b.txt' })).toBe(true);
    expect(local({ kind: 'rename', sources: [at('/home/site/a.txt')], name: 'b.txt' })).toBe(false);
    expect(
      local({ kind: 'move', sources: ['/Users/al/a.txt'], destination: at('/home/site') }),
    ).toBe(false);
  });

  it('is asked by the file window only, and is no command an agent may propose', () => {
    expect(methodWindows.remoteOperate).toBe('viewer');
    // a command for this Mac's files is one, so the check itself is live
    expect(agentCommandID('duplicate', [])).toBe('duplicate');
    for (const id of [
      'server-rename',
      'server-trash',
      'server-trash-undo',
      'server-duplicate',
      'server-new-folder',
    ])
      expect(() => agentCommandID(id, []), id).toThrow();
  });
});

describe('what Get Info asks of a server', () => {
  const asked = [{ location: at('/home/site/a.txt') }] as [{ location: string }];
  const information = vi.fn(async (location: string) => ({
    entry: { path: location } as FileEntry,
  }));

  it('is answered for the person’s file window', async () => {
    const handlers = createRemoteInformationHandlers({
      folders: { information },
      caller: () => person,
    });
    expect(await handlers.remoteInformation(asked, 7)).toEqual({
      entry: { path: asked[0].location },
    });
    expect(methodWindows.remoteInformation).toBe('viewer');
    const accepts = (request: unknown) => schemas.remoteInformation.safeParse([request]).success;
    expect(accepts(asked[0])).toBe(true);
    expect(accepts({ location: '/Users/al/a.txt' })).toBe(false);
  });

  it.each([
    ['an agent', { owner: 7, role: 'agent', agentDriven: false }],
    ['a window an agent drives', { owner: 7, role: 'viewer', agentDriven: true }],
    ['a window that is gone', undefined],
  ] as const)('is refused for %s, and the server hears nothing', async (_who, caller) => {
    information.mockClear();
    const handlers = createRemoteInformationHandlers({
      folders: { information },
      caller: () => caller,
    });
    await expect(handlers.remoteInformation(asked, 7)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_AGENT_REFUSED',
    });
    expect(information).not.toHaveBeenCalled();
  });
});

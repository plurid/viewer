/**
 * The window's route to a search under a server folder (ADR 0023, package 12): for the person's
 * file windows only, never an agent's and never a custom action's, with a query the contract reads.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createRemoteSearchHandlers } from '../src/desktop/ipc/remote-handlers';
import { requestActions } from '../src/desktop/ipc/request-actions';
import { methodWindows, schemas } from '../src/desktop/ipc/schemas';
import type { RemoteCaller } from '../src/desktop/remote/connections';
import { RemoteSearch } from '../src/desktop/remote/search';
import { agentCommandID } from '../src/domain/agents/safety';
import { maxQueryLength } from '../src/domain/search/query';
import type { RemoteSearchBatch } from '../src/domain/remote/search';
import type { FakeSFTPServer } from './support/fake-sftp-server';
import { sftpFixture } from './support/sftp-fixture';
import { performOn } from './support/sftp-perform';

const connection = 'server01';
const at = (file: string) => `viewer-sftp://${connection}${file}`;
const person: RemoteCaller = { owner: 7, role: 'viewer', agentDriven: false };
const servers: FakeSFTPServer[] = [];
const searches: RemoteSearch[] = [];
afterEach(async () => {
  for (const search of searches.splice(0)) await search.close();
  for (const server of servers.splice(0)) server.stop();
});

async function fixture(caller: () => RemoteCaller | undefined = () => person) {
  const { client, server } = sftpFixture();
  servers.push(server);
  await client.connect();
  server.directory('/home/site');
  server.file('/home/site/index.html', Buffer.from('<html>'));
  const performed = performOn(client);
  const heard: { owner: number; batch: RemoteSearchBatch }[] = [];
  const search = new RemoteSearch({
    remote: { perform: performed.perform, retain: () => () => {} },
    send: (owner, batch) => heard.push({ owner, batch }),
    allowed: () => true,
  });
  searches.push(search);
  const handlers = createRemoteSearchHandlers({ search, caller });
  return { handlers, performed, search, heard };
}
const start = {
  type: 'start',
  id: '6f1c1c55-4bd0-4b8c-9a39-3b2fa1c3c2a1',
  plane: 'plane-1',
  root: at('/home/site'),
  query: 'index',
  showHidden: false,
} as const;
const stop = { type: 'stop', id: start.id } as const;

describe('a request to search a server folder', () => {
  it('starts a search for the person’s file window, whose reports go to it alone', async () => {
    const { handlers, search, heard } = await fixture();
    await handlers.remoteSearch([start], 7);
    expect(search.running).toEqual([start.id]);
    await expect.poll(() => heard.find((item) => item.batch.done)).toBeTruthy();
    expect(heard.every((item) => item.owner === 7)).toBe(true);
    expect(heard.flatMap((item) => item.batch.entries).map((entry) => entry.path)).toEqual([
      at('/home/site/index.html'),
    ]);
  });

  it('stops the window’s own search', async () => {
    const { handlers, search } = await fixture();
    await handlers.remoteSearch([start], 7);
    await handlers.remoteSearch([stop], 7);
    await expect.poll(() => search.running).toEqual([]);
  });

  it.each([
    ['an agent', { owner: 7, role: 'agent', agentDriven: false }],
    ['a window an agent drives', { owner: 7, role: 'viewer', agentDriven: true }],
    ['Settings', { owner: 7, role: 'settings', agentDriven: false }],
    ['a window that is gone', undefined],
  ] as const)('is refused for %s before the server hears of it', async (_who, caller) => {
    const { handlers, performed, search, heard } = await fixture(() => caller);
    for (const request of [start, stop])
      await expect(handlers.remoteSearch([request], 7)).rejects.toMatchObject({
        code: 'VIEWER_REMOTE_AGENT_REFUSED',
      });
    expect(search.running).toEqual([]);
    expect(performed.requests).toEqual([]);
    expect(heard).toEqual([]);
  });

  it('says so in a copy of Viewer that connects to no servers', async () => {
    const handlers = createRemoteSearchHandlers({ caller: () => person });
    await expect(handlers.remoteSearch([start], 7)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DISABLED',
    });
  });
});

describe('what a window may ask', () => {
  const accepts = (request: unknown) => schemas.remoteSearch.safeParse([request]).success;

  it('is a search under one server folder with a query that reads, or its stop', () => {
    expect(accepts(start)).toBe(true);
    expect(accepts(stop)).toBe(true);
    expect(accepts({ ...start, query: 'x'.repeat(maxQueryLength) })).toBe(true);
    for (const request of [
      { ...start, query: 'x'.repeat(maxQueryLength + 1) },
      { ...start, query: 'index\0' },
      { ...start, query: '' },
      { ...start, query: '   ' },
      { ...start, root: '/Users/al/site' },
      { ...start, root: at('/home/../etc') },
      { ...start, id: 'not an id' },
      { ...start, plane: '' },
      { ...start, showHidden: 'yes' },
      // what the walk may do is its own: no bound, lane or depth is asked
      { ...start, depth: 100 },
      { ...start, lane: 'browse' },
      { ...start, followLinks: true },
      { type: 'stop' },
      { type: 'stop', id: start.id, plane: 'plane-1' },
      { type: 'index', root: at('/home/site') },
    ])
      expect(accepts(request), JSON.stringify(request)).toBe(false);
  });

  it('is asked by the file window only, and is no command an agent may propose', () => {
    expect(methodWindows.remoteSearch).toBe('viewer');
    expect(requestActions.remoteSearch).toBe('search the folder on the server');
    // a command for this Mac's files is one, so the check itself is live
    expect(agentCommandID('search', [])).toBe('search');
    expect(() => agentCommandID('server-search', [])).toThrow();
  });
});

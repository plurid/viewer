/**
 * What folders on a server hold (ADR 0023): a walk over SFTP on the walk lane that adds up the
 * sizes the listings give, as a folder of this Mac is measured. It opens no file, follows no link,
 * stops at its bounds and says that there is more, and answers the window that asked and no other.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFileHandlers } from '../src/desktop/ipc/file-handlers';
import type { RemoteCaller } from '../src/desktop/remote/connections';
import { RemoteFolderSizes, remoteSizeBounds } from '../src/desktop/remote/folder-sizes';
import type { RemoteSizeBounds } from '../src/desktop/remote/folder-sizes';
import type { RemoteLane } from '../src/desktop/remote/session';
import type { FolderSizeTask } from '../src/domain/files/metadata';
import type { FakeSFTPOptions, FakeSFTPServer } from './support/fake-sftp-server';
import { sftpFixture } from './support/sftp-fixture';
import { performOn } from './support/sftp-perform';

vi.mock('electron', () => ({ utilityProcess: {}, shell: {} }));

const connection = 'server01';
const owner = 7;
const at = (file: string) => `viewer-sftp://${connection}${file}`;
const servers: FakeSFTPServer[] = [];
const measuring: RemoteFolderSizes[] = [];
afterEach(async () => {
  for (const sizes of measuring.splice(0)) await sizes.close();
  // stopping also checks that no removal, replacement or truncation packet was ever sent
  for (const server of servers.splice(0)) server.stop();
});

/** A site of 6 + 7 + 11 + 4 bytes in four files, with a link to one of its folders. */
function site(server: FakeSFTPServer): void {
  server.directory('/srv');
  server.directory('/srv/site');
  server.file('/srv/site/index.html', Buffer.from('<html>'));
  server.directory('/srv/site/assets');
  server.file('/srv/site/assets/site.css', Buffer.from('body {}'));
  server.directory('/srv/site/releases');
  server.directory('/srv/site/releases/2026');
  server.file('/srv/site/releases/2026/index.html', Buffer.from('<html>2026.'));
  server.directory('/srv/site/.git');
  server.file('/srv/site/.git/index', Buffer.from('DIRC'));
  server.link('/srv/site/current', '/srv/site/releases/2026');
}
const linkBytes = '/srv/site/releases/2026'.length;

async function fixture(
  build: (server: FakeSFTPServer) => void = site,
  options: { bounds?: Partial<RemoteSizeBounds>; server?: FakeSFTPOptions } = {},
) {
  const { client, server } = sftpFixture(options.server);
  servers.push(server);
  await client.connect();
  build(server);
  const performed = performOn(client);
  const lanes: RemoteLane[] = [];
  const heard: { owner: number; task: FolderSizeTask }[] = [];
  let held = 0;
  const sizes = new RemoteFolderSizes({
    remote: {
      perform: (id, lane, request, signal) => {
        expect(id).toBe(connection);
        lanes.push(lane);
        return performed.perform(id, lane, request, signal);
      },
      retain: () => {
        held++;
        return () => {
          held--;
        };
      },
    },
    send: (to, task) => heard.push({ owner: to, task }),
    bounds: options.bounds,
  });
  measuring.push(sizes);
  const ended = async (id: string) => {
    await expect
      .poll(() => heard.some(({ task }) => task.id === id && task.status !== 'running'))
      .toBe(true);
    return heard.findLast(({ task }) => task.id === id)!.task;
  };
  return {
    sizes,
    server,
    performed,
    lanes,
    heard,
    ended,
    held: () => held,
    measure: (...paths: string[]) => ended(sizes.start(owner, paths.map(at)).id),
  };
}

describe('the size of a folder on a server', () => {
  it('adds up every file below, hidden ones too, and counts a link as itself', async () => {
    const { measure, performed, lanes, held } = await fixture();
    const task = await measure('/srv/site');
    expect(task).toMatchObject({
      status: 'completed',
      paths: [at('/srv/site')],
      bytes: 6 + 7 + 11 + 4 + linkBytes,
      files: 5,
      folders: 5,
      skipped: 0,
    });
    expect(task.more).toBeUndefined();
    expect(task.items).toEqual([
      {
        path: at('/srv/site'),
        bytes: task.bytes,
        files: 5,
        folders: 5,
        skipped: 0,
      },
    ]);
    // it looks and lists, never on the lane a folder's listing uses, and lets the server go
    expect(new Set(performed.requests.map((request) => request.type))).toEqual(
      new Set(['stat', 'list']),
    );
    expect(new Set(lanes)).toEqual(new Set(['walk']));
    expect(held()).toBe(0);
  });

  it('counts a chosen folder inside another once, and tells two apart', async () => {
    const { measure } = await fixture();
    const nested = await measure('/srv/site', '/srv/site/assets');
    expect(nested.bytes).toBe(28 + linkBytes);
    const two = await measure('/srv/site/assets', '/srv/site/releases');
    expect(two.items).toEqual([
      { path: at('/srv/site/assets'), bytes: 7, files: 1, folders: 1, skipped: 0 },
      { path: at('/srv/site/releases'), bytes: 11, files: 1, folders: 2, skipped: 0 },
    ]);
  });

  it('leaves out a folder it may not read, and says so', async () => {
    const { measure, server } = await fixture();
    server.replyOverride = (reply, request) =>
      request.kind === 'opendir' && request.path.toString() === '/srv/site/assets'
        ? {
            kind: 'status',
            id: 'id' in reply ? reply.id : 0,
            status: 3,
            message: Buffer.from('Permission denied'),
            language: Buffer.alloc(0),
          }
        : reply;
    expect(await measure('/srv/site')).toMatchObject({
      status: 'completed',
      bytes: 21 + linkBytes,
      skipped: 1,
    });
    expect(await measure('/srv/gone')).toMatchObject({ status: 'completed', bytes: 0, skipped: 1 });
  });

  it.each([
    ['items', { items: 3 }],
    ['folders', { folders: 2 }],
    ['depth', { depth: 1 }],
  ])('stops at its bound of %s and says there is more', async (_name, bounds) => {
    const { measure } = await fixture(site, { bounds });
    const task = await measure('/srv/site');
    expect(task).toMatchObject({ status: 'completed', more: true });
    expect(task.items).toBeUndefined();
    expect(task.bytes).toBeLessThan(28 + linkBytes);
  });

  it('answers what it counted when its time is up', async () => {
    const { measure, performed } = await fixture(site, { bounds: { timeMs: 30 } });
    performed.before = async (request) => {
      if (request.type === 'list' && request.path === '/srv/site/assets')
        await new Promise((resolve) => setTimeout(resolve, 80));
    };
    expect(await measure('/srv/site')).toMatchObject({ status: 'completed', more: true });
  });

  it('stops when the window asks, closes or disconnects, and never for another window', async () => {
    const { sizes, performed, ended, held, heard } = await fixture();
    let open = () => {};
    const wait = new Promise<void>((resolve) => (open = resolve));
    performed.before = () => wait;
    const first = sizes.start(owner, [at('/srv/site')]);
    // asked again, it is the same measurement
    expect(sizes.start(owner, [at('/srv/site')]).id).toBe(first.id);
    sizes.cancel(8, first.id);
    sizes.stopOwner(8);
    expect(sizes.owns(8, first.id)).toBe(false);
    expect(() => sizes.get(8, first.id)).toThrow('no longer available');
    expect(sizes.running).toEqual([first.id]);
    const second = sizes.start(owner, [at('/srv/site/assets')]);
    expect(() => sizes.start(owner, [at('/srv/site/releases')])).toThrow('Finish or cancel');
    sizes.cancel(owner, first.id);
    const closing = sizes.quiesce(connection);
    open();
    await closing;
    expect((await ended(first.id)).status).not.toBe('completed');
    expect(await ended(second.id)).toMatchObject({
      status: 'failed',
      error: 'Connect to this server first.',
    });
    expect(sizes.running).toEqual([]);
    expect(held()).toBe(0);
    expect(heard.every((item) => item.owner === owner)).toBe(true);
  });

  it('is bound as a search is, for half as long and beside it', () => {
    expect(remoteSizeBounds).toEqual({
      items: 100_000,
      folders: 10_000,
      depth: 32,
      timeMs: 60_000,
      foldersAtOnce: 4,
      running: 2,
    });
  });
});

describe('the window’s route to it', () => {
  const person: RemoteCaller = { owner, role: 'viewer', agentDriven: false };
  function route(service: RemoteFolderSizes | undefined, caller: RemoteCaller | undefined) {
    const files = {
      inspect: vi.fn(),
      sizeStart: vi.fn(async () => 'this Mac'),
      sizeGet: vi.fn(async () => 'this Mac'),
      sizeCancel: vi.fn(async () => {}),
    };
    const handlers = createFileHandlers({
      files,
      remoteSizes: { service, caller: () => caller },
    } as unknown as Parameters<typeof createFileHandlers>[0]);
    return { handlers, files };
  }

  it('measures a server’s folder there and a folder of this Mac here', async () => {
    const { sizes, ended } = await fixture();
    const { handlers, files } = route(sizes, person);
    const task = await handlers.folderSizeStart([[at('/srv/site/assets')]], owner);
    expect(files.sizeStart).not.toHaveBeenCalled();
    expect((await ended(task.id)).bytes).toBe(7);
    expect(await handlers.folderSizeGet([task.id], owner)).toMatchObject({ bytes: 7 });
    await handlers.folderSizeCancel([task.id], owner);
    expect(files.sizeCancel).not.toHaveBeenCalled();
    expect(await handlers.folderSizeStart([['/Users/al/Jobs']], owner)).toBe('this Mac');
    await handlers.folderSizeCancel(['another'], owner);
    expect(files.sizeCancel).toHaveBeenCalledWith('another');
    await expect(
      handlers.folderSizeStart([['/Users/al/Jobs', at('/srv/site')]], owner),
    ).rejects.toThrow('one at a time');
  });

  it.each([
    ['an agent', { owner, role: 'agent', agentDriven: false }],
    ['a window an agent drives', { owner, role: 'viewer', agentDriven: true }],
    ['a window that is gone', undefined],
  ] as const)('is refused for %s before the server hears of it', async (_who, caller) => {
    const { sizes, performed } = await fixture();
    const { handlers, files } = route(sizes, caller);
    await expect(handlers.folderSizeStart([[at('/srv/site')]], owner)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_AGENT_REFUSED',
    });
    expect(performed.requests).toEqual([]);
    expect(files.sizeStart).not.toHaveBeenCalled();
  });

  it('says so in a copy of Viewer that connects to no servers', async () => {
    const { handlers } = route(undefined, person);
    await expect(handlers.folderSizeStart([[at('/srv/site')]], owner)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DISABLED',
    });
  });
});

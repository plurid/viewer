import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import type { DesktopEvent, FolderPane } from '@/domain/contracts';
import type { RemoteConnectionSnapshot } from '@/domain/remote/contracts';
import { remoteConnection } from '@/domain/remote/connections';
import { remoteLimits } from '@/domain/remote/limits';
import { RemoteConnections } from '@/desktop/remote/connections';
import type { RemoteCaller } from '@/desktop/remote/connections';
import { RemoteFolders, listingSignature, remoteEntry } from '@/desktop/remote/folders';
import type { RemotePrimitive, RemotePrimitiveReply } from '@/desktop/remote/session';
import type { SFTPAttributes, SFTPListingName } from '@/desktop/remote/sftp/codec';
import { createFileHandlers } from '@/desktop/ipc/file-handlers';
import { schemas } from '@/desktop/ipc/schemas';
import { stateSchema } from '@/desktop/persistence/storage';
import { buildFakeSSH, fakeSSHExecutable } from './support/remote-transport';
import type { FakeSSHFixture } from './support/remote-transport';
import { temporaryRoot } from '@tools/temporary';
import { sampleWorkspace } from './workspace-definition-fixtures';

vi.mock('electron', () => ({ utilityProcess: { fork: vi.fn() }, shell: {} }));

const server = 'viewer-sftp://server01';
const other = 'viewer-sftp://server02';
const file = (size: number, mtime = 1_700_000_000): SFTPAttributes => ({
  permissions: 0o100644,
  size: BigInt(size),
  mtime,
  uid: 501,
  gid: 20,
});
const folder: SFTPAttributes = { permissions: 0o040755, size: 4096n, mtime: 1_700_000_100 };
const link: SFTPAttributes = { permissions: 0o120777, size: 7n, mtime: 1_700_000_200 };
const named = (name: string, attrs: SFTPAttributes): SFTPListingName => ({
  kind: 'entry',
  name,
  attrs,
});
const failure = (code: string, message = 'The server rejected the request.') =>
  Object.assign(new Error(message), { code });

const snapshot = (
  id: string,
  state: RemoteConnectionSnapshot['state'],
): RemoteConnectionSnapshot => ({
  connection: remoteConnection.parse({ id, name: id, host: 'build-box' }),
  state,
  attempt: 0,
  since: 0,
});

/** A server as RemoteFolders sees it: one listing a folder, answered by the test. */
function fakeRemote(states: RemoteConnectionSnapshot[] = [snapshot('server01', 'ready')]) {
  const listings = new Map<string, SFTPListingName[] | Error>();
  const targets = new Map<string, SFTPAttributes | Error>();
  const calls: RemotePrimitive[] = [];
  let listDelay = 0;
  let running = 0;
  let most = 0;
  const perform = vi.fn(
    async (
      id: string,
      _lane: string,
      request: RemotePrimitive,
      signal?: AbortSignal,
    ): Promise<RemotePrimitiveReply> => {
      calls.push(request);
      const key = 'viewer-sftp://' + id + ('path' in request ? request.path : '');
      if (request.type === 'list') {
        if (listDelay) {
          await new Promise((resolve) => setTimeout(resolve, listDelay));
        }
        if (signal?.aborted) {
          throw failure('ABORT_ERR', 'The server request was canceled.');
        }
        const listing = listings.get(key);
        if (!listing) {
          throw failure('ENOENT', 'No such file');
        }
        if (listing instanceof Error) {
          throw listing;
        }
        return { type: 'list', entries: [...listing], truncated: listing.length >= 20_000 };
      }
      if (request.type === 'stat') {
        running++;
        most = Math.max(most, running);
        await Promise.resolve();
        running--;
        const attributes = targets.get(key + (request.follow ? '>' : ''));
        if (!attributes) {
          throw failure('ENOENT', 'No such file');
        }
        if (attributes instanceof Error) {
          throw attributes;
        }
        return { type: 'stat', attributes };
      }
      if (request.type === 'readlink') return { type: 'link', target: '/srv/releases/2026' };
      throw failure('VIEWER_REMOTE_REQUEST_FAILED');
    },
  );
  return {
    listings,
    targets,
    calls,
    perform,
    states,
    lists: () => calls.filter((call) => call.type === 'list').length,
    get most() {
      return most;
    },
    set delay(value: number) {
      listDelay = value;
    },
    remote: { perform, snapshot: () => states } as unknown as Pick<
      RemoteConnections,
      'perform' | 'snapshot'
    >,
  };
}

function watched(states?: RemoteConnectionSnapshot[]) {
  const fake = fakeRemote(states);
  const events: DesktopEvent[] = [];
  const folders = new RemoteFolders({ remote: fake.remote, emit: (event) => events.push(event) });
  return { ...fake, fake, events, folders };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('what Get Info says of an item', () => {
  it('gives its permissions, and the numbers of its account and group', async () => {
    const { folders, targets } = watched();
    targets.set(server + '/srv/deploy.sh', { ...file(1840), permissions: 0o100754 });
    expect(await folders.information(server + '/srv/deploy.sh')).toEqual({
      entry: expect.objectContaining({ name: 'deploy.sh', kind: 'file', size: 1840 }),
      permissions: 0o754,
      owner: 501,
      group: 20,
    });
  });

  it('says where a link points, and whether that is a folder', async () => {
    const { folders, targets } = watched();
    targets.set(server + '/srv/current', link);
    targets.set(server + '/srv/current>', folder);
    expect(await folders.information(server + '/srv/current')).toMatchObject({
      entry: { kind: 'symlink', directory: true },
      target: '/srv/releases/2026',
    });
  });

  it('fails as the server does for an item that is gone', async () => {
    await expect(watched().folders.information(server + '/srv/gone')).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });
});

describe('server items as file entries', () => {
  it('has no bundles on a server: a folder named as one has no extension', () => {
    expect(remoteEntry(server + '/srv/Tool.app', folder)).toMatchObject({
      directory: true,
      extension: '',
    });
  });

  it('reads kind, size, time and name from the attributes, with no creation time', () => {
    expect(remoteEntry(server + '/srv/Report.PDF', file(1234))).toEqual({
      path: server + '/srv/Report.PDF',
      name: 'Report.PDF',
      parent: server + '/srv',
      extension: 'pdf',
      kind: 'file',
      directory: false,
      size: 1234,
      modified: 1_700_000_000_000,
      created: 0,
      hidden: false,
      mime: 'application/pdf',
      identity: expect.stringMatching(/^sftp\.server01:file:[A-Za-z0-9_-]{22}$/),
    });
    expect(remoteEntry(server + '/srv', folder)).toMatchObject({
      kind: 'directory',
      directory: true,
      name: 'srv',
      parent: server + '/',
    });
    expect(remoteEntry(server + '/srv/current', link)).toMatchObject({
      kind: 'symlink',
      directory: false,
    });
    expect(remoteEntry(server + '/run/pipe', { permissions: 0o010644 }).kind).toBe('other');
    expect(remoteEntry(server + '/run/unknown', {}).kind).toBe('other');
    expect(remoteEntry(server + '/', folder)).toMatchObject({ name: '/', parent: server + '/' });
  });

  it('hides dot files, keeps only the last extension and never reports a rounded-up size', () => {
    expect(remoteEntry(server + '/home/al/.profile', file(1))).toMatchObject({
      hidden: true,
      extension: '',
    });
    expect(remoteEntry(server + '/backup/site.tar.GZ', file(1)).extension).toBe('gz');
    expect(remoteEntry(server + '/big', { permissions: 0o100644, size: 2n ** 60n }).size).toBe(
      Number.MAX_SAFE_INTEGER,
    );
  });

  it('gives one item one identity, different from its neighbor, its kind and its server', () => {
    const one = remoteEntry(server + '/srv/a', file(1)).identity;
    expect(remoteEntry(server + '/srv/a', file(99, 5)).identity).toBe(one);
    expect(remoteEntry(server + '/srv/b', file(1)).identity).not.toBe(one);
    expect(remoteEntry(server + '/srv/a', folder).identity).not.toBe(one);
    expect(remoteEntry(other + '/srv/a', file(1)).identity).not.toBe(one);
  });
});

describe('server folder listings', () => {
  it('lists a folder as entries under its location', async () => {
    const { folders, listings } = watched();
    listings.set(server + '/srv', [named('site', folder), named('notes.txt', file(12))]);
    const listing = await folders.list(server + '/srv');
    expect(listing).toMatchObject({ path: server + '/srv', parent: server + '/' });
    expect(listing.entries.map((entry) => [entry.path, entry.kind])).toEqual([
      [server + '/srv/site', 'directory'],
      [server + '/srv/notes.txt', 'file'],
    ]);
    expect(listing).not.toHaveProperty('truncated');
    expect(listing).not.toHaveProperty('unreadable');
  });

  it('counts names that can not be part of a location and leaves them out', async () => {
    const { folders, listings } = watched();
    const deep = server + '/' + 'd'.repeat(1000) + '/' + 'e'.repeat(1000) + '/' + 'f'.repeat(1000);
    const long = deep + '/' + 'g'.repeat(1000);
    listings.set(server + '/srv', [
      named('fine.txt', file(1)),
      { kind: 'error', rawName: Buffer.from([0xff, 0xfe]), message: 'invalid' },
      { kind: 'skip' },
    ]);
    listings.set(long, [named('h'.repeat(200), file(1)), named('ok', file(1))]);
    expect(await folders.list(server + '/srv')).toMatchObject({
      unreadable: 1,
      entries: [{ name: 'fine.txt' }],
    });
    // 4,003 bytes of folder path leave room for a short name only
    expect(await folders.list(long)).toMatchObject({ unreadable: 1, entries: [{ name: 'ok' }] });
  });

  it('says when the folder holds more than one listing carries', async () => {
    const { folders, listings } = watched();
    listings.set(
      server + '/many',
      Array.from({ length: 20_000 }, (_, index) => named('f' + index, file(index))),
    );
    const listing = await folders.list(server + '/many');
    expect(listing.truncated).toBe(true);
    expect(listing.entries).toHaveLength(20_000);
  });

  it('follows links to learn which are folders, and says which lead nowhere', async () => {
    const { folders, listings, targets, calls } = watched();
    listings.set(server + '/srv', [
      named('current', link),
      named('broken', link),
      named('locked', link),
      named('file-link', link),
    ]);
    targets.set(server + '/srv/current>', folder);
    targets.set(server + '/srv/file-link>', file(3));
    targets.set(server + '/srv/locked>', failure('VIEWER_REMOTE_DENIED', 'Permission denied'));
    const { entries } = await folders.list(server + '/srv');
    expect(entries.map((entry) => [entry.name, entry.kind, entry.directory, entry.error])).toEqual([
      ['current', 'symlink', true, undefined],
      ['broken', 'symlink', false, 'The item this link points to is not there.'],
      ['locked', 'symlink', false, 'Permission denied'],
      ['file-link', 'symlink', false, undefined],
    ]);
    expect(calls.filter((call) => call.type === 'stat')).toEqual(
      ['current', 'broken', 'locked', 'file-link'].map((name) => ({
        type: 'stat',
        path: '/srv/' + name,
        follow: true,
      })),
    );
  });

  it('follows a bounded number of links, a few at a time', async () => {
    const fake = watched();
    const count = remoteLimits.symlinkStatsPerListing + 5;
    fake.listings.set(
      server + '/links',
      Array.from({ length: count }, (_, index) => named('l' + index, link)),
    );
    const { entries } = await fake.folders.list(server + '/links');
    expect(entries).toHaveLength(count);
    expect(fake.calls.filter((call) => call.type === 'stat')).toHaveLength(
      remoteLimits.symlinkStatsPerListing,
    );
    expect(fake.fake.most).toBe(remoteLimits.symlinkStatsConcurrent);
    // a link past the bound is shown as a link, with no claim about where it leads
    expect(entries.at(-1)).toMatchObject({ kind: 'symlink', directory: false });
    expect(entries.at(-1)).not.toHaveProperty('error');
  });

  it('passes a failed listing on with its code', async () => {
    const { folders, listings } = watched();
    listings.set(server + '/secret', failure('VIEWER_REMOTE_DENIED', 'Permission denied'));
    await expect(folders.list(server + '/secret')).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DENIED',
      message: 'Permission denied',
    });
    await expect(folders.list(server + '/missing')).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(folders.list('/local/folder')).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_INVALID_LOCATION',
    });
  });

  it('reads one item without following it, then a link once to see where it leads', async () => {
    const { folders, targets, calls } = watched();
    targets.set(server + '/srv/notes.txt', file(12));
    targets.set(server + '/srv/current', link);
    targets.set(server + '/srv/current>', folder);
    expect(await folders.entry(server + '/srv/notes.txt')).toMatchObject({
      kind: 'file',
      size: 12,
    });
    expect(calls).toEqual([{ type: 'stat', path: '/srv/notes.txt' }]);
    expect(await folders.entry(server + '/srv/current')).toMatchObject({
      kind: 'symlink',
      directory: true,
    });
    await expect(folders.entry(server + '/srv/missing')).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('listing signatures', () => {
  it('ignores the order of names and notices every shown attribute', () => {
    const a = named('a', file(1));
    const b = named('b', file(2));
    const base = listingSignature([a, b], false);
    expect(listingSignature([b, a], false)).toBe(base);
    expect(listingSignature([a, named('b', file(3))], false)).not.toBe(base);
    expect(listingSignature([a, named('b', file(2, 1_700_000_001))], false)).not.toBe(base);
    expect(
      listingSignature([a, named('b', { ...file(2), permissions: 0o100600 })], false),
    ).not.toBe(base);
    expect(listingSignature([a, named('c', file(2))], false)).not.toBe(base);
    expect(listingSignature([a], false)).not.toBe(base);
    expect(listingSignature([a, b], true)).not.toBe(base);
    expect(
      listingSignature([a, b, { kind: 'error', rawName: Buffer.from([0xff]), message: '' }], false),
    ).not.toBe(base);
    // a name can not pose as two entries
    expect(listingSignature([named('a\nn\0b', file(1))], false)).not.toBe(
      listingSignature([named('a', file(1)), named('b', file(1))], false),
    );
  });
});

describe('watched server folders', () => {
  const changes = (events: DesktopEvent[]) =>
    events.map((event) => (event.type === 'folder-changed' ? event.path : event.type));

  it('looks again after five seconds, then less often while nothing changes', async () => {
    vi.useFakeTimers();
    const { folders, listings, events, fake } = watched();
    listings.set(server + '/srv', [named('a', file(1))]);
    await folders.list(server + '/srv');
    folders.watch(server + '/srv', 'pane-1', 10);
    expect(fake.lists()).toBe(1);
    const waits: number[] = [];
    let last = Date.now();
    for (let look = 0; look < 5; look++) {
      const before = fake.lists();
      while (fake.lists() === before) {
        await vi.advanceTimersByTimeAsync(1000);
      }
      waits.push(Date.now() - last);
      last = Date.now();
    }
    expect(waits).toEqual([5000, 10_000, 20_000, 30_000, 30_000]);
    expect(events).toEqual([]);
  });

  it('tells the windows once when the folder changed, and looks sooner again', async () => {
    vi.useFakeTimers();
    const { folders, listings, events, fake } = watched();
    listings.set(server + '/srv', [named('a', file(1))]);
    await folders.list(server + '/srv');
    folders.watch(server + '/srv', 'pane-1', 10);
    await vi.advanceTimersByTimeAsync(5000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(events).toEqual([]);
    listings.set(server + '/srv', [named('a', file(1)), named('b', file(2))]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(changes(events)).toEqual([server + '/srv']);
    const before = fake.lists();
    await vi.advanceTimersByTimeAsync(5000);
    expect(fake.lists()).toBe(before + 1);
    expect(changes(events)).toEqual([server + '/srv']);
  });

  it('does not call a different order of the same names a change', async () => {
    vi.useFakeTimers();
    const { folders, listings, events } = watched();
    listings.set(server + '/srv', [named('a', file(1)), named('b', file(2))]);
    await folders.list(server + '/srv');
    folders.watch(server + '/srv', 'pane-1', 10);
    listings.set(server + '/srv', [named('b', file(2)), named('a', file(1))]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(events).toEqual([]);
  });

  it('compares with what the window last listed, so its own reload is not news', async () => {
    vi.useFakeTimers();
    const { folders, listings, events } = watched();
    listings.set(server + '/srv', [named('a', file(1))]);
    folders.watch(server + '/srv', 'pane-1', 10);
    await folders.list(server + '/srv');
    listings.set(server + '/srv', [named('a', file(1)), named('b', file(2))]);
    // the window lists again by itself (Refresh): the next look has nothing new to say
    await folders.list(server + '/srv');
    await vi.advanceTimersByTimeAsync(5000);
    expect(events).toEqual([]);
  });

  it('never calls the first look a change when the window has not listed yet', async () => {
    vi.useFakeTimers();
    const { folders, listings, events } = watched();
    listings.set(server + '/srv', [named('a', file(1))]);
    folders.watch(server + '/srv', 'pane-1', 10);
    await vi.advanceTimersByTimeAsync(5000);
    expect(events).toEqual([]);
    listings.set(server + '/srv', []);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(changes(events)).toEqual([server + '/srv']);
  });

  it('asks a slow server less often: ten times the time its listing took', async () => {
    vi.useFakeTimers();
    const { folders, listings, fake } = watched();
    listings.set(server + '/srv', [named('a', file(1))]);
    folders.watch(server + '/srv', 'pane-1', 10);
    fake.delay = 4000;
    await vi.advanceTimersByTimeAsync(5000 + 4000);
    expect(fake.lists()).toBe(1);
    // the backoff alone would look again after 10 seconds
    await vi.advanceTimersByTimeAsync(39_000);
    expect(fake.lists()).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fake.lists()).toBe(2);
  });

  it('polls the four folders subscribed to last, and the next when one closes', async () => {
    vi.useFakeTimers();
    const { folders, listings, fake } = watched();
    const paths = ['a', 'b', 'c', 'd', 'e'].map((name) => server + '/' + name);
    paths.forEach((location, index) => {
      listings.set(location, []);
      folders.watch(location, 'pane-' + index, 10);
    });
    expect(folders.polled.sort()).toEqual(paths.slice(1));
    await vi.advanceTimersByTimeAsync(5000);
    expect(fake.calls.map((call) => 'path' in call && call.path).sort()).toEqual([
      '/b',
      '/c',
      '/d',
      '/e',
    ]);
    folders.unwatch('pane-3', 10);
    expect(folders.polled.sort()).toEqual([paths[0], paths[1], paths[2], paths[4]]);
    // another server has its own four
    listings.set(other + '/a', []);
    fake.states.push(snapshot('server02', 'ready'));
    folders.watch(other + '/a', 'pane-9', 10);
    expect(folders.polled).toContain(other + '/a');
    expect(folders.polled).toHaveLength(5);
  });

  it('lists a folder Viewer changed at once and starts over from the short wait', async () => {
    vi.useFakeTimers();
    const { folders, listings, events, fake } = watched();
    listings.set(server + '/srv', [named('a', file(1))]);
    await folders.list(server + '/srv');
    folders.watch(server + '/srv', 'pane-1', 10);
    await vi.advanceTimersByTimeAsync(5000);
    await vi.advanceTimersByTimeAsync(10_000);
    const before = fake.lists();
    folders.refresh([server + '/srv', server + '/srv', server + '/not-watched']);
    expect(changes(events)).toEqual([server + '/srv']);
    await vi.advanceTimersByTimeAsync(4999);
    expect(fake.lists()).toBe(before);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.lists()).toBe(before + 1);
  });

  it('waits for the server: no looks while it is away, a fresh listing when it is back', async () => {
    vi.useFakeTimers();
    const { folders, listings, events, fake } = watched([snapshot('server01', 'offline')]);
    listings.set(server + '/srv', [named('a', file(1))]);
    folders.watch(server + '/srv', 'pane-1', 10);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fake.lists()).toBe(0);
    expect(folders.polled).toEqual([]);
    folders.connectionsChanged([snapshot('server01', 'reconnecting')]);
    expect(events).toEqual([]);
    folders.connectionsChanged([snapshot('server01', 'ready')]);
    expect(changes(events)).toEqual([server + '/srv']);
    await vi.advanceTimersByTimeAsync(5000);
    expect(fake.lists()).toBe(1);
    // slow is still connected: nothing to announce
    folders.connectionsChanged([snapshot('server01', 'slow')]);
    expect(changes(events)).toEqual([server + '/srv']);
    folders.connectionsChanged([snapshot('server01', 'offline')]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fake.lists()).toBe(1);
    expect(changes(events)).toEqual([server + '/srv']);
  });

  it('stops looking before a connection closes, and drops a look that was under way', async () => {
    vi.useFakeTimers();
    const { folders, listings, events, fake } = watched();
    listings.set(server + '/srv', [named('a', file(1))]);
    await folders.list(server + '/srv');
    folders.watch(server + '/srv', 'pane-1', 10);
    fake.delay = 3000;
    await vi.advanceTimersByTimeAsync(5000);
    listings.set(server + '/srv', []);
    folders.quiesce('server01');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fake.lists()).toBe(2);
    expect(events).toEqual([]);
    expect(folders.polled).toEqual([]);
  });

  it('says once that a folder can no longer be listed, and once that it is back', async () => {
    vi.useFakeTimers();
    const { folders, listings, events } = watched();
    listings.set(server + '/srv', [named('a', file(1))]);
    folders.watch(server + '/srv', 'pane-1', 10);
    await folders.list(server + '/srv');
    listings.delete(server + '/srv');
    await vi.advanceTimersByTimeAsync(5000);
    expect(changes(events)).toEqual([server + '/srv']);
    await vi.advanceTimersByTimeAsync(5000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(changes(events)).toEqual([server + '/srv']);
    listings.set(server + '/srv', [named('a', file(1))]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(changes(events)).toEqual([server + '/srv', server + '/srv']);
  });

  it('keeps a subscription to its window, and ends with the last one', async () => {
    vi.useFakeTimers();
    const { folders, listings, fake } = watched();
    listings.set(server + '/srv', []);
    folders.watch(server + '/srv', 'pane-1', 10);
    folders.watch(server + '/srv', 'pane-2', 20);
    folders.unwatch('pane-1', 20);
    folders.unwatch('pane-2', 20);
    expect(folders.polled).toEqual([server + '/srv']);
    folders.stopOwner(10);
    expect(folders.polled).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fake.lists()).toBe(0);
    // a subscriber that moves to another folder leaves the first
    folders.watch(server + '/srv', 'pane-3', 10);
    listings.set(server + '/etc', []);
    folders.watch(server + '/etc', 'pane-3', 10);
    expect(folders.polled).toEqual([server + '/etc']);
    folders.close();
    expect(folders.polled).toEqual([]);
    folders.watch(server + '/srv', 'pane-4', 10);
    expect(folders.polled).toEqual([]);
  });
});

describe('routes from a window to server folders', () => {
  const person: RemoteCaller = { owner: 10, role: 'viewer', agentDriven: false };

  function routes(callers: Record<number, RemoteCaller | undefined>, withService = true) {
    const service = {
      list: vi.fn(async (location: string) => ({ path: location, parent: location, entries: [] })),
      entry: vi.fn(async (location: string) => remoteEntry(location, folder)),
      watch: vi.fn(),
      unwatch: vi.fn(),
    };
    const requireAccess = vi.fn(async () => {});
    const watchers = { add: vi.fn(async () => {}), remove: vi.fn(async () => {}) };
    const handlers = createFileHandlers({
      fileAccess: { require: requireAccess },
      files: {
        inspect: vi.fn(),
        sizeStart: vi.fn(),
        sizeGet: vi.fn(),
        sizeCancel: vi.fn(),
        diskUsage: vi.fn(),
      },
      checksums: { sha256: vi.fn(), cancel: vi.fn() },
      downloads: { download: vi.fn(), cancel: vi.fn() },
      information: { get: vi.fn(), update: vi.fn() },
      watchers,
      remote: {
        service: withService ? service : undefined,
        caller: (owner) => callers[owner],
      },
    });
    return { handlers, service, requireAccess, watchers, callers };
  }

  it('lists, reads and watches a server folder for the person’s file window', async () => {
    const { handlers, service, requireAccess, watchers } = routes({ 10: person });
    expect(await handlers.list([server + '/srv'], 10)).toMatchObject({ path: server + '/srv' });
    expect(await handlers.stat([server + '/srv'], 10)).toMatchObject({ kind: 'directory' });
    await handlers.watch([server + '/srv', 'pane-1'], 10);
    expect(service.watch).toHaveBeenCalledExactlyOnceWith(server + '/srv', 'pane-1', 10);
    await handlers.unwatch(['pane-1'], 10);
    expect(service.unwatch).toHaveBeenCalledExactlyOnceWith('pane-1', 10);
    expect(watchers.remove).toHaveBeenCalledExactlyOnceWith('pane-1', 10);
    // a server location is never checked, or granted, as a folder on this Mac
    expect(requireAccess).not.toHaveBeenCalled();
    expect(watchers.add).not.toHaveBeenCalled();
  });

  it('refuses an agent, an agent-driven window, Settings and a closed window', async () => {
    const { handlers, service } = routes({
      11: { owner: 11, role: 'agent', agentDriven: false },
      12: { owner: 12, role: 'viewer', agentDriven: true },
      13: { owner: 13, role: 'settings', agentDriven: false },
    });
    for (const owner of [11, 12, 13, 14]) {
      for (const call of [
        () => handlers.list([server + '/srv'], owner),
        () => handlers.stat([server + '/srv'], owner),
        () => handlers.watch([server + '/srv', 'pane-1'], owner),
      ]) {
        await expect(call(), String(owner)).rejects.toMatchObject({
          code: 'VIEWER_REMOTE_AGENT_REFUSED',
        });
      }
    }
    expect(service.list).not.toHaveBeenCalled();
    expect(service.entry).not.toHaveBeenCalled();
    expect(service.watch).not.toHaveBeenCalled();
  });

  it('keeps an answer from a window that became agent-driven while the server answered', async () => {
    const { handlers, service, callers } = routes({ 10: person });
    service.list.mockImplementationOnce(async (location: string) => {
      callers[10] = { ...person, agentDriven: true };
      return { path: location, parent: location, entries: [] };
    });
    await expect(handlers.list([server + '/srv'], 10)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_AGENT_REFUSED',
    });
  });

  it('says that a build without server connections has none', async () => {
    const { handlers } = routes({ 10: person }, false);
    await expect(handlers.list([server + '/srv'], 10)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DISABLED',
      message: 'Server connections are not available in this build.',
    });
    await expect(handlers.unwatch(['pane-1'], 10)).resolves.toBeUndefined();
  });

  it('sends a malformed server location to no service at all', async () => {
    const { handlers, service, requireAccess } = routes({ 10: person });
    service.list.mockRejectedValueOnce(failure('VIEWER_REMOTE_INVALID_LOCATION'));
    await expect(handlers.list(['VIEWER-SFTP://server01/../etc'], 10)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_INVALID_LOCATION',
    });
    expect(requireAccess).not.toHaveBeenCalled();
  });

  it('accepts a server location only where a folder plane names one', () => {
    const location = server + '/srv/site';
    expect(schemas.list.safeParse([location]).success).toBe(true);
    expect(schemas.stat.safeParse([location]).success).toBe(true);
    expect(schemas.watch.safeParse([location, 'pane-1']).success).toBe(true);
    for (const bad of [
      server,
      server + '/srv/../etc',
      server + '/srv//site',
      'viewer-sftp://Server01/srv',
      'VIEWER-SFTP://server01/srv',
    ]) {
      expect(schemas.list.safeParse([bad]).success, bad).toBe(false);
      expect(schemas.watch.safeParse([bad, 'pane-1']).success, bad).toBe(false);
    }
    expect(schemas.reveal.safeParse([location]).success).toBe(false);
    expect(schemas.openExternal.safeParse([location]).success).toBe(false);
    expect(schemas.fileInformation.safeParse([location]).success).toBe(false);
  });
});

describe('saved server folder planes', () => {
  const state = (pane: { path: string; history: string[] }) => {
    const workspace = sampleWorkspace('workspace', {
      panes: [
        {
          id: 'p1',
          type: 'folder',
          mode: 'list',
          sort: 'name',
          descending: false,
          showHidden: false,
          historyIndex: pane.history.length - 1,
          ...pane,
        } as FolderPane,
      ],
      roots: ['p1'],
    });
    return {
      version: 13,
      workspaces: [workspace],
      activeWorkspace: workspace.id,
      favorites: [],
      recents: [],
      look: 'dark',
    };
  };

  it('keeps a folder plane on a server, with its history, through saved state', () => {
    const saved = state({
      path: server + '/srv/site',
      history: ['/Users/al/Projects', server + '/srv/site'],
    });
    expect(
      stateSchema.safeParse(state({ path: '/Users/al', history: ['/Users/al'] })).success,
    ).toBe(true);
    const parsed = stateSchema.safeParse(saved);
    expect(parsed.error?.issues).toBeUndefined();
    const pane = parsed.data?.workspaces[0]?.panes[0];
    expect(pane).toMatchObject({
      path: server + '/srv/site',
      history: ['/Users/al/Projects', server + '/srv/site'],
    });
  });

  it('refuses a malformed server location in saved state', () => {
    for (const bad of [server, server + '/srv/../etc', 'viewer-sftp://Server01/srv']) {
      const saved = state({ path: bad, history: [bad] });
      expect(stateSchema.safeParse(saved).success, bad).toBe(false);
    }
  });
});

describe('server folders over the worker', () => {
  const caller: RemoteCaller = { owner: 7, role: 'settings', agentDriven: false };
  const base = remoteConnection.parse({ id: 'server01', name: 'Build box', host: 'build-box' });
  let fixture: FakeSSHFixture;
  let sockets: string;
  const services: RemoteConnections[] = [];

  beforeAll(async () => {
    fixture = await buildFakeSSH();
    sockets = await temporaryRoot('viewer-sockets-', '/private/tmp');
  }, 30000);

  afterEach(async () => {
    await Promise.all(services.splice(0).map((service) => service.close()));
    vi.unstubAllEnvs();
  });

  it('lists the server through ssh and the worker, and sees what Viewer wrote', async () => {
    vi.stubEnv('VIEWER_REMOTE', '1');
    const bin = await temporaryRoot('viewer-ssh-bin-');
    const events: DesktopEvent[] = [];
    // the two services name each other, as in the desktop
    const wiring: { folders?: RemoteFolders } = {};
    const remote = new RemoteConnections({
      dataPath: await temporaryRoot('viewer-connections-'),
      worker: fixture.worker,
      helper: '/fixtures/viewer-askpass',
      prompt: async () => null,
      event: (connections) => wiring.folders?.connectionsChanged(connections),
      backend: 'thread',
      sshExecutable: await fakeSSHExecutable(fixture, bin, path.join(bin, 'ssh.jsonl')),
      temporaryDirectory: sockets,
    });
    services.push(remote);
    const folders = new RemoteFolders({ remote, emit: (event) => events.push(event) });
    wiring.folders = folders;
    await remote.request({ type: 'save', connection: base }, caller);
    await expect(folders.list(server + '/')).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DISCONNECTED',
    });
    folders.watch(server + '/', 'pane-1', 10);
    expect(folders.polled).toEqual([]);
    await remote.request({ type: 'connect', id: base.id }, caller);
    // the server is there now: the watched folder is listed, and polled from here on
    expect(events).toEqual([{ type: 'folder-changed', path: server + '/' }]);
    expect(folders.polled).toEqual([server + '/']);
    const listing = await folders.list(server + '/');
    expect(listing.entries.map((entry) => [entry.name, entry.kind, entry.size]).sort()).toEqual([
      ['hello.txt', 'file', 24],
      ['home', 'directory', 0],
    ]);
    expect(await folders.entry(server + '/home/user')).toMatchObject({
      kind: 'directory',
      parent: server + '/home',
    });
    await remote.perform(base.id, 'browse', {
      type: 'write',
      path: '/new.txt',
      bytes: Buffer.from('new'),
    });
    folders.refresh([server + '/']);
    expect(events).toHaveLength(2);
    expect((await folders.list(server + '/')).entries.map((entry) => entry.name)).toContain(
      'new.txt',
    );
    await remote.disconnect(base.id);
    expect(folders.polled).toEqual([]);
    folders.close();
  });
});

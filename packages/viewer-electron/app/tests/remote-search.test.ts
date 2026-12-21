/**
 * A search for names under a server folder (ADR 0023, package 12): a walk over SFTP on the walk
 * lane that matches names as a folder search on this Mac does, never walks into a link, leaves the
 * Trash of the account out, stops at its bounds and says which, and keeps nothing.
 */
import { existsSync } from 'node:fs';
import { chmod, mkdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RemoteConnections } from '../src/desktop/remote/connections';
import { RemoteSearch, remoteSearchBounds } from '../src/desktop/remote/search';
import type { RemoteSearchBounds } from '../src/desktop/remote/search';
import { RemoteSessions } from '../src/desktop/remote/session';
import type { RemoteLane } from '../src/desktop/remote/session';
import { remoteConnection } from '../src/domain/remote/connections';
import type { RemoteSearchStart } from '../src/domain/remote/contracts';
import { remoteLimits } from '../src/domain/remote/limits';
import {
  remoteSearchNotes,
  remoteSearchState,
  remoteSearchStop,
} from '../src/domain/remote/search';
import type { RemoteSearchBatch } from '../src/domain/remote/search';
import { temporaryRoot } from '../tools/temporary';
import type { FakeSFTPOptions, FakeSFTPServer } from './support/fake-sftp-server';
import { buildFakeSSH, fakeSSHExecutable } from './support/remote-transport';
import type { FakeSSHFixture } from './support/remote-transport';
import { sftpFixture } from './support/sftp-fixture';
import { sftpInterop } from './support/sftp-interop';
import type { SFTPInterop } from './support/sftp-interop';
import { performOn } from './support/sftp-perform';
import type { PerformedRequests } from './support/sftp-perform';

vi.mock('electron', () => ({ utilityProcess: {} }));

const connection = 'server01';
const owner = 7;
const at = (file: string) => `viewer-sftp://${connection}${file}`;
const servers: FakeSFTPServer[] = [];
const searches: RemoteSearch[] = [];
afterEach(async () => {
  for (const search of searches.splice(0)) await search.close();
  // stopping also checks that no removal, replacement or truncation packet was ever sent
  for (const server of servers.splice(0)) server.stop();
});

/** What a search was handed and what it said, kept for a test to read. */
interface Heard {
  search: RemoteSearch;
  lanes: RemoteLane[];
  batches: RemoteSearchBatch[];
  /** How many holds on the connection are not yet released. */
  held: () => number;
  /** Starts a search and answers its last report. */
  run: (request?: Partial<RemoteSearchStart>) => Promise<RemoteSearchBatch>;
  /** Starts a search and answers its id; `finished` waits for its last report. */
  start: (request?: Partial<RemoteSearchStart>) => string;
  finished: (id: string) => Promise<RemoteSearchBatch>;
  /** Every match a search reported, by path on the server, sorted. */
  found: (id: string) => string[];
}

function listen(
  perform: RemoteConnections['perform'],
  options: {
    bounds?: Partial<RemoteSearchBounds>;
    exclusions?: string[];
    allowed?: () => boolean;
  } = {},
): Heard {
  const lanes: RemoteLane[] = [];
  const batches: RemoteSearchBatch[] = [];
  const waiting = new Map<string, (batch: RemoteSearchBatch) => void>();
  let held = 0;
  const search = new RemoteSearch({
    remote: {
      perform: (id, lane, request, signal) => {
        expect(id).toBe(connection);
        lanes.push(lane);
        return perform(id, lane, request, signal);
      },
      retain: (id) => {
        expect(id).toBe(connection);
        held++;
        let released = false;
        return () => {
          if (!released) held--;
          released = true;
        };
      },
    },
    send: (to, batch) => {
      expect(to).toBe(owner);
      batches.push(batch);
      if (batch.done) waiting.get(batch.id)?.(batch);
    },
    allowed: () => options.allowed?.() ?? true,
    exclusions: () => options.exclusions ?? [],
    bounds: options.bounds,
  });
  searches.push(search);
  const finished = (id: string) => {
    const done = batches.find((batch) => batch.id === id && batch.done);
    return done
      ? Promise.resolve(done)
      : new Promise<RemoteSearchBatch>((resolve) => waiting.set(id, resolve));
  };
  const start = (request: Partial<RemoteSearchStart> = {}) => {
    const id = request.id ?? crypto.randomUUID();
    search.start(owner, {
      type: 'start',
      id,
      plane: 'plane-1',
      root: at('/srv/site'),
      query: 'index',
      showHidden: false,
      ...request,
    });
    return id;
  };
  return {
    search,
    lanes,
    batches,
    held: () => held,
    start,
    finished,
    run: (request) => finished(start(request)),
    found: (id) =>
      batches
        .filter((batch) => batch.id === id)
        .flatMap((batch) => batch.entries.map((entry) => entry.path.slice(at('').length)))
        .sort(),
  };
}

/** A site on the fake server, with a link to one of its folders and a hidden one. */
function site(server: FakeSFTPServer): void {
  server.directory('/srv');
  server.directory('/srv/site');
  server.file('/srv/site/index.html', Buffer.from('<html>'));
  server.file('/srv/site/Índex vechi.md', Buffer.from('# vechi'));
  server.file('/srv/site/robots.txt', Buffer.from('User-agent: *'));
  server.directory('/srv/site/assets');
  server.file('/srv/site/assets/site.css', Buffer.from('body {}'));
  server.file('/srv/site/assets/logo-INDEX.svg', Buffer.from('<svg/>'));
  server.directory('/srv/site/releases');
  server.directory('/srv/site/releases/2026');
  server.file('/srv/site/releases/2026/index.html', Buffer.from('<html>2026'));
  server.link('/srv/site/current', '/srv/site/releases/2026');
  server.link('/srv/site/gone', '/srv/site/releases/1999');
  server.directory('/srv/site/.git');
  server.file('/srv/site/.git/index', Buffer.from('DIRC'));
}

async function fixture(
  build: (server: FakeSFTPServer) => void = site,
  options: Parameters<typeof listen>[1] & { server?: FakeSFTPOptions } = {},
): Promise<Heard & { server: FakeSFTPServer; performed: PerformedRequests }> {
  const { client, server } = sftpFixture(options.server);
  servers.push(server);
  await client.connect();
  build(server);
  const performed = performOn(client);
  return { ...listen(performed.perform, options), server, performed };
}

/** The folders the walk opened, as the server was asked. */
const opened = (server: FakeSFTPServer) =>
  server.packets
    .filter((packet) => packet.request?.kind === 'opendir')
    .map((packet) => {
      const request = packet.request as { path: Buffer };
      return request.path.toString();
    });

describe('a search under a server folder', () => {
  it('finds names in every folder below, as a folder search on this Mac matches them', async () => {
    const { run, found, performed } = await fixture();
    // case, accents and the place in the name do not matter; a hidden folder is not looked in
    const id = crypto.randomUUID();
    const last = await run({ id });
    expect(found(id)).toEqual([
      '/srv/site/assets/logo-INDEX.svg',
      '/srv/site/index.html',
      '/srv/site/releases/2026/index.html',
      '/srv/site/Índex vechi.md',
    ]);
    expect(last).toMatchObject({ done: true, skipped: 0, unreadable: 0, cut: 0 });
    expect(last.stopped).toBeUndefined();
    expect(last.error).toBeUndefined();
    // every name below but those in .git, which is hidden and not looked in
    expect(last.visited).toBe(11);
    expect(last.folders).toBe(4);
    expect(remoteSearchState(last)).toBe('Search finished');
    // the listings said all that was needed: no link the query could not match was asked about
    expect(performed.requests.filter((request) => request.type === 'stat')).toEqual([]);
  });

  it('reads the terms of a folder search on this Mac: extensions, kinds and hidden items', async () => {
    const { run, found } = await fixture();
    const byExtension = crypto.randomUUID();
    await run({ id: byExtension, query: 'ext:html' });
    expect(found(byExtension)).toEqual([
      '/srv/site/index.html',
      '/srv/site/releases/2026/index.html',
    ]);
    const folders = crypto.randomUUID();
    await run({ id: folders, query: 'kind:folder' });
    // a link to a folder is one, as on this Mac, though it is not walked into
    expect(found(folders)).toEqual([
      '/srv/site/assets',
      '/srv/site/current',
      '/srv/site/releases',
      '/srv/site/releases/2026',
    ]);
    const hidden = crypto.randomUUID();
    await run({ id: hidden, query: 'index', showHidden: true });
    expect(found(hidden)).toContain('/srv/site/.git/index');
    const bySize = crypto.randomUUID();
    await run({ id: bySize, query: 'size>6b' });
    // a link has the size of its target's path, and a link to a folder none, as on this Mac
    expect(found(bySize)).toEqual(
      [
        '/srv/site/assets/site.css',
        '/srv/site/gone',
        '/srv/site/releases/2026/index.html',
        '/srv/site/robots.txt',
        '/srv/site/Índex vechi.md',
      ].sort(),
    );
  });

  it('reports each match as a server item: its name, folder, kind, size and time', async () => {
    const { run, batches } = await fixture();
    await run();
    const entry = batches
      .flatMap((batch) => batch.entries)
      .find((item) => item.name === 'index.html');
    expect(entry).toMatchObject({
      path: at('/srv/site/index.html'),
      name: 'index.html',
      parent: at('/srv/site'),
      kind: 'file',
      directory: false,
      size: 6,
      modified: 1_700_000_000_000,
      hidden: false,
    });
    expect(entry?.identity).toMatch(/^sftp\.server01:file:/);
  });

  it('lists a link like any item and never walks into it', async () => {
    const { run, found, server, batches } = await fixture();
    const id = crypto.randomUUID();
    await run({ id, query: 'current OR gone OR index' });
    expect(found(id)).toEqual([
      '/srv/site/assets/logo-INDEX.svg',
      '/srv/site/current',
      '/srv/site/gone',
      '/srv/site/index.html',
      '/srv/site/releases/2026/index.html',
      '/srv/site/Índex vechi.md',
    ]);
    const entries = batches.flatMap((batch) => batch.entries);
    // a link to a folder opens as one; a link that leads nowhere says so
    expect(entries.find((entry) => entry.name === 'current')).toMatchObject({
      kind: 'symlink',
      directory: true,
    });
    expect(entries.find((entry) => entry.name === 'gone')).toMatchObject({
      kind: 'symlink',
      directory: false,
      error: 'The item this link points to is not there.',
    });
    // no folder was opened through a link: the folder it leads to was opened once, as itself
    expect(opened(server).sort()).toEqual([
      '/srv/site',
      '/srv/site/assets',
      '/srv/site/releases',
      '/srv/site/releases/2026',
    ]);
  });

  it('leaves out a folder it may not read, counts it and goes on', async () => {
    const { run, found, server } = await fixture();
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
    const id = crypto.randomUUID();
    const last = await run({ id });
    expect(found(id)).toEqual([
      '/srv/site/index.html',
      '/srv/site/releases/2026/index.html',
      '/srv/site/Índex vechi.md',
    ]);
    expect(last).toMatchObject({ done: true, skipped: 1 });
    expect(last.error).toBeUndefined();
    expect(remoteSearchState(last)).toBe('Partial coverage');
    expect(remoteSearchNotes(last)).toContain('1 folder could not be read.');
  });

  it('never enters the Trash of the account, wherever the walk meets it', async () => {
    const { run, found, server } = await fixture((server) => {
      server.directory('/home/www');
      server.file('/home/www/index.html');
      server.directory('/home/.viewer-trash');
      server.directory('/home/.viewer-trash/files');
      server.file('/home/.viewer-trash/files/index.html');
      server.directory('/home/.local');
      server.directory('/home/.local/share');
      server.directory('/home/.local/share/Trash');
      server.directory('/home/.local/share/Trash/files');
      server.file('/home/.local/share/Trash/files/index.html');
      server.directory('/srv');
      // another way to the same folder: the walk knows the Trash by where it really is
      server.link('/srv/me', '/home');
    });
    for (const root of ['/home', '/srv/me']) {
      const id = crypto.randomUUID();
      const last = await run({ id, root: at(root), showHidden: true });
      expect(found(id)).toEqual([root + '/www/index.html']);
      expect(last.trash).toBe(true);
      expect(remoteSearchNotes(last)).toContain(
        'The Trash of your account on the server is not searched.',
      );
    }
    // a plane that shows a folder of the Trash searches nothing there either
    for (const root of ['/home/.viewer-trash/files', '/home/.local/share/Trash']) {
      const id = crypto.randomUUID();
      const last = await run({ id, root: at(root), showHidden: true });
      expect(found(id)).toEqual([]);
      expect(last).toMatchObject({ done: true, trash: true, folders: 0 });
    }
    expect(opened(server).filter((folder) => /Trash|viewer-trash/.test(folder))).toEqual([]);
  });

  it('leaves out the names Settings leaves out of folder searches, and no path of this Mac', async () => {
    const { run, found } = await fixture(site, { exclusions: ['assets', '/srv/site/releases'] });
    const id = crypto.randomUUID();
    await run({ id });
    expect(found(id)).toEqual([
      '/srv/site/index.html',
      '/srv/site/releases/2026/index.html',
      '/srv/site/Índex vechi.md',
    ]);
  });

  it('asks the server on the walk lane only, and holds the connection while it runs', async () => {
    const { start, finished, lanes, held } = await fixture();
    const id = start();
    expect(held()).toBe(1);
    await finished(id);
    expect(held()).toBe(0);
    expect(new Set(lanes)).toEqual(new Set(['walk']));
  });

  it('keeps its bounds, and says so with every one that stops it', () => {
    expect(remoteSearchBounds).toEqual({
      items: 100_000,
      folders: 10_000,
      results: 20_000,
      depth: 32,
      timeMs: 120_000,
      foldersAtOnce: 8,
      links: remoteLimits.symlinkStatsPerListing,
    });
    expect(remoteSearchStop({ bound: 'items', value: 100_000 })).toBe(
      'Stopped after 100,000 items.',
    );
    expect(remoteSearchStop({ bound: 'folders', value: 10_000 })).toBe(
      'Stopped after 10,000 folders.',
    );
    expect(remoteSearchStop({ bound: 'results', value: 20_000 })).toBe(
      'Stopped after 20,000 matches.',
    );
    expect(remoteSearchStop({ bound: 'time', value: 120_000 })).toBe('Stopped after 2 minutes.');
  });

  it.each([
    ['items', { items: 5 }, 'Stopped after 5 items.'],
    ['folders', { folders: 2 }, 'Stopped after 2 folders.'],
    ['matches', { results: 2 }, 'Stopped after 2 matches.'],
  ] as const)('stops at its bound on %s and says so', async (_bound, bounds, sentence) => {
    const { run, found, server } = await fixture(site, { bounds: { ...bounds, foldersAtOnce: 1 } });
    const id = crypto.randomUUID();
    const last = await run({ id, query: 'index OR kind:folder' });
    expect(remoteSearchState(last)).toBe(sentence);
    expect(remoteSearchNotes(last)).toContain(sentence);
    if ('items' in bounds) expect(last.visited).toBe(5);
    if ('folders' in bounds) expect(opened(server)).toHaveLength(2);
    if ('results' in bounds) expect(found(id)).toHaveLength(2);
    // nothing it opened is left open
    await vi.waitFor(() => expect(server.handles.size).toBe(0));
  });

  it('stops when its time is up and says so', async () => {
    const { run, server } = await fixture(site, {
      bounds: { timeMs: 40 },
      server: { latencyMs: 15 },
    });
    const last = await run();
    expect(last.stopped).toEqual({ bound: 'time', value: 40 });
    expect(remoteSearchState(last)).toBe('Stopped after 1 second.');
    await vi.waitFor(() => expect(server.handles.size).toBe(0));
  });

  it('goes no deeper than its bound and says which folders it left out', async () => {
    const { run, found, server } = await fixture(site, { bounds: { depth: 1 } });
    const id = crypto.randomUUID();
    const last = await run({ id });
    expect(found(id)).toEqual([
      '/srv/site/assets/logo-INDEX.svg',
      '/srv/site/index.html',
      '/srv/site/Índex vechi.md',
    ]);
    expect(opened(server)).not.toContain('/srv/site/releases/2026');
    expect(last.deeper).toBe(1);
    expect(remoteSearchNotes(last)).toContain(
      'Folders more than 1 level below this one were not searched.',
    );
  });

  it('reports what it has found and looked at while it runs', async () => {
    const tree = (server: FakeSFTPServer) => {
      site(server);
      for (let index = 0; index < 100; index++) {
        server.directory(`/srv/site/f${index}`);
        server.file(`/srv/site/f${index}/index-${index}.txt`);
      }
    };
    const { run, batches } = await fixture(tree);
    const last = await run();
    const running = batches.filter((batch) => !batch.done);
    expect(running.length).toBeGreaterThan(0);
    expect(running.at(-1)!.visited).toBeLessThanOrEqual(last.visited);
    expect(remoteSearchState(running[0])).toMatch(/^Searching folders… [\d,]+ items? checked$/);
    expect(batches.flatMap((batch) => batch.entries)).toHaveLength(104);
  });
});

describe('a search’s lifetime', () => {
  it('stops when the person stops it, and closes every folder it had open', async () => {
    const { start, finished, search, server, held } = await fixture(site, {
      server: { latencyMs: 20 },
    });
    const id = start();
    await vi.waitFor(() => expect(opened(server).length).toBeGreaterThan(0));
    // another window can not stop it
    search.stop(owner + 1, id);
    expect(search.running).toEqual([id]);
    search.stop(owner, id);
    const last = await finished(id);
    expect(last.done).toBe(true);
    expect(last.error).toBeUndefined();
    expect(search.running).toEqual([]);
    expect(held()).toBe(0);
    await vi.waitFor(() => expect(server.handles.size).toBe(0));
  });

  it('ends a plane’s search when the plane asks for another one, and no other plane’s', async () => {
    const { start, finished, search, found } = await fixture(site, { server: { latencyMs: 10 } });
    const first = start({ query: 'site' });
    const elsewhere = start({ plane: 'plane-2', query: 'robots' });
    const second = start({ query: 'index' });
    const ended = await finished(first);
    expect(search.running).not.toContain(first);
    expect(ended.done).toBe(true);
    await finished(second);
    await finished(elsewhere);
    expect(found(second)).toHaveLength(4);
    expect(found(elsewhere)).toEqual(['/srv/site/robots.txt']);
  });

  it('ends with the connection’s own words when the connection is lost', async () => {
    const { run, performed, server, found } = await fixture(site, { server: { latencyMs: 5 } });
    performed.before = (request) => {
      if (request.type === 'list' && request.path === '/srv/site/releases')
        setImmediate(() => server.transport.destroy());
    };
    const id = crypto.randomUUID();
    const last = await run({ id, query: 'index OR kind:folder' });
    expect(last.done).toBe(true);
    expect(last.error).toMatch(/^The server channel (was lost|is not connected)\.$/);
    expect(remoteSearchState(last)).toBe(last.error);
    expect(found(id)).not.toContain('/srv/site/releases/2026/index.html');
  });

  it('stops on Disconnect before the connection closes, and closes its folders', async () => {
    const { start, finished, search, server, held } = await fixture(site, {
      server: { latencyMs: 20 },
    });
    const id = start();
    await vi.waitFor(() => expect(opened(server).length).toBeGreaterThan(0));
    await search.quiesce(connection);
    const last = await finished(id);
    expect(last.error).toBe('Connect to this server first.');
    expect(search.running).toEqual([]);
    expect(held()).toBe(0);
    await vi.waitFor(() => expect(server.handles.size).toBe(0));
    // another connection's Disconnect leaves a search alone
    const other = start();
    await search.quiesce('server02');
    expect(search.running).toEqual([other]);
  });

  it('stops when its window closes or is no longer the person’s, and tells it nothing more', async () => {
    let person = true;
    const { start, search, server, batches } = await fixture(site, {
      server: { latencyMs: 20 },
      allowed: () => person,
    });
    const closed = start();
    search.stopOwner(owner);
    await vi.waitFor(() => expect(search.running).toEqual([]));
    expect(batches.filter((batch) => batch.id === closed && batch.done)).toHaveLength(1);
    const driven = start({ plane: 'plane-3' });
    await vi.waitFor(() => expect(opened(server).length).toBeGreaterThan(1));
    person = false;
    await vi.waitFor(() => expect(search.running).toEqual([]));
    expect(batches.filter((batch) => batch.id === driven && batch.done)).toEqual([]);
  });

  it('stops at Quit without a word to the window, and starts no more', async () => {
    const { start, search, batches } = await fixture(site, { server: { latencyMs: 20 } });
    const id = start();
    await search.close();
    expect(search.running).toEqual([]);
    expect(batches.filter((batch) => batch.id === id && batch.done)).toEqual([]);
    expect(() => start()).toThrow('Server connections are not available in this build.');
  });

  it('refuses a query that does not read, and one that asks for Finder tags', async () => {
    const { start, lanes } = await fixture();
    expect(() => start({ query: 'size>' })).toThrow();
    expect(() => start({ query: 'tag:Red' })).toThrow(
      'Finder tags are kept on this Mac. Items on a server have none to search for.',
    );
    expect(lanes).toEqual([]);
  });
});

describe('through the servers worker and a stand-in ssh', () => {
  let fake: FakeSSHFixture;
  const sessions: RemoteSessions[] = [];
  beforeAll(async () => {
    fake = await buildFakeSSH();
  }, 30000);
  afterEach(async () => {
    await Promise.all(sessions.splice(0).map((item) => item.close()));
    vi.unstubAllEnvs();
  });

  it('finds names on the walk lane, never through a link, and not in the Trash', async () => {
    const root = await temporaryRoot('viewer-remote-search-');
    const log = path.join(root, 'ssh.jsonl');
    const tree = [
      { path: '/srv', kind: 'directory' },
      { path: '/srv/site', kind: 'directory' },
      { path: '/srv/site/index.html', kind: 'file', bytes: 4212 },
      { path: '/srv/site/releases', kind: 'directory' },
      { path: '/srv/site/releases/2026', kind: 'directory' },
      { path: '/srv/site/releases/2026/index.html', kind: 'file', bytes: 10 },
      { path: '/srv/site/current', kind: 'link', target: '/srv/site/releases/2026' },
      { path: '/srv/site/home', kind: 'link', target: '/home' },
      { path: '/home/.viewer-trash', kind: 'directory' },
      { path: '/home/.viewer-trash/index.html', kind: 'file' },
    ];
    await writeFile(log + '.mode', JSON.stringify({ tree }));
    await writeFile(log + '.masters', JSON.stringify({ '/private/tmp/c1': 'running' }));
    vi.stubEnv('VIEWER_REMOTE', '1');
    const client = new RemoteSessions(fake.worker, { backend: 'thread', lost: vi.fn() });
    sessions.push(client);
    await client.configure({
      connection: remoteConnection.parse({ id: connection, name: 'Build', host: 'build-box' }),
      controlPath: '/private/tmp/c1',
      sshExecutable: await fakeSSHExecutable(fake, root, log),
    });
    const { run, found, lanes } = listen((id, lane, request, signal) =>
      client.request(id, lane, request, signal),
    );
    const id = crypto.randomUUID();
    const last = await run({ id, query: 'index OR current' });
    expect(last.error).toBeUndefined();
    expect(found(id)).toEqual([
      '/srv/site/current',
      '/srv/site/index.html',
      '/srv/site/releases/2026/index.html',
    ]);
    expect(new Set(lanes)).toEqual(new Set(['walk']));
    // the walk from the account's own folder meets its Trash and leaves it out
    const home = crypto.randomUUID();
    const fromHome = await run({ id: home, root: at('/home'), showHidden: true });
    expect(found(home)).toEqual([]);
    expect(fromHome.trash).toBe(true);
  });
});

const real = process.env.VIEWER_TEST_SFTP_SERVER === '1' && existsSync('/usr/libexec/sftp-server');
describe.runIf(real)('OpenSSH sftp-server', () => {
  const sessions: SFTPInterop[] = [];
  afterEach(async () => {
    for (const session of sessions.splice(0)) await session.stop();
  });

  it('finds names, lists links without following them, skips what it may not read', async () => {
    const session = await sftpInterop();
    sessions.push(session);
    await session.client.connect();
    const { root } = session;
    const site = path.join(root, 'site');
    await mkdir(path.join(site, 'releases', '2026'), { recursive: true });
    await mkdir(path.join(site, 'locked'));
    await mkdir(path.join(root, '.viewer-trash', 'files'), { recursive: true });
    await writeFile(path.join(site, 'Índex vechi.md'), '# vechi');
    await writeFile(path.join(site, 'releases', '2026', 'index.html'), '<html>');
    await writeFile(path.join(site, 'locked', 'index.txt'), 'locked');
    await writeFile(path.join(root, '.viewer-trash', 'files', 'index.html'), '<html>');
    await symlink('releases/2026', path.join(site, 'current'));
    await chmod(path.join(site, 'locked'), 0o000);
    try {
      const performed = performOn(session.client, root);
      const { run, found } = listen(performed.perform);
      const place = (file: string) => path.join(root, file);
      const id = crypto.randomUUID();
      const last = await run({
        id,
        root: at(root),
        query: 'index OR current',
        showHidden: true,
      });
      expect(found(id)).toEqual(
        [
          place('site/current'),
          place('site/releases/2026/index.html'),
          place('site/Índex vechi.md'),
        ].sort(),
      );
      expect(last).toMatchObject({ done: true, skipped: 1, trash: true });
      expect(last.error).toBeUndefined();
      // no folder was opened through the link, and none in the Trash
      const listed = performed.requests
        .filter((request) => request.type === 'list')
        .map((request) => (request as { path: string }).path);
      expect(listed.some((folder) => folder.startsWith(place('site/current')))).toBe(false);
      expect(listed.some((folder) => folder.startsWith(place('.viewer-trash')))).toBe(false);
    } finally {
      // the fixture stays for the person to move to the Trash: it must be readable to move
      await chmod(path.join(site, 'locked'), 0o755);
    }
  });
});

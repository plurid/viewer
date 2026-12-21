/**
 * A search for names under a server folder, against a real OpenSSH server on 127.0.0.1 (ADR 0023,
 * package 12): a walk of real folders on the walk lane that finds names in every folder below,
 * never follows a link, leaves out a hidden folder, a folder the account may not read and the
 * account's Trash, and stops at its bounds, when the person stops it and on Disconnect. Opt-in, as
 * the other `sshd` tests: VIEWER_TEST_SSHD=1 starts a temporary server.
 */
import { chmod, mkdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { RemoteSearch } from '../src/desktop/remote/search';
import type { RemoteSearchBounds } from '../src/desktop/remote/search';
import type { RemoteLane } from '../src/desktop/remote/session';
import type { FileEntry } from '../src/domain/contracts';
import {
  remoteSearchFolder,
  remoteSearchNotes,
  remoteSearchState,
} from '../src/domain/remote/search';
import type { RemoteSearchBatch } from '../src/domain/remote/search';
import { connectLoopback, loopbackOwner } from './support/loopback-remote';
import type { LoopbackConnection } from './support/loopback-remote';
import { startLoopbackSSHD } from './support/loopback-sshd';
import type { LoopbackSSHD } from './support/loopback-sshd';
import { buildFakeSSH } from './support/remote-transport';

vi.mock('electron', () => ({ utilityProcess: { fork: vi.fn() } }));

const enabled = process.env.VIEWER_TEST_SSHD === '1' && process.platform === 'darwin';
/** Folders of the large tree, each holding one match. */
const manyFolders = 300;

let sshd: LoopbackSSHD;
let worker: string;
/** The searched folder, in the kept folder of the server's account. */
let site: string;
/** A folder the account may not read while the tests run. */
let locked: string;
/** A tree large enough that a search is still running when it is stopped. */
let large: string;
const cleanups: (() => Promise<void>)[] = [];

/** What a test asks a search for: `folder` is a path on the server, the searched site unless given. */
interface Asked {
  folder?: string;
  query?: string;
  showHidden?: boolean;
}

/** A search on a real connection, with what it said kept for the test to read. */
interface Searching extends LoopbackConnection {
  search: RemoteSearch;
  lanes: RemoteLane[];
  /** Starts a search for the person's window, and answers its id. */
  start(asked?: Asked): string;
  /** The search's last report, once it has ended. */
  finished(id: string): Promise<RemoteSearchBatch>;
  /** Every match a search reported, in the order it reported them. */
  matches(id: string): FileEntry[];
  /** The paths on the server of every match, sorted. */
  found(id: string): string[];
}

/** `heard` hears each report as the window would, with the search, so it can stop it. */
async function searching(
  bounds?: Partial<RemoteSearchBounds>,
  heard?: (batch: RemoteSearchBatch, connection: LoopbackConnection) => void,
): Promise<Searching> {
  const connection = await connectLoopback(sshd, worker);
  cleanups.push(() => connection.remote.close());
  const { remote, at } = connection;
  const batches: RemoteSearchBatch[] = [];
  const lanes: RemoteLane[] = [];
  const waiting = new Map<string, (batch: RemoteSearchBatch) => void>();
  const search = new RemoteSearch({
    remote: {
      perform: (server, lane, request, signal, thumbnail, progress) => {
        lanes.push(lane);
        return remote.perform(server, lane, request, signal, thumbnail, progress);
      },
      retain: (server) => remote.retain(server),
    },
    send: (owner, batch) => {
      expect(owner).toBe(loopbackOwner);
      batches.push(batch);
      heard?.(batch, connection);
      if (batch.done) waiting.get(batch.id)?.(batch);
    },
    allowed: () => true,
    exclusions: () => [],
    bounds,
  });
  // as the app wires it: Disconnect ends the server's searches before its master closes
  remote.addQuiescer((server) => search.quiesce(server));
  // ended before the connections close: cleanups run last first
  cleanups.push(() => search.close());
  const matches = (id: string) =>
    batches.filter((batch) => batch.id === id).flatMap((batch) => batch.entries);
  return {
    ...connection,
    search,
    lanes,
    start: (asked = {}) => {
      const id = crypto.randomUUID();
      search.start(loopbackOwner, {
        type: 'start',
        id,
        plane: 'plane-1',
        root: at(asked.folder ?? site),
        query: asked.query ?? 'index',
        showHidden: asked.showHidden ?? false,
      });
      return id;
    },
    finished: (id) => {
      const done = batches.find((batch) => batch.id === id && batch.done);
      if (done) return Promise.resolve(done);
      return new Promise<RemoteSearchBatch>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('The search did not end.')), 50_000);
        waiting.set(id, (batch) => {
          clearTimeout(timer);
          resolve(batch);
        });
      });
    },
    matches,
    found: (id) =>
      matches(id)
        .map((entry) => entry.path.slice(at('').length))
        .sort(),
  };
}

/** How many folders below the searched one a match is. */
const depth = (root: string, entry: FileEntry) =>
  remoteSearchFolder(root, entry).split('/').filter(Boolean).length;

describe.runIf(enabled)('a search under a server folder, against a loopback sshd', () => {
  beforeAll(async () => {
    ({ worker } = await buildFakeSSH());
    sshd = await startLoopbackSSHD({ tty: false });
    site = path.join(sshd.home, 'site');
    await mkdir(path.join(site, 'assets'), { recursive: true });
    await mkdir(path.join(site, 'releases', '2026'), { recursive: true });
    await mkdir(path.join(site, '.git'));
    await writeFile(path.join(site, 'index.html'), '<html>');
    await writeFile(path.join(site, 'Índex vechi.md'), '# vechi');
    await writeFile(path.join(site, 'robots.txt'), 'User-agent: *');
    await writeFile(path.join(site, 'assets', 'site.css'), 'body {}');
    await writeFile(path.join(site, 'assets', 'logo-INDEX.svg'), '<svg/>');
    await writeFile(path.join(site, 'releases', '2026', 'index.html'), '<html>2026');
    await writeFile(path.join(site, '.git', 'index'), 'DIRC');
    // a link to a folder, a link to its own folder that a walk into links would follow forever,
    // and two links that lead to each other, which the server can not resolve
    await symlink('releases/2026', path.join(site, 'current'));
    await symlink('.', path.join(site, 'loop'));
    await symlink('ping', path.join(site, 'pong'));
    await symlink('pong', path.join(site, 'ping'));
    // a folder the account may not read; made readable again once the tests are done
    locked = path.join(site, 'locked');
    await mkdir(locked);
    await writeFile(path.join(locked, 'index.txt'), 'locked');
    await chmod(locked, 0o000);
    // the account's Trash, which a search never enters
    await mkdir(path.join(sshd.home, '.viewer-trash', 'files'), { recursive: true, mode: 0o700 });
    await writeFile(path.join(sshd.home, '.viewer-trash', 'files', 'index.html'), '<html>');
    large = path.join(sshd.home, 'large');
    for (let index = 0; index < manyFolders; index++) {
      await mkdir(path.join(large, `f${index}`), { recursive: true });
      await writeFile(path.join(large, `f${index}`, `index-${index}.txt`), String(index));
    }
  }, 120_000);

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    // the kept folder stays readable, so a person can look at it and move it to the Trash
    if (locked) await chmod(locked, 0o755);
    await sshd?.stop();
  });

  it('finds names in every folder below, as a folder search on this Mac matches them', async () => {
    const { start, finished, found, lanes } = await searching();
    const id = start();
    const last = await finished(id);
    // case, accents and the place in the name do not matter; a hidden folder is not looked in
    expect(found(id)).toEqual(
      [
        path.join(site, 'assets', 'logo-INDEX.svg'),
        path.join(site, 'index.html'),
        path.join(site, 'releases', '2026', 'index.html'),
        path.join(site, 'Índex vechi.md'),
      ].sort(),
    );
    expect(last).toMatchObject({ done: true, unreadable: 0, cut: 0 });
    expect(last.error).toBeUndefined();
    expect(last.stopped).toBeUndefined();
    // the folder the account may not read was counted and left out, and the search went on
    expect(last.skipped).toBe(1);
    expect(remoteSearchState(last)).toBe('Partial coverage');
    expect(remoteSearchNotes(last)).toContain('1 folder could not be read.');
    // every request went on the walk lane, so a folder's listing never waits behind a search
    expect(new Set(lanes)).toEqual(new Set(['walk']));
  }, 60_000);

  it('lists links as matches and never walks into one, a loop included', async () => {
    const { start, finished, found, matches } = await searching();
    const id = start({ query: 'index OR current OR loop OR ping OR pong' });
    const last = await finished(id);
    expect(last.error).toBeUndefined();
    expect(found(id)).toEqual(
      [
        path.join(site, 'assets', 'logo-INDEX.svg'),
        path.join(site, 'current'),
        path.join(site, 'index.html'),
        path.join(site, 'loop'),
        path.join(site, 'ping'),
        path.join(site, 'pong'),
        path.join(site, 'releases', '2026', 'index.html'),
        path.join(site, 'Índex vechi.md'),
      ].sort(),
    );
    const named = (name: string) => matches(id).find((entry) => entry.name === name);
    // a link to a folder opens as a folder, as on this Mac
    expect(named('current')).toMatchObject({ kind: 'symlink', directory: true });
    expect(named('loop')).toMatchObject({ kind: 'symlink', directory: true });
    // links that lead to each other lead nowhere, and say so
    for (const name of ['ping', 'pong']) {
      expect(named(name)).toMatchObject({ kind: 'symlink', directory: false });
      expect(named(name)?.error).toEqual(expect.any(String));
    }
    // nothing was found through a link: no match is inside one
    for (const entry of matches(id)) {
      expect(entry.path).not.toMatch(/\/(current|loop|ping|pong)\//);
    }
    // the link to its own folder added no level: no folder was left out for being too deep
    expect(last.deeper).toBeUndefined();
  }, 60_000);

  it('reports what it finds breadth first, each match with its folder below the searched one', async () => {
    // one folder listed at a time, so the order of the walk is the order of the reports
    const { start, finished, matches, at } = await searching({ foldersAtOnce: 1 });
    const id = start({ query: 'index OR kind:folder' });
    await finished(id);
    const root = at(site);
    const depths = matches(id).map((entry) => depth(root, entry));
    expect(depths).toEqual([...depths].sort((one, other) => one - other));
    expect(new Set(depths)).toEqual(new Set([0, 1, 2]));
    const placed = new Map(
      matches(id).map((entry) => [entry.path, remoteSearchFolder(root, entry)] as const),
    );
    const where = (...parts: string[]) => placed.get(at(path.join(site, ...parts)));
    expect(where('index.html')).toBe('');
    expect(where('Índex vechi.md')).toBe('');
    expect(where('assets')).toBe('');
    expect(where('releases')).toBe('');
    expect(where('assets', 'logo-INDEX.svg')).toBe('assets');
    expect(where('releases', '2026')).toBe('releases');
    expect(where('releases', '2026', 'index.html')).toBe('releases/2026');
  }, 60_000);

  it('looks in a hidden folder only while the plane shows hidden items, and never in the Trash', async () => {
    const { start, finished, found } = await searching();
    const shown = start({ showHidden: true });
    await finished(shown);
    expect(found(shown)).toContain(path.join(site, '.git', 'index'));
    // from the account's own folder the walk meets the Trash and leaves it out
    const home = start({ folder: sshd.home, showHidden: true });
    const fromHome = await finished(home);
    expect(fromHome.trash).toBe(true);
    expect(remoteSearchNotes(fromHome)).toContain(
      'The Trash of your account on the server is not searched.',
    );
    expect(found(home).some((file) => file.includes('.viewer-trash'))).toBe(false);
    expect(found(home)).toContain(path.join(site, 'index.html'));
  }, 60_000);

  it('stops at a bound it is given and says which', async () => {
    const { start, finished, matches } = await searching({ items: 5, foldersAtOnce: 1 });
    const id = start({ query: 'index OR kind:folder' });
    const last = await finished(id);
    expect(last.stopped).toEqual({ bound: 'items', value: 5 });
    expect(last.visited).toBe(5);
    expect(remoteSearchState(last)).toBe('Stopped after 5 items.');
    expect(remoteSearchNotes(last)).toContain('Stopped after 5 items.');
    expect(matches(id).length).toBeLessThanOrEqual(5);
  }, 60_000);

  it('stops when the person cancels it, and holds the connection no longer', async () => {
    let stopping = '';
    // the person cancels once the first matches show
    const { start, finished, found, search } = await searching(undefined, (batch) => {
      if (batch.id === stopping && !batch.done && batch.entries.length)
        search.stop(loopbackOwner, stopping);
    });
    stopping = start({ folder: large });
    const last = await finished(stopping);
    expect(last.done).toBe(true);
    expect(last.error).toBeUndefined();
    expect(last.stopped).toBeUndefined();
    expect(found(stopping).length).toBeGreaterThan(0);
    expect(found(stopping).length).toBeLessThan(manyFolders);
    expect(search.running).toEqual([]);
    // the same search left to run finds them all
    const whole = start({ folder: large });
    await finished(whole);
    expect(found(whole)).toHaveLength(manyFolders);
  }, 60_000);

  it('ends on Disconnect, saying to connect first', async () => {
    let running = '';
    let disconnecting: Promise<void> | undefined;
    // Disconnect while the walk is under way
    const { start, finished, found, search } = await searching(undefined, (batch, connection) => {
      if (batch.id === running && !batch.done)
        disconnecting ??= connection.remote.disconnect(connection.id);
    });
    running = start({ folder: large });
    const last = await finished(running);
    await disconnecting;
    expect(disconnecting).toBeDefined();
    expect(last.error).toBe('Connect to this server first.');
    expect(remoteSearchState(last)).toBe('Connect to this server first.');
    expect(found(running).length).toBeLessThan(manyFolders);
    expect(search.running).toEqual([]);
  }, 60_000);
});

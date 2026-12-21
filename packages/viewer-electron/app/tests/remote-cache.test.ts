/**
 * The private cache of server file copies (ADR 0023, package 6; AGENTS.md, 2026-12-21): a folder of
 * Viewer's that is checked at every use and never repaired, copies under random names made from one
 * version of their file, and one function that unlinks a copy, and only a copy. The suite runs with
 * removal blocked: a removal the cache would make reaches the guard, which proves its checks passed,
 * and the file stays.
 */
import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import {
  chmod,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyExtension, copyExtensions } from '../src/domain/remote/copies';
import { asAgent } from '../src/desktop/operations/actor';
import { compressedFormats, packedFormats, tarVariants } from '../src/domain/files/containers';
import {
  CacheFolder,
  RemoteCache,
  cacheFolderName,
  isCopyName,
  unlinkCopy,
} from '../src/desktop/remote/cache';
import type { RemoteCacheOptions } from '../src/desktop/remote/cache';
import type { RemoteConnections } from '../src/desktop/remote/connections';
import type { FakeSFTPServer } from './support/fake-sftp-server';
import { sftpFixture } from './support/sftp-fixture';
import { performOn } from './support/sftp-perform';
import { removalBlocked } from './support/preservation';
import { temporaryRoot } from '../tools/temporary';

vi.mock('electron', () => ({ utilityProcess: { fork: vi.fn() }, shell: {} }));

const servers: FakeSFTPServer[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  // stopping also checks that no removal, replacement or truncation packet was ever sent
  for (const fake of servers.splice(0)) fake.stop();
});

/** Bytes that say where they are: each one is its offset's lowest byte. */
const pattern = (start: number, length: number) =>
  Buffer.from(Array.from({ length }, (_, index) => (start + index) & 0xff));

/** A server holding `files`, by path and size, each of bytes that say where they are. */
async function serverWith(files: Record<string, number>) {
  const { client, server: fake } = sftpFixture();
  servers.push(fake);
  await client.connect();
  fake.directory('/srv');
  for (const [name, size] of Object.entries(files)) fake.file(name, pattern(0, size));
  const performed = performOn(client);
  /** A copy of the file at `file`, of the version it has now. */
  const at = (file: string, extension?: string) => ({
    connectionID: 'server01',
    path: file,
    size: Number(fake.nodes.get(file)!.size),
    mtime: fake.nodes.get(file)!.attrs.mtime!,
    ...(extension ? { extension } : {}),
  });
  return { fake, performed, at, remote: { perform: performed.perform } };
}

/** What the cache tried to unlink, and why it did not, by name. */
function unlinks() {
  const heard: { name: string; code?: string }[] = [];
  return {
    heard,
    unlinked: (name: string, error?: unknown) =>
      heard.push({ name, ...(error ? { code: (error as { code?: string }).code } : {}) }),
  };
}

async function cacheIn(
  remote: RemoteCacheOptions['remote'],
  options: Partial<RemoteCacheOptions> = {},
) {
  const data = await temporaryRoot('viewer-remote-cache-');
  const folder = path.join(data, cacheFolderName);
  const quarantine = vi.fn();
  const record = unlinks();
  const cache = new RemoteCache({
    folder,
    remote,
    quarantine,
    freeBytes: async () => 1e12,
    unlinked: record.unlinked,
    ...options,
  });
  return { cache, folder, data, quarantine, heard: record.heard };
}

/** The code an unlink of a file that passed every check ends with: the guard's, or none. */
const passed = () =>
  process.env.VIEWER_TEST_NO_REMOVAL === '1' ? 'TEST_REMOVAL_BLOCKED' : undefined;

describe('the cache folder', () => {
  it('is made private, and holds copies of mode 0600 under random names only', async () => {
    const { at, remote } = await serverWith({ '/srv/backup.tar.gz': 300_000 });
    const { cache, folder, quarantine } = await cacheIn(remote);
    const copy = await cache.copy(at('/srv/backup.tar.gz', 'tar.gz'), new AbortController().signal);
    expect((await stat(folder)).mode & 0o777).toBe(0o700);
    const name = path.basename(copy.file);
    expect(name).toMatch(/^[0-9a-f]{32}\.tar\.gz$/);
    expect(copy.file).not.toContain('backup');
    expect(copy.file).not.toContain('srv');
    expect(path.dirname(copy.file)).toBe(path.join(await realFolder(folder)));
    expect((await lstat(copy.file)).mode & 0o777).toBe(0o600);
    expect(await readFile(copy.file)).toEqual(pattern(0, 300_000));
    expect(quarantine).toHaveBeenCalledExactlyOnceWith(copy.file);
    copy.release();
  });

  it('keeps an extension only from its fixed list', () => {
    expect(copyExtension('backup.tar.gz')).toBe('tar.gz');
    expect(copyExtension('notes.txt.gz')).toBe('gz');
    expect(copyExtension('Photos.7Z')).toBe('7z');
    for (const name of ['report.docx', 'data.sqlite', 'shot.heic', 'notes.txt', 'run.sh', '.gz'])
      expect(copyExtension(name), name).toBeUndefined();
    // the formats the archive readers know by name are all kept, and nothing else
    for (const format of [...packedFormats, ...tarVariants, ...compressedFormats, 'tar', 'tgz'])
      expect(copyExtensions).toContain(format);
    expect(isCopyName('0123456789abcdef0123456789abcdef')).toBe(true);
    expect(isCopyName('0123456789abcdef0123456789abcdef.tar.gz')).toBe(true);
    for (const name of [
      '0123456789abcdef0123456789abcdef.sh',
      '0123456789ABCDEF0123456789abcdef',
      '0123456789abcdef0123456789abcde',
      'notes.txt',
      '../0123456789abcdef0123456789abcdef',
    ])
      expect(isCopyName(name), name).toBe(false);
  });

  it('refuses a link in the folder’s place, and follows it nowhere', async () => {
    const { at, remote, performed } = await serverWith({ '/srv/a.zip': 1000 });
    const { cache, folder, data } = await cacheIn(remote);
    const elsewhere = path.join(data, 'elsewhere');
    await mkdir(elsewhere, { mode: 0o700 });
    await symlink(elsewhere, folder);
    await expect(cache.copy(at('/srv/a.zip'), new AbortController().signal)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_CACHE_FOLDER',
    });
    expect(await readdir(elsewhere)).toEqual([]);
    expect((await lstat(folder)).isSymbolicLink()).toBe(true);
    expect(performed.requests).toEqual([]);
  });

  it('refuses a folder open to others, and leaves its mode as it is', async () => {
    const { at, remote } = await serverWith({ '/srv/a.zip': 1000 });
    const { cache, folder } = await cacheIn(remote);
    await mkdir(folder, { mode: 0o700 });
    await chmod(folder, 0o755);
    await expect(cache.copy(at('/srv/a.zip'), new AbortController().signal)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_CACHE_FOLDER',
      message: expect.stringContaining('Move the folder “server-preview-copies”'),
    });
    expect((await stat(folder)).mode & 0o777).toBe(0o755);
    expect(await readdir(folder)).toEqual([]);
  });

  it('refuses another account’s folder, and a file in the folder’s place', async () => {
    const { at, remote } = await serverWith({ '/srv/a.zip': 1000 });
    const other = await cacheIn(remote);
    await mkdir(other.folder, { mode: 0o700 });
    const uid = process.getuid!();
    vi.spyOn(process, 'getuid').mockReturnValue(uid + 1);
    await expect(
      other.cache.copy(at('/srv/a.zip'), new AbortController().signal),
    ).rejects.toMatchObject({ code: 'VIEWER_REMOTE_CACHE_FOLDER' });
    vi.restoreAllMocks();
    const file = await cacheIn(remote);
    await writeFile(file.folder, 'not a folder', { mode: 0o600 });
    await expect(
      file.cache.copy(at('/srv/a.zip'), new AbortController().signal),
    ).rejects.toMatchObject({ code: 'VIEWER_REMOTE_CACHE_FOLDER' });
    expect(await readFile(file.folder, 'utf8')).toBe('not a folder');
  });
});

/** The folder's path with its parents' links resolved, as the cache names it. */
async function realFolder(folder: string) {
  const { realpath } = await import('node:fs/promises');
  return path.join(await realpath(path.dirname(folder)), path.basename(folder));
}

describe('the one unlink', () => {
  it('leaves a link, a folder and another name planted in the folder, and follows none', async () => {
    const { remote } = await serverWith({});
    const { cache, folder, data, heard } = await cacheIn(remote);
    await mkdir(folder, { mode: 0o700 });
    const outside = path.join(data, 'outside.zip');
    await writeFile(outside, 'the person’s own file');
    const link = path.join(folder, 'a'.repeat(32) + '.tar');
    await symlink(outside, link);
    const nested = path.join(folder, 'b'.repeat(32));
    await mkdir(nested);
    await writeFile(path.join(nested, 'inside.txt'), 'kept');
    const other = path.join(folder, 'notes.txt');
    await writeFile(other, 'kept');
    const folderLink = path.join(folder, 'c'.repeat(32));
    await symlink(data, folderLink);
    const verified = new CacheFolder(folder);
    for (const name of [path.basename(link), path.basename(nested), path.basename(folderLink)])
      await expect(unlinkCopy(verified, name)).rejects.toMatchObject({
        code: 'VIEWER_REMOTE_CACHE_KEPT',
      });
    await expect(unlinkCopy(verified, 'notes.txt')).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_CACHE_KEPT',
    });
    await expect(unlinkCopy(verified, '../outside.zip')).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_CACHE_KEPT',
    });
    await cache.sweep();
    expect(heard).toEqual([
      { name: path.basename(link), code: 'VIEWER_REMOTE_CACHE_KEPT' },
      { name: path.basename(nested), code: 'VIEWER_REMOTE_CACHE_KEPT' },
      { name: path.basename(folderLink), code: 'VIEWER_REMOTE_CACHE_KEPT' },
    ]);
    expect((await readdir(folder)).sort()).toEqual(
      [path.basename(link), path.basename(nested), path.basename(folderLink), 'notes.txt'].sort(),
    );
    expect(await readFile(outside, 'utf8')).toBe('the person’s own file');
    expect(await readFile(path.join(nested, 'inside.txt'), 'utf8')).toBe('kept');
  });

  it('keeps a copy swapped for another file after it was made', async () => {
    const { at, remote } = await serverWith({ '/srv/a.zip': 2000 });
    const { cache, folder, data, heard } = await cacheIn(remote);
    const copy = await cache.copy(at('/srv/a.zip'), new AbortController().signal);
    const name = path.basename(copy.file);
    // another file of the same name takes the copy's place
    await rename(copy.file, path.join(data, 'moved-away'));
    await writeFile(path.join(folder, name), 'not the copy', { mode: 0o600 });
    copy.release();
    await cache.quiesce('server01');
    expect(heard).toEqual([{ name, code: 'VIEWER_REMOTE_CACHE_KEPT' }]);
    expect(await readFile(path.join(folder, name), 'utf8')).toBe('not the copy');
  });

  it('reaches the removal guard for a copy of its own, and only then', async () => {
    const { at, remote } = await serverWith({ '/srv/a.zip': 2000 });
    const { cache, heard } = await cacheIn(remote);
    const copy = await cache.copy(at('/srv/a.zip'), new AbortController().signal);
    copy.release();
    await cache.quiesce('server01');
    expect(heard).toEqual([
      { name: path.basename(copy.file), ...(passed() ? { code: passed() } : {}) },
    ]);
    const retained = removalBlocked('server preview copy unlink', [copy.file]);
    expect(await exists(copy.file)).toBe(retained);
  });
});

const exists = (file: string) =>
  lstat(file).then(
    () => true,
    () => false,
  );

describe('an agent', () => {
  it('makes no unlink of a copy, even of one of the cache’s own', async () => {
    const { at, remote } = await serverWith({ '/srv/a.zip': 2000 });
    const { cache, folder } = await cacheIn(remote);
    const copy = await cache.copy(at('/srv/a.zip'), new AbortController().signal);
    await expect(
      asAgent(() => unlinkCopy(new CacheFolder(folder), path.basename(copy.file))),
    ).rejects.toMatchObject({ code: 'AGENT_REMOVAL_BLOCKED' });
    expect(await exists(copy.file)).toBe(true);
    copy.release();
  });
});

describe('limits and eviction', () => {
  it('refuses a file over the per-file limit before reading any of it', async () => {
    const { at, remote, performed } = await serverWith({ '/srv/big.zip': 5000 });
    const { cache } = await cacheIn(remote, { fileBytes: 4000 });
    await expect(
      cache.copy(at('/srv/big.zip'), new AbortController().signal),
    ).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_TOO_LARGE',
      message: 'Viewer previews files up to 4 KB from a server. This one is 5 KB.',
    });
    expect(performed.requests).toEqual([]);
  });

  it('refuses when this Mac’s disk has too little room, before reading', async () => {
    const { at, remote, performed } = await serverWith({ '/srv/a.zip': 5000 });
    const { cache } = await cacheIn(remote, { freeBytes: async () => 6000, spareBytes: 2000 });
    await expect(cache.copy(at('/srv/a.zip'), new AbortController().signal)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_NO_ROOM',
    });
    expect(performed.requests).toEqual([]);
  });

  it('evicts the least recently used copy no preview holds, and never a held one', async () => {
    const { at, remote } = await serverWith({
      '/srv/a.zip': 1000,
      '/srv/b.zip': 1000,
      '/srv/c.zip': 1000,
      '/srv/d.zip': 1000,
    });
    const { cache, heard } = await cacheIn(remote, { totalBytes: 3000 });
    const signal = new AbortController().signal;
    const a = await cache.copy(at('/srv/a.zip'), signal);
    const b = await cache.copy(at('/srv/b.zip'), signal);
    const c = await cache.copy(at('/srv/c.zip'), signal);
    a.release();
    b.release();
    // a is used again: b is now the least recently used
    const again = await cache.copy(at('/srv/a.zip'), signal);
    expect(again.file).toBe(a.file);
    again.release();
    const d = await cache.copy(at('/srv/d.zip'), signal);
    expect(heard).toEqual([
      { name: path.basename(b.file), ...(passed() ? { code: passed() } : {}) },
    ]);
    expect(cache.names).toEqual(
      [a, c, d]
        .map((copy) => path.basename(copy.file))
        .sort((x, y) => cache.names.indexOf(x) - cache.names.indexOf(y)),
    );
    expect(cache.names).not.toContain(path.basename(b.file));
    // c and d are held, a is not: a goes, and then there is no room for one more
    const e = cache.copy(at('/srv/b.zip'), signal);
    await expect(e).resolves.toMatchObject({ size: 1000 });
    expect(heard.map((item) => item.name)).toEqual([path.basename(b.file), path.basename(a.file)]);
    await expect(cache.copy(at('/srv/a.zip'), signal)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_CACHE_FULL',
      message: expect.stringContaining('Close one of them, then try again.'),
    });
    expect(await exists(c.file)).toBe(true);
    expect(await exists(d.file)).toBe(true);
    c.release();
    d.release();
  });

  it('copies at most two files at once', async () => {
    const { at, performed } = await serverWith({
      '/srv/a.zip': 1000,
      '/srv/b.zip': 1000,
      '/srv/c.zip': 1000,
    });
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    let active = 0;
    let most = 0;
    const remote = {
      perform: (async (...args) => {
        if (args[2].type !== 'read') return performed.perform(...args);
        most = Math.max(most, ++active);
        try {
          await gate;
          return await performed.perform(...args);
        } finally {
          active--;
        }
      }) as RemoteConnections['perform'],
    };
    const { cache } = await cacheIn(remote, { copies: 2 });
    const signal = new AbortController().signal;
    const copies = ['/srv/a.zip', '/srv/b.zip', '/srv/c.zip'].map((file) =>
      cache.copy(at(file), signal),
    );
    await vi.waitFor(() => expect(active).toBe(2));
    open();
    for (const copy of await Promise.all(copies)) copy.release();
    expect(most).toBe(2);
  });
});

describe('a copy being made', () => {
  it('ends with the changed message when its file changes, and its part is unlinked', async () => {
    const { at, remote, fake, performed } = await serverWith({ '/srv/a.zip': 3 * 1024 * 1024 });
    const node = fake.nodes.get('/srv/a.zip')!;
    const mtime = node.attrs.mtime!;
    let reads = 0;
    performed.before = (sent) => {
      // the file is written to after its first part was copied
      if (sent.type === 'read' && ++reads === 2) node.attrs.mtime = mtime + 7;
    };
    const { cache, folder, heard } = await cacheIn(remote, { chunkBytes: 1024 * 1024 });
    const progress = vi.fn();
    await expect(
      cache.copy(at('/srv/a.zip'), new AbortController().signal, progress),
    ).rejects.toMatchObject({ code: 'VIEWER_REMOTE_CHANGED' });
    expect(progress).toHaveBeenCalledWith(1024 * 1024, 3 * 1024 * 1024);
    const [part] = await readdir(folder);
    expect(heard).toEqual([{ name: part, ...(passed() ? { code: passed() } : {}) }]);
    expect(cache.names).toEqual([]);
    expect(cache.usedBytes).toBe(0);
  });

  it('stops when the plane stops waiting, and its part is unlinked', async () => {
    const { at, remote, performed } = await serverWith({ '/srv/a.zip': 3 * 1024 * 1024 });
    const { cache, heard } = await cacheIn(remote, { chunkBytes: 1024 * 1024 });
    const plane = new AbortController();
    performed.before = (sent) => {
      if (sent.type === 'read' && sent.offset > 0n) plane.abort(new Error('Preview closed.'));
    };
    await expect(cache.copy(at('/srv/a.zip'), plane.signal)).rejects.toThrow('Preview closed.');
    await vi.waitFor(() => expect(heard).toHaveLength(1));
    expect(heard[0]).toEqual({
      name: expect.stringMatching(/^[0-9a-f]{32}$/),
      ...(passed() ? { code: passed() } : {}),
    });
    expect(cache.usedBytes).toBe(0);
  });

  it('keeps copying for a second plane when the first stops waiting', async () => {
    const { at, remote, performed } = await serverWith({ '/srv/a.zip': 3 * 1024 * 1024 });
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    performed.before = async (sent) => {
      if (sent.type === 'read') await gate;
    };
    const { cache } = await cacheIn(remote, { chunkBytes: 1024 * 1024 });
    const first = new AbortController();
    const one = cache.copy(at('/srv/a.zip'), first.signal);
    const two = cache.copy(at('/srv/a.zip'), new AbortController().signal);
    first.abort(new Error('Preview closed.'));
    await expect(one).rejects.toThrow('Preview closed.');
    open();
    const copy = await two;
    expect((await stat(copy.file)).size).toBe(3 * 1024 * 1024);
    copy.release();
  });

  it('stops at Disconnect; a held copy goes when its preview lets it go', async () => {
    const { at, remote, performed } = await serverWith({
      '/srv/a.zip': 1000,
      '/srv/b.zip': 3 * 1024 * 1024,
    });
    const { cache, heard } = await cacheIn(remote, { chunkBytes: 1024 * 1024 });
    const signal = new AbortController().signal;
    const held = await cache.copy(at('/srv/a.zip'), signal);
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    performed.before = async (sent) => {
      if (sent.type === 'read' && sent.path === '/srv/b.zip') await gate;
    };
    const making = cache.copy(at('/srv/b.zip'), signal);
    await vi.waitFor(() =>
      expect(
        performed.requests.some((sent) => sent.type === 'read' && sent.path === '/srv/b.zip'),
      ).toBe(true),
    );
    const disconnect = cache.quiesce('server01');
    open();
    await disconnect;
    await expect(making).rejects.toMatchObject({ code: 'VIEWER_REMOTE_DISCONNECTED' });
    // the part being made went; the held copy stays until its preview lets go
    expect(heard).toHaveLength(1);
    expect(heard[0]!.name).not.toBe(path.basename(held.file));
    expect(await exists(held.file)).toBe(true);
    held.release();
    await vi.waitFor(() => expect(heard).toHaveLength(2));
    expect(heard[1]).toEqual({
      name: path.basename(held.file),
      ...(passed() ? { code: passed() } : {}),
    });
  });

  it('copies another server’s file at Disconnect of one', async () => {
    const { at, remote } = await serverWith({ '/srv/a.zip': 1000 });
    const { cache, heard } = await cacheIn(remote);
    const copy = await cache.copy(at('/srv/a.zip'), new AbortController().signal);
    copy.release();
    await cache.quiesce('server02');
    expect(heard).toEqual([]);
    expect(cache.names).toEqual([path.basename(copy.file)]);
  });
});

describe('the session’s end', () => {
  it('unlinks every copy at Quit, one at a time, within its budget', async () => {
    const { at, remote, performed } = await serverWith({
      '/srv/a.zip': 1000,
      '/srv/b.zip': 1000,
      '/srv/c.zip': 3 * 1024 * 1024,
    });
    const { cache, heard } = await cacheIn(remote, { chunkBytes: 1024 * 1024 });
    const signal = new AbortController().signal;
    const a = await cache.copy(at('/srv/a.zip'), signal);
    const b = await cache.copy(at('/srv/b.zip'), signal);
    a.release();
    performed.before = async (sent) => {
      // a server that never answers: Quit does not wait for it past its budget
      if (sent.type === 'read' && sent.path === '/srv/c.zip')
        await new Promise((resolve) => setTimeout(resolve, 5000));
    };
    const making = cache.copy(at('/srv/c.zip'), signal);
    making.catch(() => {});
    await vi.waitFor(() =>
      expect(
        performed.requests.some((sent) => sent.type === 'read' && sent.path === '/srv/c.zip'),
      ).toBe(true),
    );
    const started = Date.now();
    await cache.close(300);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(heard.map((item) => item.name)).toEqual(
      expect.arrayContaining([path.basename(a.file), path.basename(b.file)]),
    );
    for (const item of heard.filter((item) => item.name !== path.basename(a.file)))
      if (item.name === path.basename(b.file))
        expect(item).toEqual({ name: item.name, ...(passed() ? { code: passed() } : {}) });
    await expect(cache.copy(at('/srv/a.zip'), signal)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DISCONNECTED',
    });
    b.release();
  });

  it('unlinks at the next start what a session that ended abruptly left, and nothing else', async () => {
    const { remote } = await serverWith({});
    const { cache, folder, heard } = await cacheIn(remote);
    await mkdir(folder, { mode: 0o700 });
    const left = ['d'.repeat(32), 'e'.repeat(32) + '.tar.gz'];
    for (const name of left) await writeFile(path.join(folder, name), 'left', { mode: 0o600 });
    const named = path.join(folder, 'Report.pdf');
    await writeFile(named, 'kept');
    await cache.sweep();
    expect(heard).toEqual(left.map((name) => ({ name, ...(passed() ? { code: passed() } : {}) })));
    const retained = removalBlocked(
      'server preview copies left by an abrupt end',
      left.map((name) => path.join(folder, name)),
    );
    expect((await readdir(folder)).sort()).toEqual(
      (retained ? [...left, 'Report.pdf'] : ['Report.pdf']).sort(),
    );
  });

  it('sweeps nothing in a folder it refuses, and nothing when there is none', async () => {
    const { remote } = await serverWith({});
    const missing = await cacheIn(remote);
    await missing.cache.sweep();
    expect(missing.heard).toEqual([]);
    expect(await exists(missing.folder)).toBe(false);
    const open = await cacheIn(remote);
    await mkdir(open.folder, { mode: 0o700 });
    await chmod(open.folder, 0o777);
    await writeFile(path.join(open.folder, 'f'.repeat(32)), 'left');
    await open.cache.sweep();
    expect(open.heard).toEqual([]);
    expect(await readdir(open.folder)).toEqual(['f'.repeat(32)]);
  });
});

describe('what leaves the desktop', () => {
  it('puts the folder’s path, and a copy’s, in plain words', async () => {
    const { at, remote } = await serverWith({ '/srv/a.zip': 1000 });
    const { cache, folder } = await cacheIn(remote);
    const copy = await cache.copy(at('/srv/a.zip'), new AbortController().signal);
    const said = cache.withoutPaths(
      `ENOENT: no such file or directory, open '${copy.file}' (in ${folder})`,
    );
    expect(said).toBe(
      "ENOENT: no such file or directory, open 'a copy of a server file' (in a copy of a server file)",
    );
    copy.release();
  });

  it.runIf(process.platform === 'darwin')(
    'marks a copy as downloaded, as macOS reads it back',
    async () => {
      const { macFiles } = await import('../src/desktop/native/macos-files');
      const { at, remote } = await serverWith({ '/srv/a.zip': 1000 });
      const { cache } = await cacheIn(remote, {
        quarantine: (file) => macFiles().quarantineAttachment(file),
      });
      const copy = await cache.copy(at('/srv/a.zip'), new AbortController().signal);
      const mark = execFileSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', copy.file], {
        encoding: 'utf8',
      });
      expect(mark).toMatch(/;Viewer;/);
      // never executable, and not opened by anything but its reader
      const handle = await open(copy.file, constants.O_RDONLY);
      expect((await handle.stat()).mode & 0o111).toBe(0);
      await handle.close();
      copy.release();
    },
  );
});

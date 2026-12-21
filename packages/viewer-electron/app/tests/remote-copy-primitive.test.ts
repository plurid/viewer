/**
 * The worker's requests that make an item on a server (ADR 0023, package 8): a copy of a regular
 * file under a name nothing has, a link, and a folder's permissions and times once what it holds is
 * made. None replaces, truncates or removes anything: the fake server fails the test that sends
 * such a packet.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { remotePrimitive } from '../src/desktop/remote/primitives';
import type { RemotePrimitive } from '../src/desktop/remote/session';
import type { SFTPClient } from '../src/desktop/remote/sftp/client';
import { sftpExtensions } from '../src/desktop/remote/sftp/codec';
import type { FakeSFTPOptions, FakeSFTPServer } from './support/fake-sftp-server';
import { sftpFixture } from './support/sftp-fixture';

const servers: FakeSFTPServer[] = [];
afterEach(() => {
  // stopping also checks that no removal, replacement or truncation packet was ever sent
  for (const server of servers.splice(0)) server.stop();
});

/** Every extension of the fake server but the one that copies bytes on the server itself. */
const withoutServerCopy = new Map(
  Object.entries(sftpExtensions)
    .filter(([key]) => key !== 'copyData')
    .map(([key, name]) => [name, Buffer.from(key === 'statvfs' ? '2' : '1')] as const),
);

async function connected(options: FakeSFTPOptions = {}) {
  const { client, server } = sftpFixture(options);
  servers.push(server);
  await client.connect();
  server.directory('/home');
  return { client, server };
}

const run = (
  client: SFTPClient,
  request: RemotePrimitive,
  signal = new AbortController().signal,
  progress?: (bytes: number) => void,
) => remotePrimitive(request)(client, signal, progress);

const sent = (server: FakeSFTPServer, kind: string) =>
  server.packets.filter((packet) => packet.request?.kind === kind).length;

/** Bytes that differ from block to block, so a block written to the wrong place is seen. */
const pattern = (length: number) => Buffer.from(Array.from({ length }, (_, index) => index % 251));

describe('copying a file of a server into a new file there', () => {
  it('has the server copy the bytes itself, and keeps the permissions and the times', async () => {
    const { client, server } = await connected();
    const bytes = pattern(300_000);
    const original = server.file('/home/report.pdf', bytes, 0o100640);
    original.attrs.mtime = 1_650_000_000;
    original.attrs.atime = 1_660_000_000;

    const reply = await run(client, {
      type: 'copy',
      path: '/home/report.pdf',
      to: '/home/.staged',
    });

    expect(reply).toEqual({ type: 'copy', bytes: 300_000n, server: true });
    expect(server.bytes('/home/.staged').equals(bytes)).toBe(true);
    expect(server.nodes.get('/home/.staged')!.attrs).toMatchObject({
      permissions: 0o100640,
      mtime: 1_650_000_000,
      atime: 1_660_000_000,
    });
    // not one byte of the file crossed the connection
    expect(sent(server, 'copyData')).toBeGreaterThan(0);
    expect(sent(server, 'read')).toBe(0);
    expect(sent(server, 'write')).toBe(0);
    // flushed before it was given the permissions others read it with
    expect(server.fsyncs).toEqual(['/home/.staged']);
    expect(server.handles.size).toBe(0);
    expect(server.bytes('/home/report.pdf').equals(bytes)).toBe(true);
  });

  it('reads and writes the bytes back when the server does not copy them itself', async () => {
    const { client, server } = await connected({ extensions: withoutServerCopy });
    const bytes = pattern(700_000);
    server.file('/home/video.mov', bytes, 0o100600).attrs.mtime = 1_650_000_000;
    const heard: number[] = [];

    const reply = await run(
      client,
      { type: 'copy', path: '/home/video.mov', to: '/home/.staged' },
      undefined,
      (done) => heard.push(done),
    );

    expect(reply).toEqual({ type: 'copy', bytes: 700_000n, server: false });
    expect(server.bytes('/home/.staged').equals(bytes)).toBe(true);
    expect(server.nodes.get('/home/.staged')!.attrs).toMatchObject({
      permissions: 0o100600,
      mtime: 1_650_000_000,
    });
    expect(sent(server, 'copyData')).toBe(0);
    expect(sent(server, 'write')).toBeGreaterThan(1);
    // the bytes so far, rising to the whole file
    expect(heard.length).toBeGreaterThan(1);
    expect(heard).toEqual([...heard].sort((a, b) => a - b));
    expect(heard.at(-1)).toBe(700_000);
    expect(server.handles.size).toBe(0);
  });

  it('says how far a copy made by the server has come', async () => {
    const { client, server } = await connected();
    server.file('/home/disk.img', pattern(100_000));
    const heard: number[] = [];
    await run(
      client,
      { type: 'copy', path: '/home/disk.img', to: '/home/.staged' },
      undefined,
      (done) => heard.push(done),
    );
    expect(heard).toEqual([100_000]);
  });

  it('makes an empty file from an empty one', async () => {
    const { client, server } = await connected();
    server.file('/home/empty.txt');
    const reply = await run(client, { type: 'copy', path: '/home/empty.txt', to: '/home/.staged' });
    expect(reply).toEqual({ type: 'copy', bytes: 0n, server: false });
    expect(server.nodes.get('/home/.staged')!.size).toBe(0);
    expect(sent(server, 'copyData')).toBe(0);
    expect(sent(server, 'write')).toBe(0);
  });

  it('never writes into an item that is already there', async () => {
    const { client, server } = await connected();
    server.file('/home/report.pdf', Buffer.from('new'));
    server.file('/home/taken.pdf', Buffer.from('kept as it was'));
    await expect(
      run(client, { type: 'copy', path: '/home/report.pdf', to: '/home/taken.pdf' }),
    ).rejects.toThrow();
    expect(server.bytes('/home/taken.pdf').toString()).toBe('kept as it was');
    expect(sent(server, 'copyData') + sent(server, 'write')).toBe(0);
    expect(server.handles.size).toBe(0);
  });

  it('copies a regular file only: not a folder, not what a link points to', async () => {
    const { client, server } = await connected();
    server.directory('/home/photos');
    server.file('/home/report.pdf', Buffer.from('bytes'));
    server.link('/home/latest', '/home/report.pdf');
    server.special('/home/pipe', 'fifo');
    for (const path of ['/home/photos', '/home/latest', '/home/pipe']) {
      await expect(run(client, { type: 'copy', path, to: '/home/.staged' })).rejects.toMatchObject({
        code: 'VIEWER_REMOTE_NOT_FILE',
      });
    }
    expect(server.nodes.has('/home/.staged')).toBe(false);
    // nothing was opened: a pipe would have held the whole channel
    expect(sent(server, 'open')).toBe(0);
  });

  it('refuses unsafe paths before the server is asked anything', async () => {
    const { client, server } = await connected();
    const packets = server.packets.length;
    expect(() => remotePrimitive({ type: 'copy', path: '/home/a', to: 'relative' })).toThrow();
    expect(() => remotePrimitive({ type: 'copy', path: '/home/../a', to: '/home/b' })).toThrow();
    expect(server.packets).toHaveLength(packets);
    expect(client.connected).toBe(true);
  });

  it('fails, leaving the part it wrote, when the server runs out of room', async () => {
    const bytes = pattern(400_000);
    for (const extensions of [true, withoutServerCopy] as const) {
      // room for the original and for part of its copy
      const { client, server } = await connected({ extensions, quotaBytes: 600_000 });
      server.file('/home/big.bin', bytes);
      await expect(
        run(client, { type: 'copy', path: '/home/big.bin', to: '/home/.staged' }),
      ).rejects.toThrow();
      const part = server.nodes.get('/home/.staged')!;
      expect(part.size).toBeLessThan(400_000);
      // still the account's alone: the permissions of the original come last
      expect(part.attrs.permissions! & 0o777).toBe(0o600);
      expect(server.fsyncs).toEqual([]);
      expect(server.handles.size).toBe(0);
      expect(server.bytes('/home/big.bin').equals(bytes)).toBe(true);
    }
  });

  it('fails when the original changes while it is copied', async () => {
    const { client, server } = await connected({ extensions: withoutServerCopy });
    const original = server.file('/home/log.txt', pattern(300_000));
    let changed = false;
    server.replyOverride = (reply, request) => {
      // another program writes to the original once the copy is under way
      if (request.kind === 'write' && !changed) {
        changed = true;
        original.attrs.mtime = original.attrs.mtime! + 5;
      }
      return reply;
    };
    await expect(
      run(client, { type: 'copy', path: '/home/log.txt', to: '/home/.staged' }),
    ).rejects.toMatchObject({ code: 'VIEWER_REMOTE_CHANGED' });
    expect(server.fsyncs).toEqual([]);
    expect(server.nodes.get('/home/.staged')!.attrs.permissions! & 0o777).toBe(0o600);
    expect(server.handles.size).toBe(0);
  });

  it('stops when it is cancelled, and closes what it opened', async () => {
    const { client, server } = await connected({ extensions: withoutServerCopy, latencyMs: 2 });
    server.file('/home/video.mov', pattern(900_000));
    const controller = new AbortController();
    const copying = run(
      client,
      { type: 'copy', path: '/home/video.mov', to: '/home/.staged' },
      controller.signal,
      () => controller.abort(),
    );
    await expect(copying).rejects.toMatchObject({ code: 'ABORT_ERR' });
    await expect.poll(() => server.handles.size).toBe(0);
    expect(server.fsyncs).toEqual([]);
  });
});

describe('making a link on a server', () => {
  it('makes a link that points where it is told', async () => {
    const { client, server } = await connected();
    const reply = await run(client, {
      type: 'symlink',
      path: '/home/latest',
      target: '../releases/4.2',
    });
    expect(reply).toEqual({ type: 'done' });
    expect(server.nodes.get('/home/latest')).toMatchObject({
      kind: 'symlink',
      target: '../releases/4.2',
    });
  });

  it('leaves an item that already has the name as it is', async () => {
    const { client, server } = await connected();
    server.file('/home/latest', Buffer.from('a file'));
    await expect(
      run(client, { type: 'symlink', path: '/home/latest', target: '/home/other' }),
    ).rejects.toThrow();
    expect(server.bytes('/home/latest').toString()).toBe('a file');
  });

  it('refuses a link to nowhere, or to a place no server path can name', async () => {
    const { server } = await connected();
    const packets = server.packets.length;
    for (const target of ['', 'a\0b', 'x'.repeat(5000)]) {
      expect(() => remotePrimitive({ type: 'symlink', path: '/home/latest', target })).toThrow(
        'A link needs a place to point to that the server can name.',
      );
    }
    expect(server.packets).toHaveLength(packets);
  });

  it('makes none on a server that does not say how it orders a link’s two paths', async () => {
    const { client, server } = await connected({ extensions: false });
    await expect(
      run(client, { type: 'symlink', path: '/home/latest', target: '/home/other' }),
    ).rejects.toMatchObject({ code: 'ENOTSUP' });
    expect(server.nodes.has('/home/latest')).toBe(false);
  });
});

describe('setting a folder’s permissions and times on a server', () => {
  it('sets them on a folder, once what it holds is made', async () => {
    const { client, server } = await connected();
    server.directory('/home/photos', 0o40700);
    const reply = await run(client, {
      type: 'setstat',
      path: '/home/photos',
      permissions: 0o750,
      times: { atime: 1_660_000_000, mtime: 1_650_000_000 },
    });
    expect(reply).toEqual({ type: 'done' });
    expect(server.nodes.get('/home/photos')!.attrs).toMatchObject({
      permissions: 0o40750,
      atime: 1_660_000_000,
      mtime: 1_650_000_000,
    });
  });

  it('changes nothing but a folder: not a file, and not what a link points to', async () => {
    const { client, server } = await connected();
    server.directory('/home/photos', 0o40700);
    server.link('/home/latest', '/home/photos');
    server.file('/home/notes.txt', Buffer.from('notes'), 0o100600);
    for (const path of ['/home/latest', '/home/notes.txt']) {
      await expect(
        run(client, { type: 'setstat', path, permissions: 0o777 }),
      ).rejects.toMatchObject({ code: 'VIEWER_REMOTE_NOT_FOLDER' });
    }
    expect(server.nodes.get('/home/photos')!.attrs.permissions).toBe(0o40700);
    expect(server.nodes.get('/home/notes.txt')!.attrs.permissions).toBe(0o100600);
    expect(sent(server, 'setstat')).toBe(0);
  });

  it('refuses permissions or times no server keeps before the server is asked anything', async () => {
    const { server } = await connected();
    const packets = server.packets.length;
    for (const request of [
      { permissions: 0o10000 },
      { permissions: -1 },
      { permissions: 0.5 },
      { permissions: 0o755, times: { atime: -1, mtime: 0 } },
      { permissions: 0o755, times: { atime: 0, mtime: 2 ** 32 } },
    ])
      expect(() => remotePrimitive({ type: 'setstat', path: '/home/photos', ...request })).toThrow(
        'A folder’s permissions and times must be ones the server can keep.',
      );
    expect(server.packets).toHaveLength(packets);
  });
});

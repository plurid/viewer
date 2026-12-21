/**
 * Large server files read in the ranges their readers ask for (ADR 0023, package 6): a video's
 * head and what is played, a PDF's pages, and nothing else. Each range is read from the version the
 * file had when its preview opened it, or not at all; nothing of it is written on this Mac.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { remoteLimits } from '../src/domain/remote/limits';
import { createResourceHandlers } from '../src/desktop/ipc/resource-handlers';
import { Resources } from '../src/desktop/previews/resources';
import type { RemoteCaller, RemoteConnections } from '../src/desktop/remote/connections';
import { RemoteFiles } from '../src/desktop/remote/files';
import { remotePrimitive } from '../src/desktop/remote/primitives';
import { RangeReads } from '../src/desktop/remote/ranges';
import type { RemotePrimitive, RemotePrimitiveReply } from '../src/desktop/remote/session';
import type { FakeSFTPServer } from './support/fake-sftp-server';
import { sftpFixture } from './support/sftp-fixture';
import { performOn } from './support/sftp-perform';

vi.mock('electron', () => ({ utilityProcess: { fork: vi.fn() }, shell: {} }));

const server = 'viewer-sftp://server01';
const film = server + '/srv/film.mp4';
const owner = 7;
const servers: FakeSFTPServer[] = [];
afterEach(() => {
  // stopping also checks that no removal, replacement or truncation packet was ever sent
  for (const fake of servers.splice(0)) fake.stop();
});

/** Bytes that say where they are: each one is its offset's lowest byte. */
const pattern = (start: number, length: number) =>
  Buffer.from(Array.from({ length }, (_, index) => (start + index) & 0xff));

/**
 * A server with a file of `size` bytes of which only the first and last `written` are stored, so a
 * 2 GB video costs the test nothing; the rest reads as zeros.
 */
async function serverWith(size: number, name = '/srv/film.mp4', written = 64 * 1024) {
  const { client, server: fake } = sftpFixture();
  servers.push(fake);
  await client.connect();
  fake.directory('/srv');
  const node = fake.file(name);
  // the fake server keeps a file in chunks of 64 KB: only those at its two ends are stored
  const chunk = 64 * 1024;
  const store = (index: number) => node.chunks.set(index, pattern(index * chunk, chunk));
  for (let index = 0; index * chunk < Math.min(written, size); index++) store(index);
  for (let index = Math.floor(Math.max(0, size - written) / chunk); index * chunk < size; index++)
    store(index);
  node.size = size;
  const performed = performOn(client);
  const lanes: string[] = [];
  const remote = {
    perform: ((id, lane, request, signal, thumbnail, progress) => {
      lanes.push(`${lane} ${request.type}`);
      return performed.perform(id, lane, request, signal, thumbnail, progress);
    }) as RemoteConnections['perform'],
  };
  return { fake, client, node, remote, lanes, performed };
}

/** The spans of the file the server was asked to read, joined where they meet. */
function readSpans(fake: FakeSFTPServer): [number, number][] {
  const spans: [number, number][] = [];
  for (const packet of fake.packets) {
    if (packet.request?.kind !== 'read') continue;
    const start = Number(packet.request.offset);
    const end = start + packet.request.length;
    const last = spans.at(-1);
    if (last && last[1] === start) last[1] = end;
    else spans.push([start, end]);
  }
  return spans;
}

const opened = async (files: RemoteFiles, location: string) => {
  const result = await files.open(location);
  if (!('ranges' in result)) throw new Error('The file was read whole.');
  return result;
};

const request = (url: string, range?: string, init: RequestInit = {}) =>
  new Request(url, { ...init, headers: range ? { range } : {} });

describe('a large file read in ranges', () => {
  it('reads a 2 GB video’s head and a place played later, and nothing between', async () => {
    const size = 2_000_000_000;
    const { fake, remote, lanes } = await serverWith(size);
    const files = new RemoteFiles({ remote });
    const resources = new Resources();
    const resource = await resources.grantRemote((signal) => files.open(film, signal), 'r1', owner);
    expect(resource.ranged).toBe(true);
    expect(resource.entry).toMatchObject({ path: film, size });
    // opening it read nothing of it
    expect(readSpans(fake)).toEqual([]);
    const head = await resources.response(request(resource.url, 'bytes=0-1023'));
    expect(head.status).toBe(206);
    expect(head.headers.get('content-range')).toBe(`bytes 0-1023/${size}`);
    expect(head.headers.get('content-length')).toBe('1024');
    expect(head.headers.get('accept-ranges')).toBe('bytes');
    expect(Buffer.from(await head.arrayBuffer())).toEqual(pattern(0, 1024));
    const later = await resources.response(request(resource.url, 'bytes=1999990000-1999999999'));
    expect(later.status).toBe(206);
    expect(Buffer.from(await later.arrayBuffer())).toEqual(pattern(1_999_990_000, 10_000));
    // the server was asked for exactly those bytes, on the transfer lane, each with its version
    expect(readSpans(fake)).toEqual([
      [0, 1024],
      [1_999_990_000, 2_000_000_000],
    ]);
    expect(lanes.filter((lane) => lane.endsWith(' read'))).toEqual([
      'transfer read',
      'transfer read',
    ]);
    expect(fake.handles.size).toBe(0);
    resources.release(resource.id, owner);
  });

  it('reads an open-ended range only as its reader pulls it, and stops when it lets go', async () => {
    const size = 200 * 1024 * 1024;
    const { fake, remote } = await serverWith(size);
    const files = new RemoteFiles({ remote });
    const resources = new Resources();
    const resource = await resources.grantRemote((signal) => files.open(film, signal), 'r1', owner);
    const response = await resources.response(request(resource.url, 'bytes=0-'));
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe(`bytes 0-${size - 1}/${size}`);
    const reader = response.body!.getReader();
    const first = await reader.read();
    expect(first.value?.byteLength).toBe(remoteLimits.previewRangeReadBytes);
    await new Promise((resolve) => setTimeout(resolve, 20));
    // one read's worth, and nothing ahead of the reader
    expect(readSpans(fake)).toEqual([[0, remoteLimits.previewRangeReadBytes]]);
    await reader.cancel();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(readSpans(fake)).toEqual([[0, remoteLimits.previewRangeReadBytes]]);
    expect(fake.handles.size).toBe(0);
    resources.release(resource.id, owner);
  });

  it('answers HEAD without reading, refuses ranges outside the file and other names', async () => {
    const size = 100_000_000;
    const { fake, remote } = await serverWith(size);
    const files = new RemoteFiles({ remote });
    const resources = new Resources();
    const resource = await resources.grantRemote((signal) => files.open(film, signal), 'r1', owner);
    const head = await resources.response(request(resource.url, undefined, { method: 'HEAD' }));
    expect(head.status).toBe(200);
    expect(head.headers.get('content-length')).toBe(String(size));
    const outside = await resources.response(request(resource.url, `bytes=${size}-`));
    expect(outside.status).toBe(416);
    expect(outside.headers.get('content-range')).toBe(`bytes */${size}`);
    const other = resource.url.replace('film.mp4', 'other.mp4');
    expect((await resources.response(request(other, 'bytes=0-9'))).status).toBe(404);
    expect(readSpans(fake)).toEqual([]);
    // it is no file on this Mac, and no reader reads it whole
    await expect(resources.read(resource.id, undefined, owner)).rejects.toThrow(
      'Viewer reads this file only as its preview shows it.',
    );
    await expect(resources.printableFile(resource.id, owner)).rejects.toThrow();
    expect(() => resources.editableFile(resource.id, owner)).toThrow();
    // another window does not read it
    expect((await resources.response(request(resource.url, 'bytes=0-9'))).status).toBe(206);
    await expect(resources.read(resource.id, undefined, owner + 1)).rejects.toThrow();
    resources.release(resource.id, owner);
    expect((await resources.response(request(resource.url, 'bytes=0-9'))).status).toBe(404);
  });

  it('reads whole what is small enough, and keeps a large file no reader reads in ranges out', async () => {
    const small = await serverWith(1000, '/srv/clip.mp4');
    const read = await new RemoteFiles({ remote: small.remote }).open(server + '/srv/clip.mp4');
    expect('data' in read && read.data).toEqual(pattern(0, 1000));
    for (const name of ['/srv/photo.jpg', '/srv/notes.txt', '/srv/backup.zip']) {
      const large = await serverWith(remoteLimits.previewMemoryFileBytes + 1, name);
      await expect(
        new RemoteFiles({ remote: large.remote }).open(server + name),
      ).rejects.toMatchObject({ code: 'VIEWER_REMOTE_TOO_LARGE' });
      expect(readSpans(large.fake)).toEqual([]);
    }
    for (const name of ['/srv/talk.pdf', '/srv/song.mp3', '/srv/film.mov']) {
      const large = await serverWith(remoteLimits.previewMemoryFileBytes + 1, name);
      const result = await new RemoteFiles({ remote: large.remote }).open(server + name);
      expect('ranges' in result, name).toBe(true);
    }
  });
});

describe('a large file that changes while it is shown', () => {
  it('ends the preview when the file changes, and reads none of the new version', async () => {
    const { fake, node, remote } = await serverWith(100_000_000);
    const files = new RemoteFiles({ remote });
    const { ranges } = await opened(files, film);
    const ended = vi.fn();
    ranges.ended(ended);
    expect(await ranges.read(0, 16)).toEqual(pattern(0, 16));
    // someone saves the file on the server: same size, a later time
    node.attrs.mtime = node.attrs.mtime! + 5;
    await expect(ranges.read(16, 16)).rejects.toMatchObject({ code: 'VIEWER_REMOTE_CHANGED' });
    expect(ended).toHaveBeenCalledExactlyOnceWith('VIEWER_REMOTE_CHANGED');
    // the version came back as it was, and still no more is read
    node.attrs.mtime = node.attrs.mtime! - 5;
    const before = fake.packets.length;
    await expect(ranges.read(32, 16)).rejects.toMatchObject({ code: 'VIEWER_REMOTE_CHANGED' });
    expect(fake.packets.length).toBe(before);
    expect(files.rangedFiles).toBe(0);
    expect(fake.handles.size).toBe(0);
  });

  it('throws away a range whose file changed while the server read it', async () => {
    const { fake, node, remote } = await serverWith(100_000_000);
    const files = new RemoteFiles({ remote });
    const resources = new Resources();
    const resource = await resources.grantRemote((signal) => files.open(film, signal), 'r1', owner);
    // the file grows while its bytes are on their way
    fake.afterRequest = (sent) => {
      if (sent.kind === 'read') node.size += 10;
    };
    const response = await resources.response(request(resource.url, 'bytes=0-99'));
    expect(response.status).toBe(206);
    await expect(response.arrayBuffer()).rejects.toThrow();
    fake.afterRequest = undefined;
    // what the reader asks for next is refused at once
    const again = await resources.response(request(resource.url, 'bytes=0-99'));
    await expect(again.arrayBuffer()).rejects.toThrow();
    expect(readSpans(fake)).toEqual([[0, 100]]);
    expect(fake.handles.size).toBe(0);
  });

  it('ends the preview when the file is gone, or cut shorter than it was', async () => {
    const gone = await serverWith(100_000_000);
    const first = await opened(new RemoteFiles({ remote: gone.remote }), film);
    gone.fake.nodes.delete('/srv/film.mp4');
    await expect(first.ranges.read(0, 10)).rejects.toMatchObject({ code: 'ENOENT' });
    const ended = vi.fn();
    first.ranges.ended(ended);
    await Promise.resolve();
    expect(ended).toHaveBeenCalledWith('ENOENT');
    const cut = await serverWith(100_000_000);
    const second = await opened(new RemoteFiles({ remote: cut.remote }), film);
    cut.node.size = 50_000_000;
    await expect(second.ranges.read(60_000_000, 10)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_CHANGED',
    });
  });

  it('refuses a versioned read of another version in the worker’s own steps', async () => {
    const { fake, client } = await serverWith(1000, '/srv/clip.mp4');
    const read = async (version: { size: bigint; mtime?: number }) =>
      remotePrimitive({ type: 'read', path: '/srv/clip.mp4', offset: 0n, length: 10, version })(
        client,
        new AbortController().signal,
      );
    const mtime = fake.nodes.get('/srv/clip.mp4')!.attrs.mtime!;
    expect(await read({ size: 1000n, mtime })).toMatchObject({ bytes: pattern(0, 10) });
    await expect(read({ size: 999n, mtime })).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_CHANGED',
    });
    await expect(read({ size: 1000n, mtime: mtime + 1 })).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_CHANGED',
    });
    await expect(read({ size: -1n, mtime })).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_INVALID_REQUEST',
    });
    expect(fake.handles.size).toBe(0);
  });
});

describe('what stops a large file’s reads', () => {
  it('stops the read under way and closes its server handle when the preview closes', async () => {
    const { fake, remote } = await serverWith(100_000_000);
    const files = new RemoteFiles({ remote });
    const resources = new Resources();
    const resource = await resources.grantRemote((signal) => files.open(film, signal), 'r1', owner);
    fake.afterRequest = (sent) => {
      if (sent.kind === 'read') resources.release(resource.id, owner);
    };
    const response = await resources.response(request(resource.url, 'bytes=0-'));
    await expect(response.arrayBuffer()).rejects.toThrow();
    await expect.poll(() => fake.handles.size).toBe(0);
    expect(files.rangedFiles).toBe(0);
    // what was read stopped at the first range
    expect(readSpans(fake).every(([, end]) => end <= remoteLimits.previewRangeReadBytes)).toBe(
      true,
    );
  });

  it('stops when its server disconnects, and says so to its window', async () => {
    const { fake, remote } = await serverWith(100_000_000);
    const files = new RemoteFiles({ remote });
    const { ranges } = await opened(files, film);
    const ended = vi.fn();
    ranges.ended(ended);
    fake.afterRequest = (sent) => {
      if (sent.kind === 'read') files.quiesce('server01');
    };
    await expect(ranges.read(0, 1024)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DISCONNECTED',
    });
    expect(ended).toHaveBeenCalledExactlyOnceWith('VIEWER_REMOTE_DISCONNECTED');
    await expect.poll(() => fake.handles.size).toBe(0);
    expect(files.rangedFiles).toBe(0);
  });

  it('leaves another server’s files reading when one disconnects', async () => {
    const { remote } = await serverWith(100_000_000);
    const files = new RemoteFiles({ remote });
    const { ranges } = await opened(files, film);
    files.quiesce('server02');
    expect(await ranges.read(0, 4)).toEqual(pattern(0, 4));
    ranges.close();
    expect(files.rangedFiles).toBe(0);
  });
});

describe('memory held by range reads', () => {
  it('holds one read of at most the range size per file, and a few reads for all files', async () => {
    const size = 400 * 1024 * 1024;
    let running = 0;
    let most = 0;
    const lengths: number[] = [];
    const gate: (() => void)[] = [];
    const perform = vi.fn(
      async (_id: string, _lane: string, sent: RemotePrimitive): Promise<RemotePrimitiveReply> => {
        if (sent.type === 'stat') {
          return {
            type: 'stat',
            attributes: { permissions: 0o100644, size: BigInt(size), mtime: 1_700_000_000 },
          };
        }
        if (sent.type !== 'read') throw new Error('Not asked for.');
        lengths.push(sent.length);
        most = Math.max(most, ++running);
        await new Promise<void>((resolve) => gate.push(resolve));
        running--;
        return { type: 'read', bytes: new Uint8Array(sent.length) };
      },
    );
    const remote = { perform } as unknown as Pick<RemoteConnections, 'perform'>;
    const files = new RemoteFiles({ remote, rangeReads: 3 });
    const resources = new Resources();
    const names = ['a.mp4', 'b.mp4', 'c.mp4', 'd.mp4', 'e.mp4'];
    const bodies = await Promise.all(
      names.map(async (name) => {
        const resource = await resources.grantRemote(
          (signal) => files.open(server + '/srv/' + name, signal),
          undefined,
          owner,
        );
        const response = await resources.response(request(resource.url, 'bytes=0-'));
        return response.body!.getReader();
      }),
    );
    // every reader asks at once: three reads run, the others wait their turn
    const reading = bodies.map((reader) => reader.read());
    await vi.waitFor(() => expect(running).toBe(3));
    while (gate.length || running) {
      gate.shift()?.();
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    await Promise.all(reading);
    expect(most).toBe(3);
    expect(lengths).toHaveLength(5);
    expect(lengths.every((length) => length === remoteLimits.previewRangeReadBytes)).toBe(true);
    for (const reader of bodies) await reader.cancel();
    expect(remoteLimits.previewRangeReadBytes * remoteLimits.previewRangeReads).toBe(
      16 * 1024 * 1024,
    );
  });

  it('lets a read that is canceled while it waits leave its place', async () => {
    const reads = new RangeReads(1);
    let release!: () => void;
    const first = reads.run(
      new AbortController().signal,
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    const abort = new AbortController();
    const waiting = reads.run(abort.signal, async () => 'ran');
    const after = reads.run(new AbortController().signal, async () => 'after');
    abort.abort(new Error('closed'));
    await expect(waiting).rejects.toThrow('closed');
    release();
    await first;
    expect(await after).toBe('after');
    expect(reads.running).toBe(0);
  });

  it('counts a large file toward no memory bound, and a small one as before', async () => {
    const { remote } = await serverWith(500_000_000);
    const files = new RemoteFiles({ remote });
    const resources = new Resources();
    const largest = Buffer.alloc(remoteLimits.previewMemoryFileBytes);
    const entry = (name: string) => ({
      path: server + '/srv/' + name,
      name,
      parent: server + '/srv',
      extension: 'bin',
      kind: 'file' as const,
      directory: false,
      size: largest.length,
      modified: 0,
      created: 0,
      hidden: false,
      mime: 'application/octet-stream',
      identity: 'sftp.server01:file:' + name,
    });
    await resources.grantRemote(
      async () => ({ entry: entry('a.bin'), data: largest }),
      undefined,
      owner,
    );
    await resources.grantRemote(
      async () => ({ entry: entry('b.bin'), data: largest }),
      undefined,
      owner,
    );
    // held memory is full, and a file read in ranges still opens
    const ranged = await resources.grantRemote(
      (signal) => files.open(film, signal),
      undefined,
      owner,
    );
    expect(ranged.ranged).toBe(true);
  });
});

describe('the resource route for a large file', () => {
  const person: RemoteCaller = { owner: 10, role: 'viewer', agentDriven: false };
  async function routes(callers: Record<number, RemoteCaller | undefined>) {
    const { fake, node, remote } = await serverWith(100_000_000);
    const files = new RemoteFiles({ remote });
    const open = vi.spyOn(files, 'open');
    const resources = new Resources();
    const remoteEnded = vi.fn();
    const handlers = createResourceHandlers({
      resources,
      remote: { service: files, caller: (id: number) => callers[id] },
      remoteEnded,
      thumbnails: { get: vi.fn() },
      webPreviews: { releaseResource: vi.fn(async () => {}) },
      files: { extract: vi.fn() },
      fileAccess: { require: vi.fn(async () => {}) },
      forgetGitResource: vi.fn(),
      warmOffice: vi.fn(),
    } as unknown as Parameters<typeof createResourceHandlers>[0]);
    return { fake, node, files, open, resources, remoteEnded, handlers, callers };
  }

  it('opens it for the person’s window and tells that window when it ends', async () => {
    const { node, handlers, resources, remoteEnded } = await routes({ 10: person });
    const resource = await handlers.resource([film, 'r1'], 10);
    expect(resource.ranged).toBe(true);
    const part = await resources.response(request(resource.url, 'bytes=0-3'));
    expect(Buffer.from(await part.arrayBuffer())).toEqual(pattern(0, 4));
    node.attrs.mtime = node.attrs.mtime! + 1;
    const after = await resources.response(request(resource.url, 'bytes=4-7'));
    await expect(after.arrayBuffer()).rejects.toThrow();
    expect(remoteEnded).toHaveBeenCalledExactlyOnceWith(10, resource.id, 'VIEWER_REMOTE_CHANGED');
  });

  it('opens nothing for an agent, a window an agent drives, Settings or a closed window', async () => {
    for (const caller of [
      { ...person, role: 'agent' as const },
      { ...person, agentDriven: true },
      { ...person, role: 'settings' as const },
      undefined,
    ]) {
      const { handlers, open, fake } = await routes({ 10: caller });
      await expect(handlers.resource([film, 'r1'], 10)).rejects.toMatchObject({
        code: 'VIEWER_REMOTE_AGENT_REFUSED',
      });
      expect(open).not.toHaveBeenCalled();
      expect(fake.packets.filter((packet) => packet.request?.kind === 'open')).toEqual([]);
    }
  });

  it('lets go of a file opened for a window an agent began to drive meanwhile', async () => {
    const { handlers, open, files, callers, remoteEnded } = await routes({ 10: person });
    open.mockImplementationOnce(async (location, signal) => {
      callers[10] = { ...person, agentDriven: true };
      return RemoteFiles.prototype.open.call(files, location, signal);
    });
    await expect(handlers.resource([film, 'r1'], 10)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_AGENT_REFUSED',
    });
    expect(files.rangedFiles).toBe(0);
    expect(remoteEnded).not.toHaveBeenCalled();
  });
});

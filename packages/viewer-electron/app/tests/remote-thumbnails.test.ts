/**
 * Thumbnails of server pictures (ADR 0023, package 6): a picture of up to 16 MB is read whole as a
 * thumbnail on the browse lane, two at most at a time, made in the image processor from its bytes
 * and kept with the thumbnails of this Mac's files. Nothing of it is written to disk, and a request
 * stops when the window that asked for it lets it go.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { remoteConnection } from '../src/domain/remote/connections';
import { remoteLimits } from '../src/domain/remote/limits';
import { serverThumbnail } from '../src/domain/remote/thumbnails';
import { createResourceHandlers } from '../src/desktop/ipc/resource-handlers';
import { schemas } from '../src/desktop/ipc/schemas';
import { Resources } from '../src/desktop/previews/resources';
import { Thumbnails } from '../src/desktop/previews/thumbnails';
import { RemoteConnections } from '../src/desktop/remote/connections';
import type { RemoteCaller } from '../src/desktop/remote/connections';
import { RemoteFiles } from '../src/desktop/remote/files';
import type { RemotePrimitive, RemotePrimitiveReply } from '../src/desktop/remote/session';
import { RemoteThumbnails, serverThumbnailPlan } from '../src/desktop/remote/thumbnails';
import { temporaryRoot } from '../tools/temporary';
import type { FakeSFTPServer } from './support/fake-sftp-server';
import { buildFakeSSH, fakeSSHExecutable } from './support/remote-transport';
import type { FakeSSHFixture } from './support/remote-transport';
import { sftpFixture } from './support/sftp-fixture';
import { performOn } from './support/sftp-perform';

vi.mock('electron', () => ({
  utilityProcess: { fork: vi.fn() },
  shell: {},
  nativeImage: { createFromBuffer: vi.fn() },
}));

const server = 'viewer-sftp://server01';
const servers: FakeSFTPServer[] = [];
afterEach(() => {
  // stopping also checks that no removal, replacement or truncation packet was ever sent
  for (const fake of servers.splice(0)) fake.stop();
});

/** A decoder that says what it was given, in place of the image processor. */
const decoder = () =>
  vi.fn(async (bytes: Buffer, size: number, _signal: AbortSignal) =>
    Buffer.from(`png ${size} of ${bytes.length} bytes`),
  );
const dataURL = (text: string) => 'data:image/png;base64,' + Buffer.from(text).toString('base64');

async function serverWith(files: Record<string, Buffer | number>) {
  const { client, server: fake } = sftpFixture();
  servers.push(fake);
  await client.connect();
  fake.directory('/srv');
  for (const [name, bytes] of Object.entries(files)) {
    if (typeof bytes === 'number') {
      // as large as that, and stored only as far as it is written: it costs the test nothing
      fake.file(name).size = bytes;
    } else fake.file(name, bytes);
  }
  const performed = performOn(client);
  const calls: string[] = [];
  const remote = {
    perform: ((id, lane, request, signal, thumbnail, progress) => {
      calls.push(`${lane}${thumbnail ? ' thumbnail' : ''} ${request.type}`);
      return performed.perform(id, lane, request, signal, thumbnail, progress);
    }) as RemoteConnections['perform'],
  };
  const decode = decoder();
  const thumbnails = new Thumbnails(undefined, undefined, decode);
  return { fake, remote, calls, decode, thumbnails };
}

const reads = (fake: FakeSFTPServer) =>
  fake.packets.flatMap((packet) =>
    packet.request?.kind === 'read'
      ? [[Number(packet.request.offset), packet.request.length] as const]
      : [],
  );

describe('a server picture’s thumbnail', () => {
  it('is made from the picture’s bytes, read as a thumbnail on the browse lane', async () => {
    const picture = Buffer.from('a picture of a cat'.repeat(100));
    const { fake, remote, calls, decode, thumbnails } = await serverWith({
      '/srv/cat.jpg': picture,
    });
    const made = new RemoteThumbnails({ remote, thumbnails });
    expect(await made.get(server + '/srv/cat.jpg', 256, 7)).toBe(
      dataURL(`png 256 of ${picture.length} bytes`),
    );
    expect(decode).toHaveBeenCalledExactlyOnceWith(picture, 256, expect.any(AbortSignal));
    // every request is a thumbnail's, on the browse lane, so the folder's listing goes first
    expect(calls).toEqual(['browse thumbnail stat', 'browse thumbnail read']);
    expect(reads(fake)).toEqual([[0, picture.length]]);
    expect(fake.handles.size).toBe(0);
    // a second ask is answered from what was made, and reads nothing
    expect(await made.get(server + '/srv/cat.jpg', 256, 7)).toBe(
      dataURL(`png 256 of ${picture.length} bytes`),
    );
    expect(decode).toHaveBeenCalledOnce();
    expect(reads(fake)).toHaveLength(1);
  });

  it('is made again when the picture changed, and is not kept when it changes as it is read', async () => {
    const { fake, remote, decode, thumbnails } = await serverWith({
      '/srv/cat.png': Buffer.from('first version'),
    });
    const made = new RemoteThumbnails({ remote, thumbnails });
    expect(await made.get(server + '/srv/cat.png', 256, 7)).not.toBe('');
    fake.nodes.get('/srv/cat.png')!.attrs.mtime! += 60;
    expect(await made.get(server + '/srv/cat.png', 256, 7)).not.toBe('');
    expect(decode).toHaveBeenCalledTimes(2);
    // saved again, and once more while its bytes are on their way
    fake.nodes.get('/srv/cat.png')!.attrs.mtime! += 60;
    fake.afterRequest = (sent) => {
      if (sent.kind === 'read') fake.nodes.get('/srv/cat.png')!.attrs.mtime! += 60;
    };
    expect(await made.get(server + '/srv/cat.png', 256, 7)).toBe('');
    expect(decode).toHaveBeenCalledTimes(2);
  });

  it('is not made for a picture over 16 MB, a file of another kind or a folder, and reads none of them', async () => {
    const { fake, remote, decode, thumbnails } = await serverWith({
      '/srv/huge.jpg': remoteLimits.thumbnailImageBytes + 1,
      '/srv/notes.txt': Buffer.from('text'),
      '/srv/photo.heic': Buffer.from('heic'),
    });
    fake.directory('/srv/photos.png');
    const made = new RemoteThumbnails({ remote, thumbnails });
    for (const name of ['huge.jpg', 'notes.txt', 'photo.heic', 'photos.png', 'gone.jpg'])
      expect(await made.get(`${server}/srv/${name}`, 256, 7), name).toBe('');
    expect(reads(fake)).toEqual([]);
    expect(decode).not.toHaveBeenCalled();
    // the renderer asks for the same pictures only
    const entry = (extension: string, size: number, directory = false) => ({
      extension,
      size,
      directory,
    });
    expect(serverThumbnail(entry('JPG', remoteLimits.thumbnailImageBytes))).toBe(true);
    expect(serverThumbnail(entry('jpg', remoteLimits.thumbnailImageBytes + 1))).toBe(false);
    expect(serverThumbnail(entry('heic', 10))).toBe(false);
    expect(serverThumbnail(entry('png', 10, true))).toBe(false);
  });

  it('follows a link to a picture, and makes none for a link to something else', async () => {
    const { fake, remote, thumbnails } = await serverWith({ '/srv/cat.webp': Buffer.from('cat') });
    fake.link('/srv/latest.webp', '/srv/cat.webp');
    fake.link('/srv/folder.webp', '/srv');
    const made = new RemoteThumbnails({ remote, thumbnails });
    expect(await made.get(server + '/srv/latest.webp', 256, 7)).not.toBe('');
    expect(await made.get(server + '/srv/folder.webp', 256, 7)).toBe('');
  });

  it('asks the image processor for a PNG no larger than the thumbnail', () => {
    expect(serverThumbnailPlan(512)).toMatchObject({
      kind: 'image',
      format: 'png',
      width: 512,
      height: 512,
      fit: 'inside',
      metadata: 'strip',
    });
  });
});

describe('thumbnails of many server pictures', () => {
  it('holds at most two pictures at a time for all servers', async () => {
    let reading = 0;
    let most = 0;
    const lengths: number[] = [];
    const gates: (() => void)[] = [];
    const perform = vi.fn(
      async (
        _id: string,
        lane: string,
        sent: RemotePrimitive,
        _signal?: AbortSignal,
        thumbnail?: boolean,
      ): Promise<RemotePrimitiveReply> => {
        expect([lane, thumbnail]).toEqual(['browse', true]);
        if (sent.type === 'stat')
          return {
            type: 'stat',
            attributes: { permissions: 0o100644, size: 12_000_000n, mtime: 1_700_000_000 },
          };
        if (sent.type !== 'read') throw new Error('Not asked for.');
        lengths.push(sent.length);
        most = Math.max(most, ++reading);
        await new Promise<void>((resolve) => gates.push(resolve));
        reading--;
        return { type: 'read', bytes: new Uint8Array(sent.length) };
      },
    );
    const decode = decoder();
    const made = new RemoteThumbnails({
      remote: { perform } as unknown as RemoteConnections,
      thumbnails: new Thumbnails(undefined, undefined, decode),
    });
    const asked = ['a', 'b', 'c', 'd', 'e'].map((name) =>
      made.get(`${server}/srv/${name}.jpg`, 256, 7),
    );
    await vi.waitFor(() => expect(reading).toBe(2));
    while (gates.length || reading) {
      gates.shift()?.();
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    expect((await Promise.all(asked)).every(Boolean)).toBe(true);
    expect(most).toBe(remoteLimits.thumbnailsPerConnection);
    // each read at most what the transport takes at once
    expect(Math.max(...lengths)).toBeLessThanOrEqual(remoteLimits.readBytesPerStream);
    expect(decode).toHaveBeenCalledTimes(5);
  });

  it('stops a request its window lets go of, and no other window can', async () => {
    const { fake, remote, decode, thumbnails } = await serverWith({
      '/srv/cat.jpg': 12_000_000,
    });
    const made = new RemoteThumbnails({ remote, thumbnails });
    const stopped: boolean[] = [];
    // the tile scrolls away while the picture's first bytes are on their way
    fake.afterRequest = (sent) => {
      if (sent.kind === 'read' && !stopped.length)
        stopped.push(made.cancel('request-1', 8), made.cancel('request-1', 7));
    };
    const asked = made.get(server + '/srv/cat.jpg', 256, 7, 'request-1');
    expect(await asked).toBe('');
    expect(stopped).toEqual([false, true]);
    await vi.waitFor(() => expect(fake.handles.size).toBe(0));
    // what was read stopped short of the picture, and nothing was made of it
    const read = reads(fake).reduce((sum, [, length]) => sum + length, 0);
    expect(read).toBeLessThan(12_000_000);
    expect(decode).not.toHaveBeenCalled();
    expect(made.running).toBe(0);
    // the ID is free again
    expect(made.cancel('request-1', 7)).toBe(false);
  });
});

describe('the thumbnail route', () => {
  const person: RemoteCaller = { owner: 10, role: 'viewer', agentDriven: false };
  function routes(callers: Record<number, RemoteCaller | undefined>) {
    const get = vi.fn(async () => 'data:image/png;base64,AAAA');
    const cancel = vi.fn((id: string, owner: number) => id === 'request-1' && owner === 10);
    const local = vi.fn(async () => 'local');
    const require = vi.fn(async () => {});
    const resources = new Resources();
    const release = vi.spyOn(resources, 'release');
    const handlers = createResourceHandlers({
      resources,
      remoteThumbnails: { service: { get, cancel }, caller: (owner: number) => callers[owner] },
      thumbnails: { get: local },
      webPreviews: { releaseResource: vi.fn(async () => {}) },
      files: { extract: vi.fn() },
      fileAccess: { require },
      forgetGitResource: vi.fn(),
      warmOffice: vi.fn(),
    } as unknown as Parameters<typeof createResourceHandlers>[0]);
    return { handlers, get, cancel, local, require, release };
  }

  it('makes a server picture’s thumbnail for the person’s file window', async () => {
    const { handlers, get, local, require } = routes({ 10: person });
    expect(await handlers.thumbnail([server + '/srv/cat.jpg', 256, 'request-1'], 10)).toBe(
      'data:image/png;base64,AAAA',
    );
    expect(get).toHaveBeenCalledExactlyOnceWith(server + '/srv/cat.jpg', 256, 10, 'request-1');
    // nothing of it is a path on this Mac
    expect(require).not.toHaveBeenCalled();
    expect(local).not.toHaveBeenCalled();
    // a file on this Mac goes where it went before
    expect(await handlers.thumbnail(['/Users/al/cat.jpg', 256, undefined], 10)).toBe('local');
    expect(require).toHaveBeenCalledWith(['/Users/al/cat.jpg']);
  });

  it('makes none for an agent, a window an agent drives, Settings or a closed window', async () => {
    for (const caller of [
      { ...person, role: 'agent' as const },
      { ...person, agentDriven: true },
      { ...person, role: 'settings' as const },
      undefined,
    ]) {
      const { handlers, get } = routes({ 10: caller });
      await expect(
        handlers.thumbnail([server + '/srv/cat.jpg', 256, undefined], 10),
      ).rejects.toMatchObject({ code: 'VIEWER_REMOTE_AGENT_REFUSED' });
      expect(get).not.toHaveBeenCalled();
    }
  });

  it('stops a thumbnail when its window releases the ID it was asked under', async () => {
    const { handlers, cancel, release } = routes({ 10: person });
    await handlers.release(['request-1'], 10);
    expect(cancel).toHaveBeenCalledExactlyOnceWith('request-1', 10);
    expect(release).not.toHaveBeenCalled();
    // an ID that names no thumbnail of the window's is a resource's, as before
    await handlers.release(['resource-1'], 10);
    expect(release).toHaveBeenCalledExactlyOnceWith('resource-1', 10);
  });

  it('accepts a server location and an ID to stop it by, and nothing wider', () => {
    expect(schemas.thumbnail.safeParse([server + '/srv/cat.jpg', 256, 'request-1']).success).toBe(
      true,
    );
    expect(schemas.thumbnail.safeParse([server + '/srv/cat.jpg', 256]).success).toBe(true);
    expect(schemas.thumbnail.safeParse([server + '/srv/../cat.jpg', 256]).success).toBe(false);
    expect(schemas.thumbnail.safeParse(['viewer-sftp://Server01/cat.jpg', 256]).success).toBe(
      false,
    );
    expect(schemas.thumbnail.safeParse([server + '/srv/cat.jpg', 64]).success).toBe(false);
  });
});

describe('server pictures and large files over the worker', () => {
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

  it('reads a thumbnail’s picture and a large file’s ranges through ssh and the worker', async () => {
    vi.stubEnv('VIEWER_REMOTE', '1');
    const bin = await temporaryRoot('viewer-ssh-bin-');
    const log = path.join(bin, 'ssh.jsonl');
    const png = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00, 0xfe, 0x80,
    ]);
    await writeFile(
      log + '.mode',
      JSON.stringify({
        tree: [
          { path: '/srv', kind: 'directory' },
          // bytes no text holds, as a picture's are
          { path: '/srv/cat.png', kind: 'file', base64: png.toString('base64') },
          { path: '/srv/film.mp4', kind: 'file', text: '0123456789'.repeat(500) },
        ],
      }),
    );
    const remote = new RemoteConnections({
      dataPath: await temporaryRoot('viewer-connections-'),
      worker: fixture.worker,
      helper: '/fixtures/viewer-askpass',
      prompt: async () => null,
      event: () => {},
      backend: 'thread',
      sshExecutable: await fakeSSHExecutable(fixture, bin, log),
      temporaryDirectory: sockets,
    });
    services.push(remote);
    await remote.request({ type: 'save', connection: base }, caller);
    await remote.request({ type: 'connect', id: base.id }, caller);
    const decode = decoder();
    const made = new RemoteThumbnails({
      remote,
      thumbnails: new Thumbnails(undefined, undefined, decode),
    });
    expect(await made.get(server + '/srv/cat.png', 256, 7)).toBe(dataURL('png 256 of 12 bytes'));
    expect(decode.mock.calls[0]![0]).toEqual(png);
    // past this bound a video is read in ranges; the app's is 64 MB
    const files = new RemoteFiles({ remote, limitBytes: 1000 });
    const opened = await files.open(server + '/srv/film.mp4');
    if (!('ranges' in opened)) throw new Error('The video was read whole.');
    expect((await opened.ranges.read(1005, 10)).toString()).toBe('5678901234');
    opened.ranges.close();
  });
});

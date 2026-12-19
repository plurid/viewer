import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { remoteConnection } from '../src/domain/remote/connections';
import { remoteLimits } from '../src/domain/remote/limits';
import { createResourceHandlers } from '../src/desktop/ipc/resource-handlers';
import { schemas } from '../src/desktop/ipc/schemas';
import { stateSchema } from '../src/desktop/persistence/storage';
import { Resources } from '../src/desktop/previews/resources';
import { RemoteConnections } from '../src/desktop/remote/connections';
import type { RemoteCaller } from '../src/desktop/remote/connections';
import { RemoteFiles } from '../src/desktop/remote/files';
import type { RemotePrimitive, RemotePrimitiveReply } from '../src/desktop/remote/session';
import type { SFTPAttributes } from '../src/desktop/remote/sftp/codec';
import { buildFakeSSH, fakeSSHExecutable } from './support/remote-transport';
import type { FakeSSHFixture } from './support/remote-transport';
import { temporaryRoot } from '../tools/temporary';
import { sampleWorkspace } from './workspace-definition-fixtures';

vi.mock('electron', () => ({ utilityProcess: { fork: vi.fn() }, shell: {} }));

const server = 'viewer-sftp://server01';
const failure = (code: string, message = 'The server rejected the request.') =>
  Object.assign(new Error(message), { code });
const regular = (size: number, mtime = 1_700_000_000): SFTPAttributes => ({
  permissions: 0o100644,
  size: BigInt(size),
  mtime,
});
const link: SFTPAttributes = { permissions: 0o120777, size: 9n, mtime: 1_700_000_200 };

interface Held {
  /** What lstat says. */
  own: SFTPAttributes;
  /** What stat through the link says, for a link. */
  target?: SFTPAttributes | Error;
  bytes?: Buffer;
}

/** A server as RemoteFiles sees it: items the test holds, each request recorded with its lane. */
function fakeServer() {
  const items = new Map<string, Held>();
  const calls: { lane: string; request: RemotePrimitive }[] = [];
  /** Runs before each read is answered, to change the file under the reader. */
  let duringRead: ((offset: number) => void) | undefined;
  const perform = vi.fn(
    async (
      _id: string,
      lane: string,
      request: RemotePrimitive,
      signal?: AbortSignal,
    ): Promise<RemotePrimitiveReply> => {
      calls.push({ lane, request });
      if (signal?.aborted) throw failure('ABORT_ERR', 'The server request was canceled.');
      const item = 'path' in request ? items.get(request.path) : undefined;
      if (!item) throw failure('ENOENT', 'No such file');
      if (request.type === 'stat') {
        if (!request.follow) return { type: 'stat', attributes: item.own };
        const target = item.target ?? item.own;
        if (target instanceof Error) throw target;
        return { type: 'stat', attributes: target };
      }
      if (request.type === 'read') {
        duringRead?.(Number(request.offset));
        const at = Number(request.offset);
        const bytes = (item.bytes ?? Buffer.alloc(0)).subarray(at, at + request.length);
        return { type: 'read', bytes: new Uint8Array(bytes) };
      }
      throw failure('VIEWER_REMOTE_REQUEST_FAILED');
    },
  );
  const put = (file: string, bytes: Buffer, mtime?: number) =>
    items.set(file, { own: regular(bytes.length, mtime), bytes });
  return {
    items,
    calls,
    perform,
    put,
    reads: () => calls.filter((call) => call.request.type === 'read'),
    set duringRead(value: ((offset: number) => void) | undefined) {
      duringRead = value;
    },
    remote: { perform } as unknown as Pick<RemoteConnections, 'perform'>,
  };
}

describe('a file read from a server', () => {
  it('reads a regular file whole, in parts, on the transfer lane', async () => {
    const fake = fakeServer();
    const bytes = Buffer.from('0123456789abcdefghij');
    fake.put('/srv/notes.txt', bytes, 1_750_000_000);
    const files = new RemoteFiles({ remote: fake.remote, chunkBytes: 8 });
    const read = await files.read(server + '/srv/notes.txt');
    expect(read.data.equals(bytes)).toBe(true);
    expect(read.entry).toMatchObject({
      path: server + '/srv/notes.txt',
      name: 'notes.txt',
      parent: server + '/srv',
      extension: 'txt',
      kind: 'file',
      directory: false,
      size: 20,
      modified: 1_750_000_000_000,
      mime: 'text/plain',
    });
    expect(fake.reads().map((call) => [call.lane, call.request])).toEqual([
      ['transfer', { type: 'read', path: '/srv/notes.txt', offset: 0n, length: 8 }],
      ['transfer', { type: 'read', path: '/srv/notes.txt', offset: 8n, length: 8 }],
      ['transfer', { type: 'read', path: '/srv/notes.txt', offset: 16n, length: 4 }],
    ]);
    // looked at before it is opened, and once more when the reading is done
    expect(fake.calls.map((call) => call.request.type)).toEqual([
      'stat',
      'read',
      'read',
      'read',
      'stat',
    ]);
    expect(fake.calls[0]).toEqual({
      lane: 'browse',
      request: { type: 'stat', path: '/srv/notes.txt' },
    });
  });

  it('asks for no more than the transport reads at once, whatever it is told', async () => {
    const fake = fakeServer();
    fake.put('/big.bin', Buffer.alloc(remoteLimits.readBytesPerStream + 5, 1));
    const files = new RemoteFiles({
      remote: fake.remote,
      chunkBytes: remoteLimits.readBytesPerStream * 4,
    });
    const read = await files.read(server + '/big.bin');
    expect(read.data.length).toBe(remoteLimits.readBytesPerStream + 5);
    expect(fake.reads().map((call) => (call.request as { length: number }).length)).toEqual([
      remoteLimits.readBytesPerStream,
      5,
    ]);
  });

  it('reads an empty file without asking for bytes', async () => {
    const fake = fakeServer();
    fake.put('/empty', Buffer.alloc(0));
    const read = await new RemoteFiles({ remote: fake.remote }).read(server + '/empty');
    expect(read.data.length).toBe(0);
    expect(fake.reads()).toEqual([]);
  });

  it('follows a link to a file once, keeping the link’s own place and name', async () => {
    const fake = fakeServer();
    const bytes = Buffer.from('linked text');
    fake.items.set('/srv/current.txt', { own: link, target: regular(bytes.length), bytes });
    const read = await new RemoteFiles({ remote: fake.remote }).read(server + '/srv/current.txt');
    expect(read.data.toString()).toBe('linked text');
    expect(read.entry).toMatchObject({
      path: server + '/srv/current.txt',
      name: 'current.txt',
      kind: 'file',
      size: 11,
    });
    expect(fake.calls.slice(0, 2).map((call) => call.request)).toEqual([
      { type: 'stat', path: '/srv/current.txt' },
      { type: 'stat', path: '/srv/current.txt', follow: true },
    ]);
  });

  it('opens nothing that is not a file: a folder, a pipe, a socket, a device, a dead link', async () => {
    const fake = fakeServer();
    const kinds: Record<string, number> = {
      folder: 0o040755,
      pipe: 0o010644,
      socket: 0o140755,
      character: 0o020644,
      block: 0o060644,
    };
    for (const [name, permissions] of Object.entries(kinds)) {
      fake.items.set('/' + name, { own: { permissions, size: 10n, mtime: 1 } });
    }
    fake.items.set('/to-pipe', { own: link, target: { permissions: 0o010644, size: 0n } });
    fake.items.set('/dead', { own: link, target: failure('ENOENT', 'No such file') });
    fake.items.set('/unknown', { own: { size: 10n } });
    const files = new RemoteFiles({ remote: fake.remote });
    for (const name of [...Object.keys(kinds), 'to-pipe', 'unknown']) {
      await expect(files.read(server + '/' + name), name).rejects.toMatchObject({
        code: 'VIEWER_REMOTE_NOT_A_FILE',
        message: 'Choose a regular file to preview.',
      });
    }
    await expect(files.read(server + '/dead')).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(files.read(server + '/missing')).rejects.toMatchObject({ code: 'ENOENT' });
    expect(fake.reads()).toEqual([]);
  });

  it('refuses a file over the limit before reading any of it, saying both sizes', async () => {
    const fake = fakeServer();
    fake.items.set('/movie.mov', { own: regular(3_000_000_000) });
    fake.put('/just.bin', Buffer.alloc(1000));
    fake.put('/over.bin', Buffer.alloc(1001));
    await expect(
      new RemoteFiles({ remote: fake.remote }).read(server + '/movie.mov'),
    ).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_TOO_LARGE',
      message: 'Viewer previews files up to 64 MB from a server. This one is 3 GB.',
    });
    const small = new RemoteFiles({ remote: fake.remote, limitBytes: 1000 });
    expect((await small.read(server + '/just.bin')).data.length).toBe(1000);
    const before = fake.reads().length;
    await expect(small.read(server + '/over.bin')).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_TOO_LARGE',
    });
    expect(fake.reads()).toHaveLength(before);
    expect(remoteLimits.previewMemoryFileBytes).toBe(64_000_000);
  });

  it('does not read a file whose size the server does not say', async () => {
    const fake = fakeServer();
    fake.items.set('/odd', { own: { permissions: 0o100644 }, bytes: Buffer.from('x') });
    await expect(new RemoteFiles({ remote: fake.remote }).read(server + '/odd')).rejects.toThrow(
      'The server did not say how large this file is, so Viewer did not read it.',
    );
    expect(fake.reads()).toEqual([]);
  });

  it('gives no mix of two versions: a file that changed while it was read is refused', async () => {
    const changed = 'The file changed on the server while Viewer read it. Try again.';
    // cut short
    const cut = fakeServer();
    cut.put('/log', Buffer.from('0123456789'));
    cut.duringRead = (offset) => {
      if (offset === 4) cut.items.get('/log')!.bytes = Buffer.from('0123');
    };
    await expect(
      new RemoteFiles({ remote: cut.remote, chunkBytes: 4 }).read(server + '/log'),
    ).rejects.toMatchObject({ code: 'VIEWER_REMOTE_CHANGED', message: changed });
    // grown
    const grown = fakeServer();
    grown.put('/log', Buffer.from('0123456789'));
    grown.duringRead = () => {
      grown.items.get('/log')!.own = regular(12);
    };
    await expect(new RemoteFiles({ remote: grown.remote }).read(server + '/log')).rejects.toThrow(
      changed,
    );
    // rewritten in place, the same size
    const rewritten = fakeServer();
    rewritten.put('/log', Buffer.from('0123456789'));
    rewritten.duringRead = () => {
      rewritten.items.get('/log')!.own = regular(10, 1_700_000_001);
    };
    await expect(
      new RemoteFiles({ remote: rewritten.remote }).read(server + '/log'),
    ).rejects.toThrow(changed);
  });

  it('does not believe a server that sends more than was asked for', async () => {
    const fake = fakeServer();
    fake.put('/a', Buffer.from('abcd'));
    fake.perform.mockImplementation(async (_id, _lane, request) =>
      request.type === 'stat'
        ? { type: 'stat', attributes: regular(4) }
        : { type: 'read', bytes: new Uint8Array(9) },
    );
    await expect(
      new RemoteFiles({ remote: fake.remote }).read(server + '/a'),
    ).rejects.toMatchObject({ code: 'VIEWER_REMOTE_PROTOCOL' });
  });

  it('stops between parts when the preview closes, and passes the signal to each request', async () => {
    const fake = fakeServer();
    fake.put('/a', Buffer.alloc(40, 7));
    const abort = new AbortController();
    fake.duringRead = (offset) => {
      if (offset === 8) abort.abort(new Error('Preview closed.'));
    };
    await expect(
      new RemoteFiles({ remote: fake.remote, chunkBytes: 8 }).read(server + '/a', abort.signal),
    ).rejects.toThrow('Preview closed.');
    expect(fake.reads()).toHaveLength(2);
    expect(fake.perform.mock.calls.every((call) => call[3] === abort.signal)).toBe(true);
  });

  it('refuses a location that is not a server’s', async () => {
    const files = new RemoteFiles({ remote: fakeServer().remote });
    await expect(files.read('/etc/hosts')).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_INVALID_LOCATION',
    });
    await expect(files.read(server + '/srv/../etc/passwd')).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_INVALID_LOCATION',
    });
  });
});

describe('a server file as a preview resource', () => {
  const entryOf = (name: string, size: number) => ({
    path: server + '/srv/' + name,
    name,
    parent: server + '/srv',
    extension: path.extname(name).slice(1),
    kind: 'file' as const,
    directory: false,
    size,
    modified: 1_750_000_000_000,
    created: 0,
    hidden: false,
    mime: 'text/plain',
    identity: 'sftp.server01:file:abc',
  });
  const loaded = (name: string, data: Buffer) => async () => ({
    entry: entryOf(name, data.length),
    data,
  });

  it('holds the bytes in memory and serves them, whole and in ranges', async () => {
    const access = vi.fn(async () => {});
    const resources = new Resources(access);
    const data = Buffer.from('hello from a server');
    const resource = await resources.grantRemote(loaded('notes.txt', data), undefined, 7);
    expect(resource.entry.path).toBe(server + '/srv/notes.txt');
    expect(resource.url).toBe(`viewer-resource://${resource.id}/asset/notes.txt`);
    const whole = await resources.response(new Request(resource.url));
    expect(whole.status).toBe(200);
    expect(await whole.text()).toBe('hello from a server');
    const part = await resources.response(
      new Request(resource.url, { headers: { range: 'bytes=6-9' } }),
    );
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 6-9/19');
    expect(await part.text()).toBe('from');
    expect((await resources.read(resource.id, undefined, 7)).text).toBe('hello from a server');
    // nothing of it is a path on this Mac: no access is asked for, and no file can be had
    expect(access).not.toHaveBeenCalled();
    expect(() => resources.editableFile(resource.id, 7)).toThrow();
    await expect(resources.printableFile(resource.id, 7)).rejects.toThrow();
    // another window does not read it
    await expect(resources.read(resource.id, undefined, 8)).rejects.toThrow();
    expect(resources.release(resource.id, 7)).toBe(true);
    expect((await resources.response(new Request(resource.url))).status).toBe(404);
  });

  it('stops the read when the preview that asked closes', async () => {
    const resources = new Resources();
    let seen: AbortSignal | undefined;
    const pending = resources.grantRemote(
      (signal) =>
        new Promise((_resolve, reject) => {
          seen = signal;
          signal.addEventListener('abort', () => reject(signal.reason as Error));
        }),
      'request-1',
      7,
    );
    await Promise.resolve();
    // a second request under the same id is refused, and another window cannot stop this one
    await expect(
      resources.grantRemote(loaded('a.txt', Buffer.from('a')), 'request-1', 7),
    ).rejects.toThrow('This preview request is already running.');
    expect(resources.release('request-1', 8)).toBe(false);
    expect(seen?.aborted).toBe(false);
    resources.release('request-1', 7);
    await expect(pending).rejects.toThrow('Preview closed.');
    expect(seen?.aborted).toBe(true);
    // the id is free again
    const again = await resources.grantRemote(loaded('a.txt', Buffer.from('a')), 'request-1', 7);
    expect(again.entry.name).toBe('a.txt');
  });

  it('stops a window’s reads when the window closes, and keeps what arrives late out', async () => {
    const resources = new Resources();
    let finish: ((value: { entry: ReturnType<typeof entryOf>; data: Buffer }) => void) | undefined;
    const pending = resources.grantRemote(
      () => new Promise((resolve) => (finish = resolve)),
      undefined,
      7,
    );
    await Promise.resolve();
    resources.stopOwner(7);
    finish?.({ entry: entryOf('late.txt', 4), data: Buffer.from('late') });
    await expect(pending).rejects.toThrow('Preview closed.');
    expect(resources.stopOwner(7)).toEqual([]);
  });

  it('bounds what all server files hold together', async () => {
    const resources = new Resources();
    // two of the largest fit, a third does not
    const largest = Buffer.alloc(remoteLimits.previewMemoryFileBytes);
    const first = await resources.grantRemote(loaded('a.bin', largest), undefined, 7);
    await resources.grantRemote(loaded('b.bin', largest), undefined, 7);
    await expect(resources.grantRemote(loaded('c.bin', largest), undefined, 7)).rejects.toThrow(
      'Too many files from servers are open. Close a preview before opening another.',
    );
    resources.release(first.id, 7);
    expect((await resources.grantRemote(loaded('c.bin', largest), undefined, 7)).entry.name).toBe(
      'c.bin',
    );
    // one file over its own bound is refused even with room
    await expect(
      new Resources().grantRemote(
        loaded('d.bin', Buffer.alloc(remoteLimits.previewMemoryFileBytes + 1)),
        undefined,
        7,
      ),
    ).rejects.toThrow('This file is too large to preview from a server.');
  });
});

describe('the resource route', () => {
  const person: RemoteCaller = { owner: 10, role: 'viewer', agentDriven: false };
  function routes(callers: Record<number, RemoteCaller | undefined>, withService = true) {
    const data = Buffer.from('server text');
    const read = vi.fn(async (location: string, _signal?: AbortSignal) => ({
      entry: {
        path: location,
        name: 'notes.txt',
        parent: server + '/srv',
        extension: 'txt',
        kind: 'file' as const,
        directory: false,
        size: data.length,
        modified: 0,
        created: 0,
        hidden: false,
        mime: 'text/plain',
        identity: 'sftp.server01:file:abc',
      },
      data,
    }));
    const resources = new Resources();
    const grant = vi.spyOn(resources, 'grant');
    const handlers = createResourceHandlers({
      resources,
      remote: {
        service: withService ? { read } : undefined,
        caller: (owner: number) => callers[owner],
      },
      thumbnails: { get: vi.fn() },
      webPreviews: { releaseResource: vi.fn(async () => {}) },
      files: { extract: vi.fn() },
      fileAccess: { require: vi.fn(async () => {}) },
      forgetGitResource: vi.fn(),
      warmOffice: vi.fn(),
    } as unknown as Parameters<typeof createResourceHandlers>[0]);
    return { handlers, read, resources, grant, callers };
  }

  it('reads a server file for the person’s file window, never as a file on this Mac', async () => {
    const { handlers, read, grant, resources } = routes({ 10: person });
    const resource = await handlers.resource([server + '/srv/notes.txt', undefined], 10);
    expect(resource.entry.path).toBe(server + '/srv/notes.txt');
    expect(read).toHaveBeenCalledExactlyOnceWith(
      server + '/srv/notes.txt',
      expect.any(AbortSignal),
    );
    expect(grant).not.toHaveBeenCalled();
    expect((await resources.read(resource.id, undefined, 10)).text).toBe('server text');
  });

  it('answers no agent, no window an agent drives, no Settings and no closed window', async () => {
    const refused = { code: 'VIEWER_REMOTE_AGENT_REFUSED' };
    for (const caller of [
      { ...person, role: 'agent' as const },
      { ...person, agentDriven: true },
      { ...person, role: 'settings' as const },
      undefined,
    ]) {
      const { handlers, read } = routes({ 10: caller });
      await expect(
        handlers.resource([server + '/srv/notes.txt', undefined], 10),
      ).rejects.toMatchObject(refused);
      expect(read).not.toHaveBeenCalled();
    }
  });

  it('takes back what was read for a window an agent began to drive meanwhile', async () => {
    const { handlers, read, resources, callers } = routes({ 10: person });
    read.mockImplementationOnce(async (location) => {
      callers[10] = { ...person, agentDriven: true };
      return {
        entry: {
          path: location,
          name: 'notes.txt',
          parent: server + '/srv',
          extension: 'txt',
          kind: 'file' as const,
          directory: false,
          size: 3,
          modified: 0,
          created: 0,
          hidden: false,
          mime: 'text/plain',
          identity: 'sftp.server01:file:abc',
        },
        data: Buffer.from('abc'),
      };
    });
    await expect(
      handlers.resource([server + '/srv/notes.txt', undefined], 10),
    ).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_AGENT_REFUSED',
    });
    expect(resources.stopOwner(10)).toEqual([]);
  });

  it('says a build without servers has none', async () => {
    const { handlers } = routes({ 10: person }, false);
    await expect(
      handlers.resource([server + '/srv/notes.txt', undefined], 10),
    ).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DISABLED',
    });
  });

  it('accepts a server location for a preview and for a saved preview plane, and nothing wider', () => {
    expect(schemas.resource.safeParse([server + '/srv/notes.txt']).success).toBe(true);
    expect(schemas.resource.safeParse([server + '/srv/../notes.txt']).success).toBe(false);
    expect(schemas.resource.safeParse(['viewer-sftp://Server01/notes.txt']).success).toBe(false);
    for (const method of ['fileInformation', 'reveal', 'openExternal', 'thumbnail'] as const) {
      expect(schemas[method].safeParse([server + '/srv/notes.txt']).success, method).toBe(false);
    }
    const workspace = sampleWorkspace();
    const saved = (file: string) => ({
      version: 13,
      activeWorkspace: workspace.id,
      workspaces: [
        {
          ...workspace,
          panes: [...workspace.panes, { id: 'preview-1', type: 'preview', path: file }],
        },
      ],
      favorites: [],
      recents: [],
      look: 'dark',
    });
    expect(stateSchema.safeParse(saved('/Users/a/notes.txt')).success).toBe(true);
    const kept = stateSchema.safeParse(saved(server + '/srv/notes.txt'));
    expect(kept.success).toBe(true);
    expect(stateSchema.safeParse(saved(server + '/srv/../notes.txt')).success).toBe(false);
  });
});

describe('a server file over the worker', () => {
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

  it('reads the file through ssh and the worker into a preview resource', async () => {
    vi.stubEnv('VIEWER_REMOTE', '1');
    const bin = await temporaryRoot('viewer-ssh-bin-');
    const remote = new RemoteConnections({
      dataPath: await temporaryRoot('viewer-connections-'),
      worker: fixture.worker,
      helper: '/fixtures/viewer-askpass',
      prompt: async () => null,
      event: () => {},
      backend: 'thread',
      sshExecutable: await fakeSSHExecutable(fixture, bin, path.join(bin, 'ssh.jsonl')),
      temporaryDirectory: sockets,
    });
    services.push(remote);
    const files = new RemoteFiles({ remote, chunkBytes: 10 });
    await remote.request({ type: 'save', connection: base }, caller);
    await expect(files.read(server + '/hello.txt')).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DISCONNECTED',
    });
    await remote.request({ type: 'connect', id: base.id }, caller);
    const resources = new Resources();
    const resource = await resources.grantRemote(
      (signal) => files.read(server + '/hello.txt', signal),
      undefined,
      7,
    );
    expect(resource.entry).toMatchObject({ name: 'hello.txt', size: 24, kind: 'file' });
    expect(await (await resources.response(new Request(resource.url))).text()).toBe(
      'hello from a fake server',
    );
    await expect(files.read(server + '/home')).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_NOT_A_FILE',
    });
    await expect(files.read(server + '/nothing.txt')).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

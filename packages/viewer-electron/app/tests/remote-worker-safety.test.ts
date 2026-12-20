import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import path from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { RemoteSessions } from '../src/desktop/remote/session';
import { remoteConnection } from '../src/domain/remote/connections';
import { buildFakeSSH, fakeSSHExecutable } from './support/remote-transport';
import type { FakeSSHFixture } from './support/remote-transport';
import { temporaryRoot } from '../tools/temporary';

vi.mock('electron', () => ({ utilityProcess: {} }));

let fixture: FakeSSHFixture;
const sessions: RemoteSessions[] = [];
const connection = remoteConnection.parse({ id: 'server01', name: 'Build', host: 'build-box' });
// The fake ssh never binds it; a real master's socket lives in a private folder.
const controlPath = '/private/tmp/c1';

beforeAll(async () => {
  fixture = await buildFakeSSH();
}, 30000);

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((item) => item.close()));
  vi.unstubAllEnvs();
});

/** `shared`: the stand-in's channels see one tree, as the channels of a real server do. */
async function connected(shared = false) {
  const root = await temporaryRoot('viewer-worker-safety-');
  const log = path.join(root, 'ssh.jsonl');
  if (shared) await writeFile(log + '.mode', JSON.stringify({ shared: true }));
  // A master the fake ssh treats as running, as one Viewer started would be.
  await writeFile(log + '.masters', JSON.stringify({ [controlPath]: 'running' }));
  vi.stubEnv('VIEWER_REMOTE', '1');
  const lost = vi.fn();
  const client = new RemoteSessions(fixture.worker, { backend: 'thread', lost });
  sessions.push(client);
  await client.configure({
    connection,
    controlPath,
    sshExecutable: await fakeSSHExecutable(fixture, root, log),
  });
  const channels = async () =>
    (await readFile(log, 'utf8')).split('\n').filter((line) => line.includes('"sftp"')).length;
  return { root, client, lost, channels };
}

/** A worker that answers like the servers worker but only does what the test scripts. */
async function scriptedWorker(script: string): Promise<string> {
  const root = await temporaryRoot('viewer-scripted-worker-');
  const file = path.join(root, 'worker.cjs');
  await writeFile(
    file,
    [
      "const { parentPort } = require('node:worker_threads');",
      'parentPort.on("message", (request) => {',
      script,
      '  parentPort.postMessage({ id: request.id, value: undefined });',
      '});',
      '',
    ].join('\n'),
  );
  return file;
}

it('refuses unsafe paths and oversized reads or writes before a file open', async () => {
  const { client } = await connected();
  for (const [request, code] of [
    [
      { type: 'read' as const, path: '/hello.txt', offset: 0n, length: 8 * 1024 * 1024 + 1 },
      'VIEWER_REMOTE_LIMIT',
    ],
    [
      { type: 'write' as const, path: '/hello.txt', bytes: new Uint8Array(8 * 1024 * 1024 + 1) },
      'VIEWER_REMOTE_LIMIT',
    ],
    [{ type: 'stat' as const, path: '/a/../b' }, 'VIEWER_REMOTE_INVALID_LOCATION'],
  ] as const) {
    await expect(client.request('server01', 'browse', request)).rejects.toMatchObject({ code });
  }
  await expect(
    client.request('server01', 'browse', { type: 'read', path: '/home', offset: 0n, length: 1 }),
  ).rejects.toMatchObject({ code: 'VIEWER_REMOTE_NOT_FILE' });
  const text = await client.request('server01', 'browse', {
    type: 'read',
    path: '/hello.txt',
    offset: 0n,
    length: 5,
  });
  expect(text.type === 'read' && Buffer.from(text.bytes).toString()).toBe('hello');
});

it('passes SFTP error codes through, and refuses to replace an existing file', async () => {
  const { client } = await connected();
  await expect(
    client.request('server01', 'browse', { type: 'stat', path: '/missing' }),
  ).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(
    client.request('server01', 'transfer', {
      type: 'write',
      path: '/hello.txt',
      bytes: Buffer.from('replaced'),
    }),
  ).rejects.toMatchObject({ code: expect.stringMatching(/^VIEWER_REMOTE_|^E/) });
  const text = await client.request('server01', 'browse', {
    type: 'read',
    path: '/hello.txt',
    offset: 0n,
    length: 5,
  });
  expect(text.type === 'read' && Buffer.from(text.bytes).toString()).toBe('hello');
});

it('copies a file into a new one, and says how far the copy has come while it runs', async () => {
  const { client } = await connected();
  const heard: number[] = [];
  const reply = await client.request(
    'server01',
    'transfer',
    { type: 'copy', path: '/hello.txt', to: '/hello copy.txt' },
    undefined,
    false,
    (bytes) => heard.push(bytes),
  );
  if (reply.type !== 'copy') throw new Error('The worker answered with something else.');
  expect(reply.bytes).toBeGreaterThan(0n);
  // the bytes so far reached the caller before the answer did
  expect(heard).toEqual([Number(reply.bytes)]);
  // on the lane of the copy: the stand-in ssh keeps a tree of its own for each channel
  const read = (file: string) =>
    client.request('server01', 'transfer', { type: 'read', path: file, offset: 0n, length: 4096 });
  const [original, copy] = [await read('/hello.txt'), await read('/hello copy.txt')];
  expect(copy).toEqual(original);
  // a name that is taken is never written into
  await expect(
    client.request('server01', 'transfer', {
      type: 'copy',
      path: '/hello.txt',
      to: '/hello copy.txt',
    }),
  ).rejects.toMatchObject({ code: expect.stringMatching(/^VIEWER_REMOTE_|^E/) });
  await expect(
    client.request('server01', 'transfer', { type: 'copy', path: '/hello.txt', to: 'relative' }),
  ).rejects.toMatchObject({ code: 'VIEWER_REMOTE_INVALID_LOCATION' });
});

it('shows on one lane what another lane made, when the stand-in keeps one tree', async () => {
  const { client } = await connected(true);
  const stat = (lane: 'browse' | 'walk', file: string) =>
    client.request('server01', lane, { type: 'stat', path: file });
  // the browse lane has its channel, and its view of the tree, before the copy is made
  await expect(stat('browse', '/hello copy.txt')).rejects.toMatchObject({ code: 'ENOENT' });
  await client.request('server01', 'transfer', {
    type: 'copy',
    path: '/hello.txt',
    to: '/hello copy.txt',
  });
  const read = await client.request('server01', 'browse', {
    type: 'read',
    path: '/hello copy.txt',
    offset: 0n,
    length: 4096,
  });
  expect(read.type === 'read' && Buffer.from(read.bytes).toString()).toBe(
    'hello from a fake server',
  );
  // and a rename on the browse lane is what the others then see
  await client.request('server01', 'browse', {
    type: 'rename',
    path: '/hello copy.txt',
    to: '/hello again.txt',
  });
  await expect(stat('walk', '/hello copy.txt')).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(stat('walk', '/hello again.txt')).resolves.toMatchObject({ type: 'stat' });
  await expect(
    client.request('server01', 'transfer', {
      type: 'copy',
      path: '/hello again.txt',
      to: '/hello.txt',
    }),
  ).rejects.toMatchObject({ code: expect.stringMatching(/^VIEWER_REMOTE_|^E/) });
});

it('disconnects a channel during stalled SFTP negotiation without waiting for its metadata timeout', async () => {
  const { client, root } = await connected();
  await writeFile(path.join(root, 'ssh.jsonl.mode'), JSON.stringify({ hang: true }));
  const work = client.request('server01', 'browse', { type: 'list', path: '/' }).catch(() => {});
  await vi.waitFor(
    async () => expect(await readFile(path.join(root, 'ssh.jsonl'), 'utf8')).toContain('sftp'),
    { timeout: 5000 },
  );
  const start = performance.now();
  await client.disconnect('server01');
  expect(performance.now() - start).toBeLessThan(1000);
  await work;
});

it('reports a dropped channel only for its configured connection', async () => {
  const { client, root, lost } = await connected();
  await writeFile(path.join(root, 'ssh.jsonl.mode'), JSON.stringify({ drop: true }));
  await client.request('server01', 'browse', { type: 'home' }).catch(() => {});
  await vi.waitFor(() => expect(lost).toHaveBeenCalledWith('server01'));
});

it('closes idle channels without reporting a lost connection, and reopens them on demand', async () => {
  const { client, lost, channels } = await connected();
  expect(await client.request('server01', 'browse', { type: 'home' })).toEqual({
    type: 'path',
    path: '/home',
  });
  expect(await channels()).toBe(1);
  await client.release('server01');
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(lost).not.toHaveBeenCalled();
  expect(await client.request('server01', 'browse', { type: 'home' })).toEqual({
    type: 'path',
    path: '/home',
  });
  expect(await channels()).toBe(2);
});

it('hears a lost channel only for a connection it configured', async () => {
  const worker = await scriptedWorker(
    [
      "  if (request.method === 'configure') {",
      "    parentPort.postMessage({ event: 'remote-channel-lost', value: 'other0001' });",
      "    parentPort.postMessage({ event: 'remote-channel-lost', value: 'server01' });",
      '  }',
    ].join('\n'),
  );
  const lost = vi.fn();
  const client = new RemoteSessions(worker, { backend: 'thread', lost });
  sessions.push(client);
  await client.configure({ connection, controlPath });
  await vi.waitFor(() => expect(lost).toHaveBeenCalledWith('server01'));
  expect(lost).not.toHaveBeenCalledWith('other0001');
});

it('treats the worker ending as a lost channel for every configured connection', async () => {
  const worker = await scriptedWorker("  if (request.method === 'request') process.exit(3);");
  const lost = vi.fn();
  const client = new RemoteSessions(worker, { backend: 'thread', lost });
  sessions.push(client);
  await client.configure({ connection, controlPath });
  await expect(client.request('server01', 'browse', { type: 'home' })).rejects.toThrow();
  await vi.waitFor(() => expect(lost).toHaveBeenCalledWith('server01'));
});

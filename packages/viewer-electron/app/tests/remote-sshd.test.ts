import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import {
  chmod,
  lstat,
  mkdir,
  readFile,
  readdir,
  readlink,
  rename,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Operations } from '../src/desktop/operations/operations';
import { RemoteExecutor } from '../src/desktop/operations/remote-executor';
import { RemoteConnections } from '../src/desktop/remote/connections';
import type { RemoteCaller } from '../src/desktop/remote/connections';
import type { RemotePrompt } from '../src/desktop/remote/askpass';
import { RemoteFiles } from '../src/desktop/remote/files';
import { RemoteFolders } from '../src/desktop/remote/folders';
import { ServerTrash } from '../src/desktop/remote/server-trash';
import type { RemoteConnectionState } from '../src/domain/remote/status';
import type { RemoteConnection } from '../src/domain/remote/connections';
import { buildFakeSSH } from './support/remote-transport';
import { startLoopbackSSHD } from './support/loopback-sshd';
import type { LoopbackSSHD } from './support/loopback-sshd';
import { temporaryRoot } from '../tools/temporary';

// Qualification against a real OpenSSH server on loopback (design: tests/remote-sshd.test.ts).
// Opt in with VIEWER_TEST_SSHD=1. Everything is scratch: host and user keys from ssh-keygen, a
// client configuration passed with -F (never ~/.ssh), its own known_hosts, no agent
// (`IdentityAgent none`, SSH_AUTH_SOCK removed), `IdentitiesOnly yes`, 127.0.0.1 only. The server
// (tests/support/loopback-sshd.ts) stops at the end. Folders come from tools/temporary.ts and are
// kept for review.

vi.mock('electron', () => ({ utilityProcess: { fork: vi.fn() } }));

const enabled = process.env.VIEWER_TEST_SSHD === '1' && process.platform === 'darwin';
const passphrase = 'viewer test passphrase';
const person: RemoteCaller = { owner: 1, role: 'viewer', agentDriven: false };
const settings: RemoteCaller = { owner: 2, role: 'settings', agentDriven: false };

interface Scratch {
  root: string;
  port: number;
  sshdLog: string;
  config: string;
  wrapper: string;
  helper: string;
  worker: string;
  knownHosts: string;
  home: string;
}

let scratch: Scratch;
/** The server, from the moment it runs: `afterAll` stops it even when the rest of setup failed. */
let loopback: LoopbackSSHD | undefined;

const signIns = () =>
  (readFileSync(scratch.sshdLog, 'utf8').match(/Accepted publickey/g) ?? []).length;

/** This test's ssh processes: every one runs with the scratch configuration. */
const sshProcesses = () =>
  execFileSync('/bin/ps', ['-o', 'pid=,command=', '-U', String(process.getuid!())], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter((line) => line.includes('-F ' + scratch.config))
    .map((line) => Number(line.trim().split(' ')[0]));

const fingerprint = (file: string) =>
  execFileSync('/usr/bin/ssh-keygen', ['-l', '-E', 'sha256', '-f', file], {
    encoding: 'utf8',
  }).split(' ')[1]!;

async function setUp(): Promise<Scratch> {
  // its key not yet known to the client; it takes a locked key and is its own jump host
  loopback = await startLoopbackSSHD({
    tty: false,
    lockedKey: passphrase,
    knownHost: false,
    jumpHosts: true,
    otherHostKey: true,
  });
  const { root, home } = loopback;
  await mkdir(path.join(home, 'sub'), { recursive: true });
  await writeFile(path.join(home, 'hello.txt'), 'hello from a real server\n');
  const helper = path.join(root, 'viewer-askpass');
  execFileSync(
    'xcrun',
    [
      'swiftc',
      '-O',
      path.resolve('tools/askpass.swift'),
      '-o',
      helper,
      '-module-cache-path',
      path.join(root, 'swift-cache'),
    ],
    { stdio: 'ignore', timeout: 240_000 },
  );
  const { worker } = await buildFakeSSH();
  scratch = {
    root,
    port: loopback.port,
    sshdLog: loopback.log,
    config: loopback.config,
    wrapper: loopback.ssh,
    helper,
    worker,
    knownHosts: loopback.knownHosts,
    home,
  };
  return scratch;
}

interface Session {
  remote: RemoteConnections;
  prompts: RemotePrompt[];
  states: RemoteConnectionState[];
  close(): Promise<void>;
}

/** A fresh RemoteConnections against the scratch server; `answer` stands in for the sheets. */
async function session(
  answer: (prompt: RemotePrompt) => string | null = (prompt) =>
    prompt.kind === 'host-key' ? 'yes' : prompt.kind === 'secret' ? passphrase : null,
): Promise<Session> {
  vi.stubEnv('VIEWER_REMOTE', '1');
  const data = await temporaryRoot('viewer-sshd-data-');
  const sockets = path.join(scratch.root, 's' + Math.random().toString(36).slice(2, 6));
  await mkdir(sockets, { mode: 0o700 });
  const prompts: RemotePrompt[] = [];
  const states: RemoteConnectionState[] = [];
  const remote = new RemoteConnections({
    dataPath: data,
    worker: scratch.worker,
    helper: scratch.helper,
    backend: 'thread',
    sshExecutable: scratch.wrapper,
    temporaryDirectory: sockets,
    prompt: async (prompt) => {
      prompts.push(prompt);
      return answer(prompt);
    },
    event: (snapshots) => {
      const state = snapshots[0]?.state;
      if (state && states.at(-1) !== state) {
        states.push(state);
      }
    },
  });
  return { remote, prompts, states, close: () => remote.close() };
}

async function saved(
  remote: RemoteConnections,
  patch: Partial<RemoteConnection> = {},
): Promise<string> {
  const id = 'sshd' + Math.random().toString(36).slice(2, 8);
  await remote.request(
    {
      type: 'save',
      connection: {
        id,
        name: 'Loopback',
        host: '127.0.0.1',
        port: scratch.port,
        user: os.userInfo().username,
        identityFile: path.join(scratch.root, 'id_locked'),
        autoConnect: false,
        sshConfig: 'not-asked',
        ...patch,
      },
    },
    settings,
  );
  return id;
}

const list = async (
  remote: RemoteConnections,
  id: string,
  lane: 'browse' | 'transfer' | 'walk',
) => {
  const reply = await remote.perform(id, lane, { type: 'list', path: scratch.home });
  return reply.type === 'list'
    ? reply.entries.flatMap((entry) => (entry.kind === 'entry' ? [entry.name] : [])).sort()
    : [];
};

describe.runIf(enabled)('remote planes against a loopback sshd', () => {
  beforeAll(async () => {
    await setUp();
  }, 300_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    // by its process, as SIGTERM: its folder stays
    await loopback?.stop();
  });

  it('signs in once with a locked key, reuses the master on every lane and after idle, and ends it', async () => {
    const { remote, prompts, close } = await session();
    try {
      const id = await saved(remote);
      const before = signIns();
      await remote.request({ type: 'connect', id }, person);
      expect(remote.snapshot()[0]!.state).toBe('ready');
      expect(signIns() - before).toBe(1);
      expect(prompts.map((prompt) => prompt.kind)).toEqual(['host-key', 'secret']);
      expect(prompts[1]).toMatchObject({ title: 'Passphrase for key “id_locked”' });
      for (const lane of ['browse', 'walk', 'transfer'] as const) {
        expect(await list(remote, id, lane)).toEqual(['hello.txt', 'sub']);
      }
      await (remote as unknown as { idle(id: string): Promise<void> }).idle(id);
      expect(await list(remote, id, 'browse')).toEqual(['hello.txt', 'sub']);
      expect(signIns() - before).toBe(1);
      expect(prompts).toHaveLength(2);
      expect(sshProcesses().length).toBeGreaterThan(0);
      await remote.request({ type: 'disconnect', id }, person);
      await vi.waitFor(() => expect(sshProcesses()).toEqual([]), { timeout: 3000 });
    } finally {
      await close();
    }
  }, 60_000);

  it('never lets a channel sign in by itself once the master is gone', async () => {
    const { remote, prompts, states, close } = await session();
    try {
      const id = await saved(remote);
      await remote.request({ type: 'connect', id }, person);
      const before = signIns();
      const asked = prompts.length;
      for (const pid of sshProcesses()) {
        process.kill(pid, 'SIGKILL');
      }
      await expect(list(remote, id, 'transfer')).rejects.toBeDefined();
      // The automatic reconnect cannot unlock the key without asking, so it waits for a click.
      await vi.waitFor(() => expect(remote.snapshot()[0]!.state).toBe('needs-sign-in'), {
        timeout: 15_000,
      });
      expect(signIns() - before).toBe(0);
      expect(prompts).toHaveLength(asked);
      expect(states).toContain('offline');
    } finally {
      await close();
    }
  }, 60_000);

  it('signs in through a jump host, and waits for a click when the jump host is down', async () => {
    const { remote, close } = await session();
    try {
      const plain = path.join(scratch.root, 'id_plain');
      const id = await saved(remote, { identityFile: plain, jump: ['jumpbox'] });
      await remote.request({ type: 'connect', id }, person);
      expect(remote.snapshot()[0]!.state).toBe('ready');
      expect(await list(remote, id, 'browse')).toEqual(['hello.txt', 'sub']);
      await remote.request({ type: 'disconnect', id }, person);
      const down = await saved(remote, { identityFile: plain, jump: ['jumpclosed'] });
      await remote.request({ type: 'connect', id: down }, person);
      const state = remote.snapshot().find((item) => item.connection.id === down)!.state;
      expect(state).toBe('needs-sign-in');
    } finally {
      await close();
    }
  }, 60_000);

  it('refuses a changed host key, shows its fingerprint and offers no way around it', async () => {
    const { remote, prompts, close } = await session();
    try {
      const other = readFileSync(path.join(scratch.root, 'other.pub'), 'utf8').split(' ');
      const original = readFileSync(scratch.knownHosts, 'utf8');
      await writeFile(
        scratch.knownHosts,
        '[127.0.0.1]:' + scratch.port + ' ' + other[0] + ' ' + other[1] + '\n',
      );
      try {
        const id = await saved(remote, { identityFile: path.join(scratch.root, 'id_plain') });
        await remote.request({ type: 'connect', id }, person);
        expect(remote.snapshot()[0]).toMatchObject({
          state: 'host-key-changed',
          hostKey: {
            type: 'ED25519',
            fingerprint: fingerprint(path.join(scratch.root, 'host.pub')),
          },
        });
        expect(prompts).toEqual([]);
      } finally {
        await writeFile(scratch.knownHosts, original);
      }
    } finally {
      await close();
    }
  }, 60_000);

  it('ends every master within two seconds of Quit', async () => {
    const { remote, close } = await session();
    const id = await saved(remote, { identityFile: path.join(scratch.root, 'id_plain') });
    await remote.request({ type: 'connect', id }, person);
    expect(sshProcesses().length).toBeGreaterThan(0);
    const started = performance.now();
    await close();
    expect(performance.now() - started).toBeLessThan(2000);
    await vi.waitFor(() => expect(sshProcesses()).toEqual([]), { timeout: 3000 });
  }, 60_000);

  it('lists a folder as the file views show it and reads a file whole for a preview', async () => {
    const { remote, close } = await session();
    const folders = new RemoteFolders({ remote, emit: () => {} });
    try {
      const id = await saved(remote, { identityFile: path.join(scratch.root, 'id_plain') });
      await remote.request({ type: 'connect', id }, person);
      const folder = path.join(scratch.home, 'sub');
      // larger than one read of the transport, so the file comes in several
      const film = randomBytes(20_000_000);
      await writeFile(path.join(folder, 'film.bin'), film);
      await writeFile(path.join(folder, 'Raport ș 100%.txt'), 'raport');
      await mkdir(path.join(folder, 'css'));
      await symlink('css', path.join(folder, 'styles'));
      await symlink('Raport ș 100%.txt', path.join(folder, 'latest'));
      await symlink('nowhere', path.join(folder, 'broken'));
      const at = (name: string) => `viewer-sftp://${id}${path.join(folder, name)}`;

      const listing = await folders.list(`viewer-sftp://${id}${folder}`);
      expect(listing).toMatchObject({ path: `viewer-sftp://${id}${folder}` });
      expect(listing.truncated).toBeUndefined();
      expect(listing.unreadable).toBeUndefined();
      expect(
        listing.entries
          .map((entry) => [entry.name, entry.kind, entry.directory, entry.error])
          .sort(),
      ).toEqual([
        ['Raport ș 100%.txt', 'file', false, undefined],
        ['broken', 'symlink', false, 'The item this link points to is not there.'],
        ['css', 'directory', true, undefined],
        ['film.bin', 'file', false, undefined],
        ['latest', 'symlink', false, undefined],
        ['styles', 'symlink', true, undefined],
      ]);
      const listed = listing.entries.find((entry) => entry.name === 'film.bin')!;
      expect(listed).toMatchObject({ path: at('film.bin'), size: film.byteLength });
      // the server's own clock wrote the date: this Mac's, a moment ago
      expect(Math.abs(listed.modified - Date.now())).toBeLessThan(60_000);

      const files = new RemoteFiles({ remote });
      const read = await files.read(at('film.bin'));
      expect(read.entry).toMatchObject({ name: 'film.bin', kind: 'file', size: film.byteLength });
      expect(createHash('sha256').update(read.data).digest('hex')).toBe(
        createHash('sha256').update(film).digest('hex'),
      );
      // a link reads as its file, a name outside ASCII as itself
      expect((await files.read(at('latest'))).data.toString()).toBe('raport');
      expect((await files.read(at('Raport ș 100%.txt'))).data.toString()).toBe('raport');
      await expect(files.read(at('css'))).rejects.toMatchObject({
        code: 'VIEWER_REMOTE_NOT_A_FILE',
      });
      await expect(files.read(at('broken'))).rejects.toMatchObject({ code: 'ENOENT' });
      // folders went on listing while the file was read on its own lane
      expect(await list(remote, id, 'browse')).toEqual(['hello.txt', 'sub']);
    } finally {
      folders.close();
      await close();
    }
  }, 120_000);

  // After the tests that list the account's folder: the Trash it makes stays there, as every Trash
  // does.
  it('moves a file, a link and a folder to the account’s Trash and puts each back', async () => {
    const { remote, close } = await session();
    try {
      const id = await saved(remote, { identityFile: path.join(scratch.root, 'id_plain') });
      await remote.request({ type: 'connect', id }, person);
      const { home } = scratch;
      const site = path.join(home, 'site');
      await mkdir(path.join(site, 'css'), { recursive: true });
      await writeFile(path.join(site, 'css', 'main.css'), 'body{}');
      await writeFile(path.join(site, 'Raport ș 100%.txt'), 'raport');
      await symlink('css/main.css', path.join(site, 'latest'));
      await writeFile(path.join(home, 'notes.txt'), 'notes');
      const kept = async () => (await readdir(home, { recursive: true })).length;
      const before = await kept();
      const trash = new ServerTrash({ remote });
      const place = (file: string) => `viewer-sftp://${id}${path.join(home, file)}`;

      const file = await trash.trash(place('notes.txt'));
      const link = await trash.trash(place('site/latest'));
      const folder = await trash.trash(place('site'));
      // the account's folder is where the server starts a session, and the Trash is made in it
      const made = path.join(home, '.viewer-trash');
      expect(file).toMatchObject({
        source: path.join(home, 'notes.txt'),
        destination: path.join(made, 'files', 'notes.txt'),
        info: path.join(made, 'info', 'notes.txt.trashinfo'),
      });
      for (const item of [made, path.join(made, 'files'), path.join(made, 'info')]) {
        expect((await lstat(item)).mode & 0o777, item).toBe(0o700);
      }
      expect((await lstat(file.info)).mode & 0o777).toBe(0o600);
      const record = (await readFile(file.info, 'utf8')).split('\n');
      expect(record.slice(0, 2)).toEqual(['[Trash Info]', 'Path=' + path.join(home, 'notes.txt')]);
      expect(record[2]).toMatch(/^DeletionDate=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/);
      expect((await readdir(home)).sort()).toEqual(['.viewer-trash', 'hello.txt', 'sub']);
      expect(await readlink(link.destination)).toBe('css/main.css');
      expect(folder.proof).toMatchObject({ complete: true });
      expect(folder.proof.entries.map((entry) => [entry.path, entry.kind, entry.size])).toEqual([
        ['', 'directory', undefined],
        ['Raport ș 100%.txt', 'file', '6'],
        ['css', 'directory', undefined],
        ['css/main.css', 'file', '6'],
      ]);

      const listing = await trash.list(id);
      expect(listing.more).toBe(0);
      expect(listing.items.map((item) => [item.name, item.kind, item.original]).sort()).toEqual([
        ['latest', 'link', path.join(site, 'latest')],
        ['notes.txt', 'file', path.join(home, 'notes.txt')],
        ['site', 'directory', site],
      ]);

      // newest first, as a person undoes: the folder, then the link that was in it
      await trash.undo(folder);
      await trash.undo(link);
      expect(await readFile(path.join(site, 'latest'), 'utf8')).toBe('body{}');
      expect(await readFile(path.join(site, 'Raport ș 100%.txt'), 'utf8')).toBe('raport');
      // the file goes back from the restore list, which ends its Undo
      expect(await trash.restore(id, made, 'notes.txt')).toEqual({
        from: path.join(made, 'files', 'notes.txt'),
        to: path.join(home, 'notes.txt'),
      });
      expect(await readFile(path.join(home, 'notes.txt'), 'utf8')).toBe('notes');

      // a folder changed in the Trash stays there
      const again = await trash.trash(place('site'));
      await writeFile(path.join(again.destination, 'css', 'main.css'), 'body{margin:0}');
      await expect(trash.undo(again)).rejects.toMatchObject({
        code: 'VIEWER_REMOTE_TRASH_CHANGED',
      });
      expect(existsSync(site)).toBe(false);
      expect(await readFile(path.join(again.destination, 'css', 'main.css'), 'utf8')).toBe(
        'body{margin:0}',
      );
      // nothing was removed on the server: every item is there, with the Trash and its records
      expect(await kept()).toBe(before + 3 + 4);
    } finally {
      await close();
    }
  }, 60_000);

  it('renames a file, a link and a folder as jobs and undoes each, also after a restart, and replaces through the Trash', async () => {
    const { remote, close } = await session();
    const services: Operations[] = [];
    try {
      const id = await saved(remote, { identityFile: path.join(scratch.root, 'id_plain') });
      await remote.request({ type: 'connect', id }, person);
      const shop = path.join(scratch.home, 'shop');
      await mkdir(path.join(shop, 'css'), { recursive: true });
      await writeFile(path.join(shop, 'css', 'main.css'), 'body{}');
      await writeFile(path.join(shop, 'Raport ș 100%.txt'), 'raport');
      await writeFile(path.join(shop, 'taken.txt'), 'theirs');
      await symlink('css/main.css', path.join(shop, 'latest'));
      const dataPath = await temporaryRoot('viewer-sshd-operations-');
      const refreshed: string[][] = [];
      const service = () => {
        const operations = new Operations(
          async () => {
            throw new Error('A job on a server moved something to the Trash of this Mac.');
          },
          () => {},
          undefined,
          undefined,
          undefined,
          dataPath,
        );
        operations.useRemote(
          new RemoteExecutor({
            remote,
            trash: new ServerTrash({ remote }),
            changed: (folders) => refreshed.push([...folders]),
          }),
        );
        services.push(operations);
        return operations;
      };
      const operations = service();
      const place = (file: string) => `viewer-sftp://${id}${path.join(shop, file)}`;
      const run = async (file: string, name: string) => {
        const job = operations.startRemote({ type: 'rename', location: place(file), name });
        await operations.drained();
        return operations.all().find((item) => item.id === job)!;
      };
      /** Starts a rename onto a taken name and answers its prompt once the job stops there. */
      const answered = async (
        from: Operations,
        file: string,
        name: string,
        decision: 'skip' | 'replace',
      ) => {
        const job = from.startRemote({ type: 'rename', location: place(file), name });
        for (;;) {
          const waiting = from.all().find((item) => item.id === job)!;
          if (waiting.status === 'collision') {
            from.resolve(job, decision, false, waiting.revision);
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        await from.drained();
        return from.all().find((item) => item.id === job)!;
      };

      const file = await run('Raport ș 100%.txt', 'Raport final ț.txt');
      const link = await run('latest', 'newest');
      const folder = await run('css', 'styles');
      for (const job of [file, link, folder])
        expect(job.status, job.errors[0]?.message).toBe('completed');
      expect((await readdir(shop)).sort()).toEqual([
        'Raport final ț.txt',
        'newest',
        'styles',
        'taken.txt',
      ]);
      // the link kept its own target, which the folder's rename has left dangling
      expect(await readlink(path.join(shop, 'newest'))).toBe('css/main.css');
      expect(await readFile(path.join(shop, 'styles', 'main.css'), 'utf8')).toBe('body{}');
      // the plane of the folder is told to list again after each rename
      expect(refreshed.flat()).toContain(`viewer-sftp://${id}${shop}`);

      // a taken name waits for the person, who skips it here: nothing changes
      const skipped = await answered(operations, 'newest', 'taken.txt', 'skip');
      expect(skipped).toMatchObject({ status: 'completed', completed: [], undoable: false });
      expect(await readFile(path.join(shop, 'taken.txt'), 'utf8')).toBe('theirs');

      // the folder goes back now
      await operations.undo(folder.id);
      expect(existsSync(path.join(shop, 'css', 'main.css'))).toBe(true);

      // the link's Undo waits for the connection, and stays offered meanwhile
      await remote.request({ type: 'disconnect', id }, person);
      await expect(operations.undo(link.id)).rejects.toThrow('Connect to this server first.');
      expect(operations.all().find((item) => item.id === link.id)!.undoable).toBe(true);
      await remote.request({ type: 'connect', id }, person);
      await operations.undo(link.id);
      expect(await readFile(path.join(shop, 'latest'), 'utf8')).toBe('body{}');

      // the file goes back after Viewer starts again, from its record
      await operations.close();
      const next = service();
      await next.load();
      expect(next.all().find((item) => item.id === file.id)).toMatchObject({
        status: 'completed',
        undoable: true,
      });
      await next.undo(file.id);
      expect((await readdir(shop)).sort()).toEqual([
        'Raport ș 100%.txt',
        'css',
        'latest',
        'taken.txt',
      ]);
      expect(await readFile(path.join(shop, 'Raport ș 100%.txt'), 'utf8')).toBe('raport');
      expect(next.all().some((item) => item.undoable)).toBe(false);

      // Replace: the item that had the name goes to the account's Trash first, and Undo puts the
      // renamed item back, then that one
      const replaced = await answered(next, 'Raport ș 100%.txt', 'taken.txt', 'replace');
      expect(replaced.status, replaced.errors[0]?.message).toBe('completed');
      expect(await readFile(path.join(shop, 'taken.txt'), 'utf8')).toBe('raport');
      expect(existsSync(path.join(shop, 'Raport ș 100%.txt'))).toBe(false);
      await next.undo(replaced.id);
      expect(await readFile(path.join(shop, 'taken.txt'), 'utf8')).toBe('theirs');
      expect(await readFile(path.join(shop, 'Raport ș 100%.txt'), 'utf8')).toBe('raport');
      expect(next.all().some((item) => item.undoable)).toBe(false);
    } finally {
      for (const operations of services) await operations.close();
      await close();
    }
  }, 60_000);

  it('moves a file, a link and a folder to the Trash as jobs and undoes each, also after a restart', async () => {
    const { remote, close } = await session();
    const services: Operations[] = [];
    try {
      const id = await saved(remote, { identityFile: path.join(scratch.root, 'id_plain') });
      await remote.request({ type: 'connect', id }, person);
      const depot = path.join(scratch.home, 'depot');
      await mkdir(path.join(depot, 'css'), { recursive: true });
      await writeFile(path.join(depot, 'css', 'main.css'), 'body{}');
      await writeFile(path.join(depot, 'Raport ș 100%.txt'), 'raport');
      await writeFile(path.join(depot, 'notes.txt'), 'notes');
      await writeFile(path.join(depot, 'draft.txt'), 'draft');
      await symlink('css/main.css', path.join(depot, 'latest'));
      const dataPath = await temporaryRoot('viewer-sshd-operations-');
      const trash = new ServerTrash({ remote });
      const refreshed: string[][] = [];
      const service = () => {
        const operations = new Operations(
          async () => {
            throw new Error('A job on a server moved something to the Trash of this Mac.');
          },
          () => {},
          undefined,
          undefined,
          undefined,
          dataPath,
        );
        operations.useRemote(
          new RemoteExecutor({
            remote,
            trash,
            changed: (folders) => refreshed.push([...folders]),
          }),
        );
        services.push(operations);
        return operations;
      };
      const operations = service();
      const prefix = `viewer-sftp://${id}`;
      const run = async (file: string) => {
        const job = operations.startRemote({
          type: 'trash',
          locations: [prefix + path.join(depot, file)],
        });
        await operations.drained();
        return operations.all().find((item) => item.id === job)!;
      };
      /** Where a job put its item, as a path on the server. */
      const trashed = (job: { completed: { destination?: string }[] }) =>
        job.completed[0]!.destination!.slice(prefix.length);

      const file = await run('Raport ș 100%.txt');
      const note = await run('notes.txt');
      const draft = await run('draft.txt');
      const link = await run('latest');
      const folder = await run('css');
      for (const job of [file, note, draft, link, folder])
        expect(job, job.errors[0]?.message).toMatchObject({
          kind: 'trash',
          status: 'completed',
          undoable: true,
        });
      expect(await readdir(depot)).toEqual([]);
      // each item is in the Trash as it was: the link is still a link, the folder holds its file
      expect(await readFile(trashed(file), 'utf8')).toBe('raport');
      expect(await readlink(trashed(link))).toBe('css/main.css');
      expect(await readFile(path.join(trashed(folder), 'main.css'), 'utf8')).toBe('body{}');
      const root = path.dirname(path.dirname(trashed(file)));
      expect((await lstat(root)).mode & 0o777).toBe(0o700);
      // the plane of the folder is told to list again after each move
      expect(refreshed.flat()).toContain(prefix + depot);

      // the folder goes back now
      await operations.undo(folder.id);
      expect(await readFile(path.join(depot, 'css', 'main.css'), 'utf8')).toBe('body{}');

      // the link's Undo waits for the connection, and stays offered meanwhile
      await remote.request({ type: 'disconnect', id }, person);
      await expect(operations.undo(link.id)).rejects.toThrow('Connect to this server first.');
      expect(operations.all().find((item) => item.id === link.id)!.undoable).toBe(true);
      await remote.request({ type: 'connect', id }, person);
      await operations.undo(link.id);
      expect(await readFile(path.join(depot, 'latest'), 'utf8')).toBe('body{}');

      // the note is put back from the Trash's own list, which ends its job's Undo
      const restored = await trash.restore(id, root, path.basename(trashed(note)));
      expect(restored).toEqual({ from: trashed(note), to: path.join(depot, 'notes.txt') });
      await operations.remotePutBack(prefix + restored.from);
      expect(operations.all().find((item) => item.id === note.id)!.undoable).toBe(false);
      expect(await readFile(path.join(depot, 'notes.txt'), 'utf8')).toBe('notes');

      // a file changed in the Trash stays there, and its Undo stays offered
      await writeFile(trashed(draft), 'draft, edited in the Trash');
      await expect(operations.undo(draft.id)).rejects.toThrow(
        '“draft.txt” changed in the server’s Trash after it was moved there. It stays in the Trash.',
      );
      expect(existsSync(path.join(depot, 'draft.txt'))).toBe(false);
      expect(operations.all().find((item) => item.id === draft.id)!.undoable).toBe(true);

      // the file goes back after Viewer starts again, from its record
      await operations.close();
      const next = service();
      await next.load();
      expect(next.all().find((item) => item.id === file.id)).toMatchObject({
        kind: 'trash',
        status: 'completed',
        undoable: true,
      });
      expect(next.all().find((item) => item.id === note.id)!.undoable).toBeFalsy();
      await next.undo(file.id);
      expect((await readdir(depot)).sort()).toEqual([
        'Raport ș 100%.txt',
        'css',
        'latest',
        'notes.txt',
      ]);
      expect(await readFile(path.join(depot, 'Raport ș 100%.txt'), 'utf8')).toBe('raport');
      // what is left to undo is the move of the file that changed in the Trash, which is still there
      expect(
        next
          .all()
          .filter((item) => item.undoable)
          .map((item) => item.id),
      ).toEqual([draft.id]);
      expect(await readFile(trashed(draft), 'utf8')).toBe('draft, edited in the Trash');
    } finally {
      for (const operations of services) await operations.close();
      await close();
    }
  }, 60_000);

  it('duplicates a file, a link and a folder as jobs, puts a cancelled copy’s part in the Trash, and undoes each', async () => {
    const { remote, close } = await session();
    const services: Operations[] = [];
    try {
      const id = await saved(remote, { identityFile: path.join(scratch.root, 'id_plain') });
      await remote.request({ type: 'connect', id }, person);
      const press = path.join(scratch.home, 'press');
      await mkdir(path.join(press, 'css'), { recursive: true });
      // more than one block of a server-side copy, so a copy can be cancelled part of the way
      const bytes = Buffer.alloc(20_000_000);
      for (let index = 0; index < bytes.length; index++) bytes[index] = index % 251;
      const original = path.join(press, 'Raport ș 100%.bin');
      await writeFile(original, bytes);
      await chmod(original, 0o640);
      await utimes(original, 1_650_000_000, 1_650_000_000);
      await symlink('Raport ș 100%.bin', path.join(press, 'latest'));
      // a folder with a file and a link, its own permissions and a time set after what it holds
      await writeFile(path.join(press, 'css', 'main.css'), 'body{margin:0}');
      await symlink('main.css', path.join(press, 'css', 'latest.css'));
      await chmod(path.join(press, 'css'), 0o750);
      await utimes(path.join(press, 'css'), 1_640_000_000, 1_640_000_000);
      const dataPath = await temporaryRoot('viewer-sshd-operations-');
      const trash = new ServerTrash({ remote });
      /** Called with each report of a copy's bytes, as the worker posts them. */
      let reported: ((bytes: number) => void) | undefined;
      const heard: number[] = [];
      const watched: Pick<RemoteConnections, 'perform'> = {
        perform: (server, lane, request, signal, thumbnail, progress) =>
          remote.perform(server, lane, request, signal, thumbnail, (done) => {
            progress?.(done);
            if (request.type !== 'copy') return;
            heard.push(done);
            reported?.(done);
          }),
      };
      const service = () => {
        const operations = new Operations(
          async () => {
            throw new Error('A job on a server moved something to the Trash of this Mac.');
          },
          () => {},
          undefined,
          undefined,
          undefined,
          dataPath,
        );
        operations.useRemote(new RemoteExecutor({ remote: watched, trash, changed: () => {} }));
        services.push(operations);
        return operations;
      };
      const operations = service();
      const place = (file: string) => `viewer-sftp://${id}${path.join(press, file)}`;
      const run = async (file: string) => {
        const job = operations.startRemote({ type: 'duplicate', locations: [place(file)] });
        await operations.drained();
        return operations.all().find((item) => item.id === job)!;
      };

      const file = await run('Raport ș 100%.bin');
      const link = await run('latest');
      for (const job of [file, link]) expect(job.status, job.errors[0]?.message).toBe('completed');
      expect((await readdir(press)).sort()).toEqual([
        'Raport ș 100% copy.bin',
        'Raport ș 100%.bin',
        'css',
        'latest',
        'latest copy',
      ]);
      const copy = path.join(press, 'Raport ș 100% copy.bin');
      expect((await readFile(copy)).equals(bytes)).toBe(true);
      // the permissions and the time of the original, not those of a new file
      const facts = await lstat(copy);
      expect(facts.mode & 0o777).toBe(0o640);
      expect(Math.floor(facts.mtimeMs / 1000)).toBe(1_650_000_000);
      expect(await readlink(path.join(press, 'latest copy'))).toBe('Raport ș 100%.bin');
      // the worker said how far the copy was while its one request was still running: at most
      // one report every tenth of a second, so a fast copy's last report is short of the whole
      expect(heard.length).toBeGreaterThan(0);
      expect(heard.every((bytes) => bytes > 0 && bytes <= 20_000_000)).toBe(true);
      expect([...heard].sort((one, other) => one - other)).toEqual(heard);
      // the job counts every byte once the copy has its name
      expect(file).toMatchObject({ bytesDone: 20_000_000, bytesTotal: 20_000_000 });

      // the folder with all it holds, made under a hidden name and named once whole
      const folder = await run('css');
      expect(folder.status, folder.errors[0]?.message).toBe('completed');
      const copied = path.join(press, 'css copy');
      expect((await readdir(copied)).sort()).toEqual(['latest.css', 'main.css']);
      expect(await readFile(path.join(copied, 'main.css'), 'utf8')).toBe('body{margin:0}');
      expect(await readlink(path.join(copied, 'latest.css'))).toBe('main.css');
      const folderFacts = await lstat(copied);
      expect(folderFacts.mode & 0o777).toBe(0o750);
      expect(Math.floor(folderFacts.mtimeMs / 1000)).toBe(1_640_000_000);

      // a second copy, cancelled once the server holds a part of it
      let second = '';
      reported = () => operations.cancel(second);
      second = operations.startRemote({
        type: 'duplicate',
        locations: [place('Raport ș 100%.bin')],
      });
      await operations.drained();
      reported = undefined;
      const cancelled = operations.all().find((item) => item.id === second)!;
      expect(cancelled.status).toBe('cancelled');
      expect(cancelled.detail).toBe(
        'The part already copied is in the Trash of your account on the server.',
      );
      expect(cancelled.recovery).toBeUndefined();
      // neither "copy 2" nor a hidden part of it is in the folder
      expect((await readdir(press)).sort()).toEqual([
        'Raport ș 100% copy.bin',
        'Raport ș 100%.bin',
        'css',
        'css copy',
        'latest',
        'latest copy',
      ]);
      const parts = (await trash.list(id)).items.filter((item) =>
        item.name.includes('.viewer-copy-'),
      );
      expect(parts).toHaveLength(1);
      expect(parts[0]!.name).toMatch(/^\.Raport ș 100% copy 2\.bin\.viewer-copy-[0-9a-f]{12}$/);
      expect(parts[0]!.original).toBe(path.join(press, parts[0]!.name));

      // the link's copy goes to the Trash now, and the folder's with all it holds
      await operations.undo(link.id);
      expect(existsSync(path.join(press, 'latest copy'))).toBe(false);
      await operations.undo(folder.id);
      expect(existsSync(copied)).toBe(false);

      // the file's copy after Viewer starts again, from its record
      await operations.close();
      const next = service();
      await next.load();
      expect(next.all().find((item) => item.id === file.id)).toMatchObject({
        kind: 'duplicate',
        status: 'completed',
        undoable: true,
      });
      await next.undo(file.id);
      expect((await readdir(press)).sort()).toEqual(['Raport ș 100%.bin', 'css', 'latest']);
      expect((await readFile(original)).equals(bytes)).toBe(true);
      const names = (await trash.list(id)).items.map((item) => item.name);
      expect(names).toContain('Raport ș 100% copy.bin');
      expect(names).toContain('latest copy');
      expect(names).toContain('css copy');
      expect(next.all().some((item) => item.undoable)).toBe(false);
    } finally {
      for (const operations of services) await operations.close();
      await close();
    }
  }, 60_000);

  it('uploads and downloads 20 MB on the transfer lane, moves each way, and undoes each', async () => {
    const { remote, close } = await session();
    let operations: Operations | undefined;
    try {
      const id = await saved(remote, { identityFile: path.join(scratch.root, 'id_plain') });
      await remote.request({ type: 'connect', id }, person);
      const local = await temporaryRoot('viewer-sshd-transfers-');
      const mac = path.join(local, 'mac');
      const macTrash = path.join(local, 'Trash');
      const site = path.join(scratch.home, 'transfers');
      for (const folder of [mac, macTrash, site]) await mkdir(folder);
      const bytes = Buffer.alloc(20_000_000);
      for (let index = 0; index < bytes.length; index++) bytes[index] = (index * 7) % 251;
      const original = path.join(mac, 'Raport ș 100%.bin');
      await writeFile(original, bytes);
      await chmod(original, 0o640);
      await utimes(original, 1_650_000_000, 1_650_000_000);
      const marked: string[] = [];
      const trash = new ServerTrash({ remote });
      operations = new Operations(
        async (file) => {
          const directory = (await lstat(file)).isDirectory();
          const to = path.join(macTrash, path.basename(file));
          await rename(file, to);
          return { path: to, directory };
        },
        () => {},
        undefined,
        undefined,
        undefined,
        path.join(local, 'data'),
      );
      operations.useRemote(new RemoteExecutor({ remote, trash, changed: () => {} }), {
        quarantine: (file) => marked.push(file),
      });
      const place = (file: string) => `viewer-sftp://${id}${path.join(site, file)}`;
      const run = async (request: Parameters<Operations['startRemote']>[0]) => {
        const job = operations!.startRemote(request);
        await operations!.drained();
        return operations!.all().find((item) => item.id === job)!;
      };

      // up, through the worker's transfer lane, and down again into another folder of this Mac
      const up = await run({ type: 'copy', sources: [original], destination: place('') });
      expect(up.status, up.errors[0]?.message).toBe('completed');
      expect(up).toMatchObject({ bytesDone: 20_000_000, bytesTotal: 20_000_000 });
      const sent = path.join(site, 'Raport ș 100%.bin');
      expect((await readFile(sent)).equals(bytes)).toBe(true);
      expect((await lstat(sent)).mode & 0o777).toBe(0o640);
      expect(Math.floor((await lstat(sent)).mtimeMs / 1000)).toBe(1_650_000_000);
      const downloads = path.join(mac, 'Downloads');
      await mkdir(downloads);
      const down = await run({
        type: 'copy',
        sources: [place('Raport ș 100%.bin')],
        destination: downloads,
      });
      expect(down.status, down.errors[0]?.message).toBe('completed');
      expect((await readFile(path.join(downloads, 'Raport ș 100%.bin'))).equals(bytes)).toBe(true);
      expect(marked).toHaveLength(1);

      // a move each way: the original goes to the Trash of its own side
      const notes = path.join(mac, 'notes.txt');
      await writeFile(notes, 'mine');
      const moved = await run({ type: 'move', sources: [notes], destination: place('') });
      expect(moved.status, moved.errors[0]?.message).toBe('completed');
      expect(existsSync(notes)).toBe(false);
      expect(await readdir(macTrash)).toEqual(['notes.txt']);
      const back = await run({
        type: 'move',
        sources: [place('notes.txt')],
        destination: downloads,
      });
      expect(back.status, back.errors[0]?.message).toBe('completed');
      expect(existsSync(path.join(site, 'notes.txt'))).toBe(false);
      // by where it was: in a Trash that holds a “notes.txt” already, its name there is numbered
      const trashed = (await trash.list(id)).items.map((item) => item.original ?? '');
      expect(trashed.some((original) => original.endsWith('/transfers/notes.txt'))).toBe(true);

      // each Undo, the last first
      await operations.undo(back.id);
      expect(await readFile(path.join(site, 'notes.txt'), 'utf8')).toBe('mine');
      await operations.undo(down.id);
      expect(existsSync(path.join(downloads, 'Raport ș 100%.bin'))).toBe(false);
      await operations.undo(up.id);
      expect(existsSync(sent)).toBe(false);
      expect((await readFile(original)).equals(bytes)).toBe(true);
    } finally {
      await operations?.close();
      await close();
    }
  }, 120_000);
});

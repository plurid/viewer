/**
 * Jobs on a server beside the jobs of this Mac (ADR 0007, amended by ADR 0023 and package 8): one
 * operations owner, one record and one job model, with a lane for this Mac and one for each server.
 * A job runs beside the jobs of other lanes and keeps its place among the jobs of its own; exclusive
 * work, quiesce, cancellation, close and a record that cannot be saved cover every lane.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OperationJob } from '../src/domain/contracts';
import { Operations } from '../src/desktop/operations/operations';
import { OperationLog } from '../src/desktop/operations/operation-journal';
import { RemoteExecutor } from '../src/desktop/operations/remote-executor';
import type { RemoteConnections } from '../src/desktop/remote/connections';
import type { RemotePrimitive } from '../src/desktop/remote/session';
import { ServerTrash } from '../src/desktop/remote/server-trash';
import { temporaryRoot } from '../tools/temporary';
import type { FakeSFTPServer } from './support/fake-sftp-server';
import { sftpFixture } from './support/sftp-fixture';
import { performOn } from './support/sftp-perform';
import type { PerformedRequests } from './support/sftp-perform';

const at = (connection: string, file: string) => `viewer-sftp://${connection}${file}`;

/** A point a job stops at until the test lets it go on. */
interface Gate {
  /** Resolves once a job has reached the gate. */
  reached: Promise<void>;
  open(): void;
}
function gate(): Gate & { pass(): Promise<void> } {
  let reach!: () => void;
  let open!: () => void;
  const reached = new Promise<void>((resolve) => (reach = resolve));
  const opened = new Promise<void>((resolve) => (open = resolve));
  return {
    reached,
    open,
    pass: async () => {
      reach();
      await opened;
    },
  };
}

interface Fixture {
  operations: Operations;
  root: string;
  servers: Record<'server01' | 'server02', FakeSFTPServer>;
  performed: Record<'server01' | 'server02', PerformedRequests>;
  /** Stops the first job on this Mac whose item is `file` as it starts, until the gate opens. */
  holdLocal(file: string): Gate;
  /** Stops the next rename of `from` on a server before the server is asked, until it opens. */
  holdRename(connection: 'server01' | 'server02', from: string): Gate;
  job(id: string): OperationJob;
  ended(id: string): Promise<OperationJob>;
  /** Waits for a job to reach a status, as File Operations hears it. */
  until(id: string, status: OperationJob['status']): Promise<OperationJob>;
}

const services: Operations[] = [];
const fakes: FakeSFTPServer[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const service of services.splice(0)) await service.close();
  for (const server of fakes.splice(0)) server.stop();
});

async function fixture(): Promise<Fixture> {
  const connect = async () => {
    const { client, server } = sftpFixture();
    fakes.push(server);
    await client.connect();
    server.directory('/home/site');
    return { server, performed: performOn(client) };
  };
  const one = await connect();
  const two = await connect();
  const performed = { server01: one.performed, server02: two.performed };
  // each connection reaches its own server, as the worker's lanes do
  const remote: Pick<RemoteConnections, 'perform'> = {
    perform: (id, ...rest) => performed[id as 'server01' | 'server02'].perform(id, ...rest),
  };
  const root = await temporaryRoot('viewer-operations-lanes-');
  const holds = new Map<string, Gate & { pass(): Promise<void> }>();
  const operations = new Operations(
    async () => {
      throw new Error('No job here moves anything to the Trash of this Mac.');
    },
    () => {},
    undefined,
    undefined,
    async (files) => {
      for (const file of files) {
        const held = holds.get(file);
        if (!held) continue;
        holds.delete(file);
        await held.pass();
      }
    },
    path.join(root, 'data'),
  );
  operations.useRemote(
    new RemoteExecutor({ remote, trash: new ServerTrash({ remote }), changed: () => {} }),
  );
  services.push(operations);
  const job = (id: string) => operations.all().find((item) => item.id === id)!;
  return {
    operations,
    root,
    servers: { server01: one.server, server02: two.server },
    performed,
    holdLocal: (file) => {
      const held = gate();
      holds.set(file, held);
      return held;
    },
    holdRename: (connection, from) => {
      const held = gate();
      const side = performed[connection];
      const before = side.before;
      let passed = false;
      side.before = async (request: RemotePrimitive) => {
        await before?.(request);
        if (passed || request.type !== 'rename' || request.path !== from) return;
        passed = true;
        await held.pass();
      };
      return held;
    },
    job,
    ended: async (id) => {
      await vi.waitFor(
        () => expect(['queued', 'running', 'collision']).not.toContain(job(id).status),
        {
          timeout: 10_000,
          interval: 5,
        },
      );
      return job(id);
    },
    until: async (id, status) => {
      await vi.waitFor(() => expect(job(id).status).toBe(status), { timeout: 10_000, interval: 5 });
      return job(id);
    },
  };
}

/** A file of this Mac, renamed as a job. */
async function localRename(made: Fixture, name: string, to: string): Promise<string> {
  const file = path.join(made.root, name);
  await writeFile(file, name).catch(() => {});
  return made.operations.start({ kind: 'rename', sources: [file], name: to });
}
const remoteRename = (
  made: Fixture,
  connection: 'server01' | 'server02',
  file: string,
  name: string,
) => made.operations.startRemote({ type: 'rename', location: at(connection, file), name });

describe('a job on a server beside the jobs of this Mac', () => {
  it('runs a job on a server while a job of this Mac is in progress', async () => {
    const made = await fixture();
    made.servers.server01.file('/home/site/notes.txt');
    const held = made.holdLocal(path.join(made.root, 'slow.txt'));
    const local = await localRename(made, 'slow.txt', 'slower.txt');
    await held.reached;
    const remote = remoteRename(made, 'server01', '/home/site/notes.txt', 'ideas.txt');

    expect((await made.ended(remote)).status).toBe('completed');
    // the job of this Mac is still where the test stopped it
    expect(made.job(local).status).toBe('running');
    held.open();
    expect((await made.ended(local)).status).toBe('completed');
    expect(await readFile(path.join(made.root, 'slower.txt'), 'utf8')).toBe('slow.txt');
  });

  it('runs a job of this Mac while a job on a server is in progress', async () => {
    const made = await fixture();
    made.servers.server01.file('/home/site/notes.txt');
    const held = made.holdRename('server01', '/home/site/notes.txt');
    const remote = remoteRename(made, 'server01', '/home/site/notes.txt', 'ideas.txt');
    await held.reached;
    const local = await localRename(made, 'draft.txt', 'final.txt');

    expect((await made.ended(local)).status).toBe('completed');
    expect(made.job(remote).status).toBe('running');
    held.open();
    expect((await made.ended(remote)).status).toBe('completed');
    expect(made.servers.server01.nodes.has('/home/site/ideas.txt')).toBe(true);
  });

  it('runs the jobs of two servers side by side', async () => {
    const made = await fixture();
    made.servers.server01.file('/home/site/notes.txt');
    made.servers.server02.file('/home/site/notes.txt');
    const held = made.holdRename('server01', '/home/site/notes.txt');
    const first = remoteRename(made, 'server01', '/home/site/notes.txt', 'ideas.txt');
    await held.reached;
    const second = remoteRename(made, 'server02', '/home/site/notes.txt', 'ideas.txt');

    expect((await made.ended(second)).status).toBe('completed');
    expect(made.job(first).status).toBe('running');
    held.open();
    expect((await made.ended(first)).status).toBe('completed');
  });

  it('runs a job of this Mac while a job on a server waits at its prompt', async () => {
    const made = await fixture();
    made.servers.server01.file('/home/site/notes.txt');
    made.servers.server01.file('/home/site/taken.txt');
    const remote = remoteRename(made, 'server01', '/home/site/notes.txt', 'taken.txt');
    const asking = await made.until(remote, 'collision');
    const local = await localRename(made, 'draft.txt', 'final.txt');
    expect((await made.ended(local)).status).toBe('completed');
    made.operations.resolve(remote, 'skip', false, asking.revision);
    expect((await made.ended(remote)).status).toBe('completed');
  });
});

describe('the order of the jobs of one lane', () => {
  it('keeps the jobs on one server in the order they were asked for', async () => {
    const made = await fixture();
    made.servers.server01.file('/home/site/a.txt');
    const held = made.holdRename('server01', '/home/site/a.txt');
    const first = remoteRename(made, 'server01', '/home/site/a.txt', 'b.txt');
    await held.reached;
    // the second names what the first makes: it waits for it
    const second = remoteRename(made, 'server01', '/home/site/b.txt', 'c.txt');
    const local = await localRename(made, 'draft.txt', 'final.txt');
    expect((await made.ended(local)).status).toBe('completed');
    expect(made.job(second).status).toBe('queued');
    held.open();
    expect((await made.ended(second)).status).toBe('completed');
    expect(made.job(first).status).toBe('completed');
    expect(made.servers.server01.nodes.has('/home/site/c.txt')).toBe(true);
    // ⌘Z undoes the later one first
    expect(made.job(second).historyOrder!).toBeGreaterThan(made.job(first).historyOrder!);
  });

  it('keeps the jobs of this Mac in the order they were asked for, also behind a server’s job', async () => {
    const made = await fixture();
    made.servers.server01.file('/home/site/notes.txt');
    const held = made.holdLocal(path.join(made.root, 'slow.txt'));
    const first = await localRename(made, 'slow.txt', 'slower.txt');
    await held.reached;
    const second = await localRename(made, 'draft.txt', 'final.txt');
    const remote = remoteRename(made, 'server01', '/home/site/notes.txt', 'ideas.txt');
    const third = await localRename(made, 'other.txt', 'others.txt');
    expect((await made.ended(remote)).status).toBe('completed');
    expect(made.job(second).status).toBe('queued');
    expect(made.job(third).status).toBe('queued');
    held.open();
    for (const id of [first, second, third])
      expect((await made.ended(id)).status).toBe('completed');
    const order = [first, second, third].map((id) => made.job(id).historyOrder!);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});

describe('work that covers every lane', () => {
  it('starts an Undo only once the jobs of every lane have ended', async () => {
    const made = await fixture();
    made.servers.server01.file('/home/site/notes.txt');
    const done = await localRename(made, 'draft.txt', 'final.txt');
    await made.ended(done);
    const held = made.holdRename('server01', '/home/site/notes.txt');
    const remote = remoteRename(made, 'server01', '/home/site/notes.txt', 'ideas.txt');
    await held.reached;
    let undone = false;
    const undo = made.operations.undo(done).then(() => (undone = true));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(undone).toBe(false);
    expect(await readFile(path.join(made.root, 'final.txt'), 'utf8')).toBe('draft.txt');
    held.open();
    await undo;
    expect(made.job(remote).status).toBe('completed');
    expect(await readFile(path.join(made.root, 'draft.txt'), 'utf8')).toBe('draft.txt');
  });

  it('starts no job in any lane while an Undo runs', async () => {
    const made = await fixture();
    made.servers.server01.file('/home/site/notes.txt');
    const remote = remoteRename(made, 'server01', '/home/site/notes.txt', 'ideas.txt');
    await made.ended(remote);
    const held = made.holdRename('server01', '/home/site/ideas.txt');
    const undo = made.operations.undo(remote);
    await held.reached;
    const local = await localRename(made, 'draft.txt', 'final.txt');
    const other = remoteRename(made, 'server02', '/home/site/missing.txt', 'x.txt');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(made.job(local).status).toBe('queued');
    expect(made.job(other).status).toBe('queued');
    held.open();
    await undo;
    expect((await made.ended(local)).status).toBe('completed');
    expect((await made.ended(other)).status).toBe('failed');
  });

  it('runs an Undo beside prompts only when every job in progress waits at one', async () => {
    const made = await fixture();
    made.servers.server01.file('/home/site/notes.txt');
    made.servers.server01.file('/home/site/taken.txt');
    const done = await localRename(made, 'draft.txt', 'final.txt');
    await made.ended(done);
    const asking = remoteRename(made, 'server01', '/home/site/notes.txt', 'taken.txt');
    await made.until(asking, 'collision');
    // in a folder of its own: only its lane, not its paths, keeps the Undo waiting
    await mkdir(path.join(made.root, 'other'));
    const held = made.holdLocal(path.join(made.root, 'other', 'slow.txt'));
    const local = await localRename(made, 'other/slow.txt', 'slower.txt');
    await held.reached;
    let undone = false;
    const undo = made.operations.undo(done).then(() => (undone = true));
    await new Promise((resolve) => setTimeout(resolve, 50));
    // a job of this Mac is in progress, not at a prompt
    expect(undone).toBe(false);
    held.open();
    await made.ended(local);
    // the job on the server still waits at its prompt, over other paths: the Undo runs beside it
    await undo;
    expect(made.job(asking).status).toBe('collision');
    made.operations.resolve(asking, 'skip', false, made.job(asking).revision);
    expect((await made.ended(asking)).status).toBe('completed');
  });

  it('quiesces only the lane a folder is on, and waits for its job', async () => {
    const made = await fixture();
    made.servers.server01.file('/home/site/notes.txt');
    const held = made.holdRename('server01', '/home/site/notes.txt');
    const remote = remoteRename(made, 'server01', '/home/site/notes.txt', 'ideas.txt');
    await held.reached;
    // a folder of this Mac: the job on the server is left alone
    await made.operations.quiesce(made.root);
    expect(made.job(remote).status).toBe('running');
    // the server's connection: its job is cancelled, and waited for
    let quiet = false;
    const quiescing = made.operations.quiesce('viewer-sftp://server01').then(() => (quiet = true));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(quiet).toBe(false);
    held.open();
    await quiescing;
    expect(made.job(remote).status).not.toBe('running');
  });

  it('cancels the job of one lane and leaves the other running', async () => {
    const made = await fixture();
    made.servers.server01.file('/home/site/notes.txt');
    const remoteHeld = made.holdRename('server01', '/home/site/notes.txt');
    const remote = remoteRename(made, 'server01', '/home/site/notes.txt', 'ideas.txt');
    await remoteHeld.reached;
    const localHeld = made.holdLocal(path.join(made.root, 'slow.txt'));
    const local = await localRename(made, 'slow.txt', 'slower.txt');
    await localHeld.reached;
    made.operations.cancel(local);
    localHeld.open();
    expect((await made.ended(local)).status).toBe('cancelled');
    expect(made.job(remote).status).toBe('running');
    remoteHeld.open();
    expect((await made.ended(remote)).status).toBe('completed');
  });

  it('closes only once the job of every lane has ended', async () => {
    const made = await fixture();
    made.servers.server01.file('/home/site/notes.txt');
    const remoteHeld = made.holdRename('server01', '/home/site/notes.txt');
    const remote = remoteRename(made, 'server01', '/home/site/notes.txt', 'ideas.txt');
    await remoteHeld.reached;
    const localHeld = made.holdLocal(path.join(made.root, 'slow.txt'));
    const local = await localRename(made, 'slow.txt', 'slower.txt');
    await localHeld.reached;
    expect(made.operations.pendingCount()).toBe(2);
    let closed = false;
    const closing = made.operations.close().then(() => (closed = true));
    localHeld.open();
    await made.ended(local);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(closed).toBe(false);
    remoteHeld.open();
    await closing;
    expect(made.operations.pendingCount()).toBe(0);
    for (const id of [local, remote]) expect(made.job(id).status).not.toBe('running');
  });

  it('stops every lane when a record cannot be saved', async () => {
    const made = await fixture();
    made.servers.server01.file('/home/site/notes.txt');
    made.servers.server01.file('/home/site/later.txt');
    const held = made.holdRename('server01', '/home/site/notes.txt');
    const remote = remoteRename(made, 'server01', '/home/site/notes.txt', 'ideas.txt');
    await held.reached;
    const behind = remoteRename(made, 'server01', '/home/site/later.txt', 'last.txt');
    vi.spyOn(OperationLog.prototype, 'record').mockRejectedValue(
      Object.assign(new Error('Disk is full'), { code: 'ENOSPC' }),
    );
    const local = await localRename(made, 'draft.txt', 'final.txt');
    expect((await made.ended(local)).errors[0]!.message).toContain('receipts could not be saved');
    // the job on the server in progress is stopped, and the one behind it never starts
    expect(made.job(behind).status).toBe('failed');
    held.open();
    const stopped = await made.ended(remote);
    expect(stopped.status).toBe('failed');
    expect(stopped.errors[0]!.message).toContain('receipts could not be saved');
    // it stopped before the server was asked to rename anything
    expect(made.servers.server01.nodes.has('/home/site/notes.txt')).toBe(true);
    expect(made.servers.server01.nodes.has('/home/site/ideas.txt')).toBe(false);
    expect(
      made.performed.server01.requests.some(
        (request) => request.type === 'rename' && request.path === '/home/site/later.txt',
      ),
    ).toBe(false);
    expect(made.servers.server01.nodes.has('/home/site/later.txt')).toBe(true);
  });
});

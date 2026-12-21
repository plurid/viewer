/**
 * A copy or a move between this Mac and a server beside the jobs of this Mac (ADR 0007, amended by
 * package 9). Jobs of this Mac keep one order among themselves, and the jobs of a server theirs. A
 * transfer shares this Mac's lane with them only by what it reads and changes there: its items,
 * their folders and the folder it copies into. When none of those is, holds or sits inside what a
 * job of this Mac reads or changes, it runs beside that job; when one does, it keeps its place in
 * the order. A folder reached through a link counts as the folder it leads to. Exclusive work,
 * quiesce and cancellation cover every job, beside one another or not.
 */
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { OperationJob } from '../src/domain/contracts';
import type { RemotePrimitive } from '../src/desktop/remote/session';
import { at, transferFixture } from './support/transfer-fixture';
import type { TransferFixture } from './support/transfer-fixture';

/** A point a job stops at until the test lets it go on. */
interface Gate {
  /** Resolves once a job has reached the gate. */
  reached: Promise<void>;
  open(): void;
  pass(): Promise<void>;
}
function gate(): Gate {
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

interface Made extends TransferFixture {
  /** Stops the first job that opens `file` of this Mac, until the gate opens. */
  holdLocal(file: string): Gate;
  /** Stops the next transfer of a file at its first request to the server, until it opens. */
  holdTransfer(type: 'upload' | 'download'): Gate;
  job(id: string): OperationJob;
  until(id: string, status: OperationJob['status']): Promise<OperationJob>;
  /** A job of this Mac that renames `file`, made first, to `to`. */
  rename(file: string, to: string): Promise<string>;
  upload(file: string, folder?: string): string;
}

async function made(): Promise<Made> {
  const holds = new Map<string, Gate>();
  const fixture = await transferFixture(
    {},
    {
      access: async (files) => {
        for (const file of files) {
          const held = holds.get(file);
          if (!held) continue;
          holds.delete(file);
          await held.pass();
        }
      },
    },
  );
  const { operations, performed } = fixture;
  const job = (id: string) => operations.all().find((item) => item.id === id)!;
  return {
    ...fixture,
    holdLocal: (file) => {
      const held = gate();
      holds.set(file, held);
      return held;
    },
    holdTransfer: (type) => {
      const held = gate();
      const before = performed.before;
      let passed = false;
      performed.before = async (request: RemotePrimitive) => {
        await before?.(request);
        if (passed || request.type !== type) return;
        passed = true;
        await held.pass();
      };
      return held;
    },
    job,
    until: async (id, status) => {
      await vi.waitFor(() => expect(job(id).status).toBe(status), { timeout: 10_000, interval: 5 });
      return job(id);
    },
    rename: async (file, to) => {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, path.basename(file)).catch(() => {});
      return operations.start({ kind: 'rename', sources: [file], name: to });
    },
    upload: (file, folder = '/home/site') =>
      operations.startRemote({ type: 'copy', sources: [file], destination: at(folder) }),
  };
}
/** A file of this Mac with its own name as its content. */
async function file(at: string): Promise<string> {
  await mkdir(path.dirname(at), { recursive: true });
  await writeFile(at, path.basename(at));
  return at;
}
const pause = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('a transfer beside the jobs of this Mac', () => {
  it('uploads from one folder while a job of this Mac works in another', async () => {
    const m = await made();
    const notes = await file(path.join(m.mac, 'b', 'notes.txt'));
    const slow = path.join(m.mac, 'a', 'slow.txt');
    const held = m.holdLocal(slow);
    const local = await m.rename(slow, 'slower.txt');
    await held.reached;
    const upload = m.upload(notes);

    expect((await m.until(upload, 'completed')).errors).toEqual([]);
    expect(m.server.bytes('/home/site/notes.txt').toString()).toBe('notes.txt');
    // the job of this Mac is still where the test stopped it
    expect(m.job(local).status).toBe('running');
    held.open();
    expect((await m.until(local, 'completed')).errors).toEqual([]);
  });

  it('runs a job of this Mac in another folder while a download is in progress', async () => {
    const m = await made();
    m.server.file('/home/site/notes.txt', Buffer.from('theirs'));
    const downloads = path.join(m.mac, 'Downloads');
    await mkdir(downloads);
    const held = m.holdTransfer('download');
    const download = m.operations.startRemote({
      type: 'copy',
      sources: [at('/home/site/notes.txt')],
      destination: downloads,
    });
    await held.reached;
    const local = await m.rename(path.join(m.mac, 'a', 'draft.txt'), 'final.txt');

    expect((await m.until(local, 'completed')).errors).toEqual([]);
    expect(m.job(download).status).toBe('running');
    held.open();
    expect((await m.until(download, 'completed')).errors).toEqual([]);
    expect(await readFile(path.join(downloads, 'notes.txt'), 'utf8')).toBe('theirs');
  });

  it('keeps a job of this Mac behind an upload from the same folder', async () => {
    const m = await made();
    const notes = await file(path.join(m.mac, 'a', 'notes.txt'));
    const held = m.holdTransfer('upload');
    const upload = m.upload(notes);
    await held.reached;
    // a rename in the folder the upload reads from: a name it could take, or the item itself
    const local = await m.rename(path.join(m.mac, 'a', 'other.txt'), 'notes copy.txt');
    await pause();
    expect(m.job(local).status).toBe('queued');
    held.open();
    expect((await m.until(upload, 'completed')).errors).toEqual([]);
    expect((await m.until(local, 'completed')).errors).toEqual([]);
  });

  it('keeps a transfer behind a job of this Mac on a folder that holds its item', async () => {
    const m = await made();
    const notes = await file(path.join(m.mac, 'a', 'inner', 'notes.txt'));
    const folder = path.join(m.mac, 'a');
    const held = m.holdLocal(folder);
    const local = await m.operations.start({ kind: 'rename', sources: [folder], name: 'b' });
    await held.reached;
    const upload = m.upload(notes);
    await pause();
    expect(m.job(upload).status).toBe('queued');
    held.open();
    expect((await m.until(local, 'completed')).errors).toEqual([]);
    // the folder now has another name: the upload finds nothing where it was asked to look
    expect((await m.until(upload, 'failed')).errors).toHaveLength(1);
    expect(m.names('/home/site')).toEqual([]);
  });

  it('keeps a transfer behind a job of this Mac that reaches its folder through a link', async () => {
    const m = await made();
    const notes = await file(path.join(m.mac, 'real', 'notes.txt'));
    await symlink(path.join(m.mac, 'real'), path.join(m.mac, 'link'));
    const slow = path.join(m.mac, 'link', 'slow.txt');
    const held = m.holdLocal(slow);
    const local = await m.rename(slow, 'slower.txt');
    await held.reached;
    const upload = m.upload(notes);
    await pause();
    expect(m.job(upload).status).toBe('queued');
    held.open();
    expect((await m.until(local, 'completed')).errors).toEqual([]);
    expect((await m.until(upload, 'completed')).errors).toEqual([]);
  });

  it('keeps a download behind a job of this Mac in the folder it copies into', async () => {
    const m = await made();
    m.server.file('/home/site/notes.txt', Buffer.from('theirs'));
    const downloads = path.join(m.mac, 'Downloads');
    const slow = path.join(downloads, 'slow.txt');
    const held = m.holdLocal(slow);
    const local = await m.rename(slow, 'notes.txt');
    await held.reached;
    const download = m.operations.startRemote({
      type: 'copy',
      sources: [at('/home/site/notes.txt')],
      destination: downloads,
    });
    await pause();
    expect(m.job(download).status).toBe('queued');
    held.open();
    expect((await m.until(local, 'completed')).errors).toEqual([]);
    // the name the rename took is the download's collision, asked once the rename is done
    expect((await m.asking(download)).collision).toBeDefined();
  });
});

describe('the order of the jobs that share what they change', () => {
  it('keeps the jobs of this Mac in their order, also when a transfer is between them', async () => {
    const m = await made();
    const notes = await file(path.join(m.mac, 'a', 'notes.txt'));
    const held = m.holdTransfer('upload');
    const upload = m.upload(notes);
    await held.reached;
    // the first waits for the upload over their folder; the second, in another folder, waits
    // for the first all the same, as the jobs of this Mac keep one order
    const first = await m.rename(path.join(m.mac, 'a', 'draft.txt'), 'final.txt');
    const second = await m.rename(path.join(m.mac, 'c', 'other.txt'), 'others.txt');
    await pause();
    expect(m.job(first).status).toBe('queued');
    expect(m.job(second).status).toBe('queued');
    held.open();
    for (const id of [upload, first, second])
      expect((await m.until(id, 'completed')).errors).toEqual([]);
    const order = [first, second].map((id) => m.job(id).historyOrder!);
    expect(order[1]).toBeGreaterThan(order[0]!);
  });

  it('keeps two transfers to one server in their order, beside a job of this Mac or not', async () => {
    const m = await made();
    const one = await file(path.join(m.mac, 'a', 'one.txt'));
    const two = await file(path.join(m.mac, 'b', 'two.txt'));
    const held = m.holdTransfer('upload');
    const first = m.upload(one);
    await held.reached;
    const second = m.upload(two);
    await pause();
    expect(m.job(second).status).toBe('queued');
    held.open();
    for (const id of [first, second]) expect((await m.until(id, 'completed')).errors).toEqual([]);
    expect(m.names('/home/site')).toEqual(['one.txt', 'two.txt']);
  });
});

describe('work that covers every job', () => {
  it('starts an Undo only once a transfer and the job of this Mac beside it have ended', async () => {
    const m = await made();
    const done = await m.rename(path.join(m.mac, 'c', 'draft.txt'), 'final.txt');
    await m.until(done, 'completed');
    const notes = await file(path.join(m.mac, 'b', 'notes.txt'));
    const slow = path.join(m.mac, 'a', 'slow.txt');
    const local = m.holdLocal(slow);
    const first = await m.rename(slow, 'slower.txt');
    await local.reached;
    const transfer = m.holdTransfer('upload');
    const upload = m.upload(notes);
    await transfer.reached;
    let undone = false;
    const undo = m.operations.undo(done).then(() => (undone = true));
    await pause();
    expect(undone).toBe(false);
    local.open();
    await m.until(first, 'completed');
    await pause();
    // the upload is still in progress
    expect(undone).toBe(false);
    transfer.open();
    await undo;
    expect(m.job(upload).status).toBe('completed');
    expect(await readFile(path.join(m.mac, 'c', 'draft.txt'), 'utf8')).toBe('draft.txt');
  });

  it('cancels a transfer beside a job of this Mac and leaves that job running', async () => {
    const m = await made();
    const notes = await file(path.join(m.mac, 'b', 'notes.txt'));
    const slow = path.join(m.mac, 'a', 'slow.txt');
    const local = m.holdLocal(slow);
    const first = await m.rename(slow, 'slower.txt');
    await local.reached;
    const transfer = m.holdTransfer('upload');
    const upload = m.upload(notes);
    await transfer.reached;
    m.operations.cancel(upload);
    transfer.open();
    expect((await m.until(upload, 'cancelled')).status).toBe('cancelled');
    expect(m.job(first).status).toBe('running');
    local.open();
    expect((await m.until(first, 'completed')).errors).toEqual([]);
    expect(m.names('/home/site')).toEqual([]);
  });

  it('quiesces a folder a transfer reads from, and leaves the job of this Mac beside it', async () => {
    const m = await made();
    const notes = await file(path.join(m.mac, 'b', 'notes.txt'));
    const slow = path.join(m.mac, 'a', 'slow.txt');
    const local = m.holdLocal(slow);
    const first = await m.rename(slow, 'slower.txt');
    await local.reached;
    const transfer = m.holdTransfer('upload');
    const upload = m.upload(notes);
    await transfer.reached;
    let quiet = false;
    const quiescing = m.operations.quiesce(path.join(m.mac, 'b')).then(() => (quiet = true));
    await pause();
    // the transfer is cancelled and waited for; the job in another folder goes on
    expect(quiet).toBe(false);
    transfer.open();
    await quiescing;
    expect(m.job(upload).status).toBe('cancelled');
    expect(m.job(first).status).toBe('running');
    local.open();
    expect((await m.until(first, 'completed')).errors).toEqual([]);
  });
});

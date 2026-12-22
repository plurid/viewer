/**
 * Pause and Resume of a copy: it stops between two blocks with nothing under the final name, goes
 * on from there, and while it stands still other work runs beside it.
 */
import type * as MacFilesModule from '@/desktop/native/macos-files';
import { appendFile, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OperationJob } from '@/domain/contracts';
import { fileCoordination } from '@/desktop/files/file-coordination';
import { Operations } from '@/desktop/operations/operations';
import { temporaryRoot, trashTemporary } from '@tools/temporary';
import { at, pattern, transferFixture } from './support/transfer-fixture';

const claims = vi.hoisted(() => ({ open: new Set<string>() }));
vi.mock('@/desktop/native/macos-files', async (original) => {
  const actual = await original<typeof MacFilesModule>();
  return {
    ...actual,
    macFiles: () => {
      const files = actual.macFiles();
      return Object.defineProperties(Object.create(files), {
        // a volume that cannot clone, so the bytes are streamed
        clone: {
          value: async () => {
            throw Object.assign(new Error('Could not clone the file'), { code: 'ENOTSUP' });
          },
        },
        coordinateStart: {
          value: (id: string, ...rest: [never, string, boolean]) => {
            claims.open.add(id);
            return files.coordinateStart(id, ...rest);
          },
        },
        coordinateEnd: {
          value: (id: string) => {
            claims.open.delete(id);
            return files.coordinateEnd(id);
          },
        },
      });
    },
  };
});

let root = '';
let operations: Operations;
/** Runs as a job reports bytes: where these tests press Pause. */
let moved: (id: string) => void;
beforeEach(async () => {
  root = await temporaryRoot('viewer-copy-pause-');
  for (const folder of ['From', 'To', 'Trash']) await mkdir(path.join(root, folder));
  moved = () => {};
  // every block is reported, however fast it went
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => (now += 100));
  operations = new Operations(
    async (file) => {
      const to = path.join(root, 'Trash', path.basename(file));
      await rename(file, to);
      return { path: to, directory: false };
    },
    () => {},
    (progress) => {
      if (progress.bytesDone > 0) moved(progress.id);
    },
    undefined,
    undefined,
    path.join(root, 'data'),
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  await operations.close();
  await trashTemporary(root);
});

const from = (name: string) => path.join(root, 'From', name);
const to = (name = '') => path.join(root, 'To', name);
const job = (id: string): OperationJob => operations.all().find((item) => item.id === id)!;
const ended = async (id: string) => {
  await vi.waitFor(() => expect(['queued', 'running']).not.toContain(job(id).status), 10_000);
  return job(id);
};
/** Starts a copy of a large file and pauses it at its first block. */
async function pausedCopy(kind: 'copy' | 'move' = 'copy') {
  const bytes = pattern(3_000_000);
  await writeFile(from('big.bin'), bytes);
  let first = true;
  moved = (id) => {
    if (first) void operations.pause(id, true);
    first = false;
  };
  const id = operations.start({ kind, sources: [from('big.bin')], destination: to() });
  await vi.waitFor(() => expect(claims.open.size === 0 && job(id).paused).toBe(true), 10_000);
  return { id, bytes };
}
const visible = async (folder: string) =>
  (await readdir(folder)).filter((name) => !name.startsWith('.'));

describe('a paused copy', () => {
  it('stops with nothing under its name and goes on from where it was', async () => {
    const { id, bytes } = await pausedCopy();
    const at = job(id).bytesDone;
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(bytes.length);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(job(id)).toMatchObject({ status: 'running', paused: true, bytesDone: at });
    expect(await visible(to())).toEqual([]);
    await operations.pause(id, false);
    const done = await ended(id);
    expect(done).toMatchObject({ status: 'completed', bytesDone: bytes.length });
    expect(done.paused).toBeUndefined();
    expect((await readFile(to('big.bin'))).equals(bytes)).toBe(true);
  });

  it('keeps no claim on its file, and refuses one that changed meanwhile', async () => {
    const { id } = await pausedCopy();
    // another app's coordinated save goes through
    await fileCoordination.run([{ path: from('big.bin'), mode: 'write' }], async () =>
      appendFile(from('big.bin'), 'more'),
    );
    await operations.pause(id, false);
    const done = await ended(id);
    expect(done.status).toBe('failed');
    expect(done.errors[0]!.message).toContain('Source changed while copying');
    expect(await visible(to())).toEqual([]);
  });

  it('can be canceled, and leaves nothing behind', async () => {
    const { id } = await pausedCopy();
    operations.cancel(id);
    const done = await ended(id);
    expect(done.status).toBe('cancelled');
    expect(done.paused).toBeUndefined();
    expect(await visible(to())).toEqual([]);
    expect(await visible(path.join(root, 'From'))).toEqual(['big.bin']);
  });

  it('lets other work in the same folders run, and holds back what touches its file', async () => {
    const { id } = await pausedCopy();
    await writeFile(from('other.txt'), 'other');
    const beside = operations.start({ kind: 'trash', sources: [from('other.txt')] });
    expect((await ended(beside)).status).toBe('completed');
    const made = operations.start({ kind: 'mkdir', sources: [], destination: to(), name: 'New' });
    expect((await ended(made)).status).toBe('completed');
    // an Undo is exclusive work, and a text save too
    await operations.undo(beside);
    expect(await visible(path.join(root, 'From'))).toEqual(['big.bin', 'other.txt']);
    const renamed = operations.start({ kind: 'rename', sources: [from('big.bin')], name: 'x.bin' });
    const taken = operations.start({ kind: 'trash', sources: [to()] });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(job(renamed).status).toBe('queued');
    expect(job(taken).status).toBe('queued');
    operations.cancel(taken);
    await operations.pause(id, false);
    expect((await ended(id)).status).toBe('completed');
    expect((await ended(renamed)).status).toBe('completed');
  });

  it('goes on when Viewer waits for the operations to end, as Quit can', async () => {
    const { id } = await pausedCopy();
    await operations.drained();
    expect(job(id).status).toBe('completed');
  });

  it('may be paused while it waits, and then does not begin', async () => {
    await writeFile(from('a.txt'), 'a');
    const id = operations.start({ kind: 'copy', sources: [from('a.txt')], destination: to() });
    await operations.pause(id, true);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(job(id)).toMatchObject({ paused: true, itemsDone: 0 });
    expect(await visible(to())).toEqual([]);
    await operations.pause(id, false);
    expect((await ended(id)).status).toBe('completed');
  });

  it('is not offered for work that cannot stand still', async () => {
    const id = operations.start({ kind: 'mkdir', sources: [], destination: to(), name: 'New' });
    await operations.pause(id, true);
    expect(job(id).paused).toBeUndefined();
    await ended(id);
  });
});

describe('a paused copy with a server', () => {
  it.each(['upload', 'download'] as const)('%s stops between blocks and goes on', async (way) => {
    const fixture = await transferFixture();
    const bytes = pattern(6_000_000);
    const file = path.join(fixture.mac, 'big.bin');
    if (way === 'upload') await writeFile(file, bytes);
    else fixture.server.file('/home/site/big.bin', bytes);
    const service = fixture.operations;
    const perform = fixture.performed.perform;
    let id = '';
    let heard = 0;
    fixture.performed.perform = (connection, lane, request, signal, thumbnail, progress, pause) =>
      perform(
        connection,
        lane,
        request,
        signal,
        thumbnail,
        progress &&
          ((done) => {
            if (!heard) void service.pause(id, true);
            heard = done;
            progress(done);
          }),
        pause,
      );
    id = service.startRemote({
      type: 'copy',
      sources: [way === 'upload' ? file : at('/home/site/big.bin')],
      destination: way === 'upload' ? at('/home/site') : fixture.mac,
    });
    await vi.waitFor(() => expect(heard).toBeGreaterThan(0));
    // what was on its way arrives, and then nothing does
    await new Promise((resolve) => setTimeout(resolve, 150));
    const stopped = heard;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(heard).toBe(stopped);
    expect(stopped).toBeLessThan(bytes.length);
    await service.pause(id, false);
    const done = await fixture.ended(id);
    expect(done).toMatchObject({ status: 'completed', bytesDone: bytes.length, errors: [] });
  });
});

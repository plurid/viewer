/**
 * A name another item has on a server (ADR 0023, package 8): a rename onto it stops at the job's
 * prompt in File Operations, as a job of this Mac does, and the person chooses Skip, Keep Both or
 * Replace. Replace puts the item that had the name in the Trash of the account on the server first,
 * or beside its name under a previous one when that Trash cannot take it, and one Undo puts both
 * back in order. Nothing on a server is replaced in place or removed.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CollisionDecision, OperationJob } from '../src/domain/contracts';
import { asAgent } from '../src/desktop/operations/actor';
import { Operations } from '../src/desktop/operations/operations';
import { RemoteExecutor } from '../src/desktop/operations/remote-executor';
import { previousName, vacatedBefore } from '../src/desktop/operations/remote-replace';
import { ServerTrash } from '../src/desktop/remote/server-trash';
import { temporaryRoot } from '../tools/temporary';
import type { FakeSFTPServer } from './support/fake-sftp-server';
import { sftpFixture } from './support/sftp-fixture';
import { sftpInterop } from './support/sftp-interop';
import type { SFTPInterop } from './support/sftp-interop';
import { performOn } from './support/sftp-perform';
import type { PerformedRequests } from './support/sftp-perform';

const connection = 'server01';
const at = (file: string) => `viewer-sftp://${connection}${file}`;
const when = new Date('2026-12-20T10:11:12Z');
const viewerTrash = '/home/.viewer-trash';
const unusable =
  'Viewer can’t move “taken.txt” to the server’s Trash. The Trash folder of your account on the server is a link, belongs to another account or is open to other accounts. Nothing was removed.';

interface RecordLine {
  t: string;
  receipt: { remoteUndo: Record<string, unknown>[] };
  /** A record's steps on a server, once they changed since its last line. */
  steps?: Record<string, unknown>[];
}

interface Fixture {
  server: FakeSFTPServer;
  operations: Operations;
  trash: ServerTrash;
  performed: PerformedRequests;
  /** Another service over the same records, as after Viewer starts again. */
  again(): Operations;
  /** The job once it has ended. */
  ended(id: string, from?: Operations): Promise<OperationJob>;
  /** The job once it waits at its prompt. */
  asking(id: string, from?: Operations): Promise<OperationJob>;
  /** Answers a job's prompt once it is open, and answers the job once it has ended. */
  answer(id: string, decision: CollisionDecision, from?: Operations): Promise<OperationJob>;
  record(id: string): Promise<RecordLine[]>;
  names(folder: string): string[];
  text(file: string): string;
}
const servers: FakeSFTPServer[] = [];
const services: Operations[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) await service.close();
  // stopping also checks that no removal, replacement or truncation packet was ever sent
  for (const server of servers.splice(0)) server.stop();
});

/** Waits for a job of `operations` to reach `status`, as File Operations hears it change. */
function watcher() {
  const waiting = new Set<() => void>();
  return {
    changed: () => {
      for (const wake of [...waiting]) wake();
    },
    async until(operations: Operations, id: string, status: OperationJob['status']) {
      for (;;) {
        const job = operations.all().find((item) => item.id === id);
        if (job?.status === status) return job;
        await new Promise<void>((resolve) => {
          const wake = () => {
            waiting.delete(wake);
            resolve();
          };
          waiting.add(wake);
        });
      }
    },
  };
}

async function fixture(): Promise<Fixture> {
  const { client, server } = sftpFixture();
  servers.push(server);
  await client.connect();
  const performed = performOn(client);
  const dataPath = await temporaryRoot('viewer-remote-replace-');
  const trash = new ServerTrash({ remote: performed, now: () => when });
  const watch = watcher();
  const make = () => {
    const operations = new Operations(
      async () => {
        throw new Error('A job on a server moved something to the Trash of this Mac.');
      },
      watch.changed,
      undefined,
      undefined,
      undefined,
      dataPath,
    );
    operations.useRemote(new RemoteExecutor({ remote: performed, trash, changed: () => {} }));
    services.push(operations);
    return operations;
  };
  const operations = make();
  server.directory('/home/site');
  const ended = async (id: string, from = operations) => {
    await from.drained();
    return from.all().find((job) => job.id === id)!;
  };
  const asking = (id: string, from = operations) => watch.until(from, id, 'collision');
  return {
    server,
    operations,
    trash,
    performed,
    again: make,
    ended,
    asking,
    answer: async (id, decision, from = operations) => {
      const job = await asking(id, from);
      from.resolve(id, decision, false, job.revision);
      return ended(id, from);
    },
    record: async (id) =>
      (await readFile(path.join(dataPath, 'operation-journal-v2', id + '.rjsonl'), 'utf8'))
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as RecordLine),
    names: (folder) =>
      [...server.nodes.keys()]
        .filter((file) => path.posix.dirname(file) === folder)
        .map((file) => path.posix.basename(file))
        .sort(),
    text: (file) => server.bytes(file).toString(),
  };
}

const rename = (operations: Operations, file: string, name: string) =>
  operations.startRemote({ type: 'rename', location: at(file), name });
const undoable = (operations: Operations, id: string) =>
  !!operations.all().find((item) => item.id === id)!.undoable;

/** Notes to rename onto the name another file has. */
async function taken() {
  const made = await fixture();
  made.server.file('/home/site/notes.txt', Buffer.from('mine'));
  made.server.file('/home/site/taken.txt', Buffer.from('theirs'));
  return made;
}

describe('renaming onto a name another item has on a server', () => {
  it('stops at the job’s prompt in File Operations and changes nothing while it waits', async () => {
    const { server, operations, asking, ended, names, text } = await taken();
    const id = rename(operations, '/home/site/notes.txt', 'taken.txt');
    const job = await asking(id);

    expect(job).toMatchObject({ kind: 'rename', status: 'collision' });
    // Replace is offered: the job's collision says nothing against it
    expect(job.collision).toEqual({
      source: at('/home/site/notes.txt'),
      destination: at('/home/site/taken.txt'),
    });
    expect(operations.pendingCount()).toBe(1);
    expect(names('/home/site')).toEqual(['notes.txt', 'taken.txt']);
    expect(server.renameEvents).toEqual([]);

    // Cancel at the prompt ends the job, still with nothing changed
    operations.cancel(id);
    expect(await ended(id)).toMatchObject({ status: 'cancelled', errors: [], undoable: false });
    expect(names('/home/site')).toEqual(['notes.txt', 'taken.txt']);
    expect(text('/home/site/taken.txt')).toBe('theirs');
    expect(server.renameEvents).toEqual([]);
  });

  it('leaves both items as they are when the person skips', async () => {
    const { server, operations, answer, names } = await taken();
    const job = await answer(rename(operations, '/home/site/notes.txt', 'taken.txt'), 'skip');
    expect(job).toMatchObject({
      status: 'completed',
      completed: [],
      errors: [],
      undoable: false,
      itemsDone: 1,
    });
    expect(job.recovery).toBeUndefined();
    expect(names('/home/site')).toEqual(['notes.txt', 'taken.txt']);
    expect(server.renameEvents).toEqual([]);
  });

  it('gives the item a free name beside the other one for Keep Both, with an Undo', async () => {
    const { server, operations, answer, names, text } = await taken();
    server.file('/home/site/taken copy.txt');
    const id = rename(operations, '/home/site/notes.txt', 'taken.txt');
    const job = await answer(id, 'keep-both');
    expect(job).toMatchObject({
      status: 'completed',
      undoable: true,
      completed: [
        { source: at('/home/site/notes.txt'), destination: at('/home/site/taken copy 2.txt') },
      ],
    });
    expect(names('/home/site')).toEqual(['taken copy 2.txt', 'taken copy.txt', 'taken.txt']);
    expect(text('/home/site/taken copy 2.txt')).toBe('mine');
    await operations.undo(id);
    expect(names('/home/site')).toEqual(['notes.txt', 'taken copy.txt', 'taken.txt']);
  });

  it('keeps a folder’s whole name for Keep Both, as a folder on this Mac does', async () => {
    const { server, operations, answer, names } = await fixture();
    server.directory('/home/site/drafts');
    server.directory('/home/site/site.v2');
    const job = await answer(rename(operations, '/home/site/drafts', 'site.v2'), 'keep-both');
    expect(job.status).toBe('completed');
    expect(names('/home/site')).toEqual(['site.v2', 'site.v2 copy']);
  });

  it('never offers another spelling of the item’s own name, which may name the item itself', async () => {
    const { server, operations, ended, names } = await fixture();
    server.file('/home/site/notes.txt', Buffer.from('mine'));
    server.file('/home/site/Notes.txt', Buffer.from('theirs'));
    const job = await ended(rename(operations, '/home/site/notes.txt', 'Notes.txt'));
    expect(job.status).toBe('failed');
    expect(job.errors[0]!.message).toBe(
      'Another item is already named “Notes.txt” in this folder.',
    );
    expect(names('/home/site')).toEqual(['Notes.txt', 'notes.txt']);
    expect(server.renameEvents).toEqual([]);
  });
});

describe('replacing an item on a server', () => {
  it('moves the item that had the name to the Trash there first, then renames, with one Undo for both', async () => {
    const { operations, performed, trash, answer, record, names, text } = await taken();
    const renames: [string, string][] = [];
    performed.before = (request) => {
      if (request.type === 'rename') renames.push([request.path, request.to]);
    };
    const id = rename(operations, '/home/site/notes.txt', 'taken.txt');
    const job = await answer(id, 'replace');

    expect(job).toMatchObject({
      status: 'completed',
      undoable: true,
      errors: [],
      completed: [{ source: at('/home/site/notes.txt'), destination: at('/home/site/taken.txt') }],
    });
    expect(names('/home/site')).toEqual(['taken.txt']);
    expect(text('/home/site/taken.txt')).toBe('mine');
    expect(renames).toEqual([
      ['/home/site/taken.txt', `${viewerTrash}/files/taken.txt`],
      ['/home/site/notes.txt', '/home/site/taken.txt'],
    ]);
    expect(await trash.list(connection)).toMatchObject({
      items: [{ name: 'taken.txt', original: '/home/site/taken.txt', kind: 'file' }],
    });
    // the item put aside is in the record before the renamed one
    const steps = (await record(id)).at(-1)!.receipt.remoteUndo;
    expect(steps).toHaveLength(2);
    expect(steps[0]).toMatchObject({
      from: at(`${viewerTrash}/files/taken.txt`),
      to: at('/home/site/taken.txt'),
    });
    expect(steps[1]).toMatchObject({
      from: at('/home/site/taken.txt'),
      to: at('/home/site/notes.txt'),
    });

    // Undo: the renamed item goes back first, then the one it replaced
    await operations.undo(id);
    expect(undoable(operations, id)).toBe(false);
    expect(names('/home/site')).toEqual(['notes.txt', 'taken.txt']);
    expect(text('/home/site/notes.txt')).toBe('mine');
    expect(text('/home/site/taken.txt')).toBe('theirs');
    expect(renames.slice(2)).toEqual([
      ['/home/site/taken.txt', '/home/site/notes.txt'],
      [`${viewerTrash}/files/taken.txt`, '/home/site/taken.txt'],
    ]);
  });

  it('records the step that puts the item back before the server renames anything onto its name', async () => {
    const { operations, performed, answer, record } = await taken();
    const id = rename(operations, '/home/site/notes.txt', 'taken.txt');
    let steps: number | undefined;
    performed.before = async (request) => {
      if (request.type !== 'rename' || request.path !== '/home/site/notes.txt') return;
      const lines = await record(id);
      steps = lines.findLast((line) => line.t === 'remote-undo')?.steps?.length;
    };
    await answer(id, 'replace');
    expect(steps).toBe(1);
  });

  it('replaces a folder with all it holds, and puts it back whole', async () => {
    const { server, operations, answer, names } = await fixture();
    server.directory('/home/site/build');
    server.directory('/home/site/public');
    server.file('/home/site/public/index.html', Buffer.from('old'));
    server.directory('/home/site/public/css');
    const id = rename(operations, '/home/site/build', 'public');
    expect((await answer(id, 'replace')).status).toBe('completed');
    expect(names('/home/site')).toEqual(['public']);
    expect(names(`${viewerTrash}/files/public`)).toEqual(['css', 'index.html']);
    await operations.undo(id);
    expect(names('/home/site')).toEqual(['build', 'public']);
    expect(names('/home/site/public')).toEqual(['css', 'index.html']);
  });

  it('keeps the item that had the name beside it when the Trash there cannot take it, and says so', async () => {
    const { server, operations, answer, names, text } = await taken();
    server.file('/home/site/taken (previous).txt', Buffer.from('older'));
    // the one Trash this account could have is open to other accounts
    server.directory(viewerTrash, 0o40755);
    const id = rename(operations, '/home/site/notes.txt', 'taken.txt');
    const job = await answer(id, 'replace');

    expect(job).toMatchObject({ status: 'completed', undoable: true });
    expect(job.errors).toEqual([
      {
        path: at('/home/site/taken (previous 2).txt'),
        message: `${unusable} “taken.txt” was kept beside it as “taken (previous 2).txt”.`,
      },
    ]);
    expect(names('/home/site')).toEqual([
      'taken (previous 2).txt',
      'taken (previous).txt',
      'taken.txt',
    ]);
    expect(text('/home/site/taken.txt')).toBe('mine');
    expect(text('/home/site/taken (previous 2).txt')).toBe('theirs');

    await operations.undo(id);
    expect(names('/home/site')).toEqual(['notes.txt', 'taken (previous).txt', 'taken.txt']);
    expect(text('/home/site/taken.txt')).toBe('theirs');
  });

  it('keeps the item that had the name when it changed after Replace was chosen', async () => {
    const { server, operations, asking, ended, trash, names, text } = await taken();
    const id = rename(operations, '/home/site/notes.txt', 'taken.txt');
    const job = await asking(id);
    server.nodes.get('/home/site/taken.txt')!.attrs.mtime = 1_800_000_000;
    operations.resolve(id, 'replace', false, job.revision);
    const done = await ended(id);

    expect(done).toMatchObject({ status: 'failed', undoable: false });
    expect(done.errors[0]!.message).toBe(
      '“taken.txt” changed on the server after Replace was chosen, so it was kept.',
    );
    expect(names('/home/site')).toEqual(['notes.txt', 'taken.txt']);
    expect(text('/home/site/taken.txt')).toBe('theirs');
    expect(server.renameEvents).toEqual([]);
    expect((await trash.list(connection)).items).toEqual([]);
  });

  it('puts the item that had the name back when the server would not rename the other onto it', async () => {
    const { operations, performed, answer, names, text } = await taken();
    const perform = performed.perform;
    const renames: string[] = [];
    performed.perform = async (...request) => {
      const [, , ask] = request;
      if (ask.type === 'rename') renames.push(ask.path);
      if (ask.type === 'rename' && ask.path === '/home/site/notes.txt')
        throw Object.assign(new Error('Permission denied'), { code: 'EACCES' });
      return perform(...request);
    };
    const id = rename(operations, '/home/site/notes.txt', 'taken.txt');
    const job = await answer(id, 'replace');

    expect(job).toMatchObject({ status: 'failed', undoable: false });
    expect(job.errors[0]!.message).toBe('Permission denied');
    expect(names('/home/site')).toEqual(['notes.txt', 'taken.txt']);
    expect(text('/home/site/taken.txt')).toBe('theirs');
    expect(names(`${viewerTrash}/files`)).toEqual([]);
    // out of the Trash again once the other item could not take the name
    expect(renames.at(-1)).toBe(`${viewerTrash}/files/taken.txt`);
  });

  it('says where the item that had the name is when another item took the name meanwhile', async () => {
    const { server, operations, performed, answer, names, text } = await taken();
    performed.before = (request) => {
      if (request.type === 'rename' && request.path === '/home/site/notes.txt')
        server.file('/home/site/taken.txt', Buffer.from('a third'));
    };
    const id = rename(operations, '/home/site/notes.txt', 'taken.txt');
    const job = await answer(id, 'replace');

    expect(job).toMatchObject({ status: 'failed', undoable: true });
    expect(job.errors[0]!.message).toMatch(
      /“taken\.txt” is in the Trash of your account on the server; Undo puts it back\.$/,
    );
    expect(names('/home/site')).toEqual(['notes.txt', 'taken.txt']);
    expect(text('/home/site/taken.txt')).toBe('a third');
    expect(text(`${viewerTrash}/files/taken.txt`)).toBe('theirs');
    // its Undo waits for the name to be free, and takes nothing that has it
    await expect(operations.undo(id)).rejects.toThrow(
      'Another item is now named “taken.txt” in that folder. Rename it, then put “taken.txt” back.',
    );
    expect(text('/home/site/taken.txt')).toBe('a third');
    expect(undoable(operations, id)).toBe(true);
  });

  it('takes the name when the server renamed the item and the answer never came', async () => {
    const { operations, performed, answer, names, text } = await taken();
    const perform = performed.perform;
    performed.perform = async (...request) => {
      const [, , ask] = request;
      const reply = await perform(...request);
      if (ask.type === 'rename' && ask.path === '/home/site/notes.txt')
        throw Object.assign(new Error('The server did not answer in time.'), { code: 'ETIMEDOUT' });
      return reply;
    };
    const id = rename(operations, '/home/site/notes.txt', 'taken.txt');
    const job = await answer(id, 'replace');
    expect(job).toMatchObject({ status: 'completed', undoable: true, errors: [] });
    expect(names('/home/site')).toEqual(['taken.txt']);
    performed.perform = perform;
    await operations.undo(id);
    expect(names('/home/site')).toEqual(['notes.txt', 'taken.txt']);
    expect(text('/home/site/taken.txt')).toBe('theirs');
  });

  it('puts the item back when the person cancels at the rename, and changes nothing', async () => {
    const { operations, performed, answer, names, text } = await taken();
    let id = '';
    performed.before = (request) => {
      if (request.type === 'rename' && request.path === '/home/site/notes.txt')
        operations.cancel(id);
    };
    id = rename(operations, '/home/site/notes.txt', 'taken.txt');
    const job = await answer(id, 'replace');
    expect(job).toMatchObject({ status: 'cancelled', undoable: false });
    expect(names('/home/site')).toEqual(['notes.txt', 'taken.txt']);
    expect(text('/home/site/taken.txt')).toBe('theirs');
    expect(names(`${viewerTrash}/files`)).toEqual([]);
  });
});

describe('undoing a Replace on a server', () => {
  const replaced = async () => {
    const made = await taken();
    const id = rename(made.operations, '/home/site/notes.txt', 'taken.txt');
    const job = await made.answer(id, 'replace');
    expect(job.status, job.errors[0]?.message).toBe('completed');
    return { ...made, id };
  };

  it('changes nothing and stays offered when the item that had the name changed in the Trash', async () => {
    const { server, operations, id, names, text } = await replaced();
    server.nodes.get(`${viewerTrash}/files/taken.txt`)!.attrs.mtime = 1_800_000_000;
    const renames = server.renameEvents.length;
    await expect(operations.undo(id)).rejects.toThrow(
      '“taken.txt” changed in the server’s Trash after it was moved there. It stays in the Trash.',
    );
    // every step was checked first: the renamed item did not go back alone
    expect(server.renameEvents).toHaveLength(renames);
    expect(names('/home/site')).toEqual(['taken.txt']);
    expect(text('/home/site/taken.txt')).toBe('mine');
    expect(undoable(operations, id)).toBe(true);
  });

  it('changes nothing when the item that took the name changed', async () => {
    const { server, operations, id, names } = await replaced();
    server.nodes.get('/home/site/taken.txt')!.attrs.mtime = 1_800_000_000;
    await expect(operations.undo(id)).rejects.toThrow(
      '“taken.txt” changed on the server after it was renamed, so it keeps this name.',
    );
    expect(names('/home/site')).toEqual(['taken.txt']);
    expect(names(`${viewerTrash}/files`)).toEqual(['taken.txt']);
    expect(undoable(operations, id)).toBe(true);
  });

  it('is still offered after Viewer starts again, and puts both back', async () => {
    const { operations, again, id, names, text } = await replaced();
    await operations.close();
    const next = again();
    await next.load();
    expect(next.all().find((job) => job.id === id)).toMatchObject({ undoable: true });
    await next.undo(id);
    expect(names('/home/site')).toEqual(['notes.txt', 'taken.txt']);
    expect(text('/home/site/taken.txt')).toBe('theirs');
  });

  it('finishes an Undo whose answer was lost with the connection', async () => {
    const { server, operations, performed, id, names } = await replaced();
    const perform = performed.perform;
    performed.perform = async (...request) => {
      const reply = await perform(...request);
      const [, , ask] = request;
      if (ask.type === 'rename' && ask.to === '/home/site/taken.txt')
        throw new Error('The connection to the server was lost.');
      return reply;
    };
    await expect(operations.undo(id)).rejects.toThrow('The connection to the server was lost.');
    expect(undoable(operations, id)).toBe(true);
    performed.perform = perform;
    const renames = server.renameEvents.length;
    await operations.undo(id);
    expect(server.renameEvents).toHaveLength(renames);
    expect(undoable(operations, id)).toBe(false);
    expect(names('/home/site')).toEqual(['notes.txt', 'taken.txt']);
  });
});

describe('who may Replace on a server', () => {
  it('refuses an agent the prompt’s answer, so an agent never replaces anything there', async () => {
    const { operations, asking, ended, names } = await taken();
    const id = rename(operations, '/home/site/notes.txt', 'taken.txt');
    const job = await asking(id);
    for (const decision of ['replace', 'keep-both', 'skip'] as const)
      expect(() => asAgent(() => operations.resolve(id, decision, false, job.revision))).toThrow(
        'Agents need a separate Trash review for each removal.',
      );
    expect(names('/home/site')).toEqual(['notes.txt', 'taken.txt']);
    operations.cancel(id);
    expect((await ended(id)).status).toBe('cancelled');
  });
});

describe('the names a Replace on a server uses', () => {
  it('names an item kept beside its name as a volume without a Trash does on this Mac', () => {
    expect(previousName('notes.txt', 1, false)).toBe('notes (previous).txt');
    expect(previousName('notes.txt', 2, false)).toBe('notes (previous 2).txt');
    expect(previousName('site.v2', 1, true)).toBe('site.v2 (previous)');
  });

  it('counts a name as free when an earlier step of the same Undo empties it', () => {
    const trashStep = {
      from: at(`${viewerTrash}/files/taken.txt`),
      to: at('/home/site/taken.txt'),
      trash: { info: `${viewerTrash}/info/taken.txt.trashinfo`, trashed: 0, proof: emptyProof },
    };
    const renameStep = {
      from: at('/home/site/taken.txt'),
      to: at('/home/site/notes.txt'),
      mode: 0o100644,
      size: 4,
      modified: 0,
    };
    expect(vacatedBefore([trashStep, renameStep], 0)).toBe(true);
    expect(vacatedBefore([trashStep, renameStep], 1)).toBe(false);
    expect(vacatedBefore([renameStep, trashStep], 0)).toBe(false);
  });
});
const emptyProof = { entries: [], complete: true };

const real = process.env.VIEWER_TEST_SFTP_SERVER === '1' && existsSync('/usr/libexec/sftp-server');
describe.runIf(real)('OpenSSH sftp-server', () => {
  const sessions: SFTPInterop[] = [];
  afterEach(async () => {
    for (const session of sessions.splice(0)) await session.stop();
  });

  it('replaces a file and a folder through the Trash, and undoes each in order', async () => {
    const session = await sftpInterop();
    sessions.push(session);
    await session.client.connect();
    const { root } = session;
    const watch = watcher();
    const operations = new Operations(
      async () => {},
      watch.changed,
      undefined,
      undefined,
      undefined,
      await temporaryRoot('viewer-remote-replace-'),
    );
    services.push(operations);
    const performed = performOn(session.client, root);
    operations.useRemote(
      new RemoteExecutor({
        remote: performed,
        trash: new ServerTrash({ remote: performed }),
        changed: () => {},
      }),
    );
    const site = path.join(root, 'site');
    await mkdir(path.join(site, 'public', 'css'), { recursive: true });
    await mkdir(path.join(site, 'build'), { recursive: true });
    await writeFile(path.join(site, 'public', 'index.html'), 'old');
    await writeFile(path.join(site, 'build', 'index.html'), 'new');
    await writeFile(path.join(site, 'Raport ș 100%.txt'), 'mine');
    await writeFile(path.join(site, 'taken.txt'), 'theirs');
    const place = (file: string) => `viewer-sftp://${connection}${path.join(root, file)}`;
    const replace = async (file: string, name: string) => {
      const id = operations.startRemote({ type: 'rename', location: place(file), name });
      const job = await watch.until(operations, id, 'collision');
      operations.resolve(id, 'replace', false, job.revision);
      await operations.drained();
      return operations.all().find((item) => item.id === id)!;
    };

    const file = await replace('site/Raport ș 100%.txt', 'taken.txt');
    const folder = await replace('site/build', 'public');
    for (const job of [file, folder]) expect(job.status, job.errors[0]?.message).toBe('completed');
    expect((await readdir(site)).sort()).toEqual(['public', 'taken.txt']);
    expect(await readFile(path.join(site, 'taken.txt'), 'utf8')).toBe('mine');
    expect(await readFile(path.join(site, 'public', 'index.html'), 'utf8')).toBe('new');
    const trashed = path.join(root, '.viewer-trash', 'files');
    expect((await readdir(trashed)).sort()).toEqual(['public', 'taken.txt']);

    for (const job of [folder, file]) await operations.undo(job.id);
    expect((await readdir(site)).sort()).toEqual([
      'Raport ș 100%.txt',
      'build',
      'public',
      'taken.txt',
    ]);
    expect(await readFile(path.join(site, 'taken.txt'), 'utf8')).toBe('theirs');
    expect(await readFile(path.join(site, 'public', 'index.html'), 'utf8')).toBe('old');
    expect(await readdir(trashed)).toEqual([]);
    // a Replace renames: nothing is removed or written over on the server
    const asked = new Set(session.requests.map((request) => request.kind));
    expect(asked.has('rename')).toBe(true);
  });
});

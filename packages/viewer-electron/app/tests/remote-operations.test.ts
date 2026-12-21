/**
 * Operations on a server (ADR 0023, packages 7 and 8): a rename in a server folder, and a move to
 * the Trash of the account there, is a job of the one operations queue, kept in a record of its own
 * kind, and undone only after every check. Nothing on a server is replaced or deleted.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, readlink, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { OperationJob } from '../src/domain/contracts';
import { asAgent } from '../src/desktop/operations/actor';
import { Operations } from '../src/desktop/operations/operations';
import { RemoteExecutor } from '../src/desktop/operations/remote-executor';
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

interface Fixture {
  server: FakeSFTPServer;
  operations: Operations;
  /** The Trash of the account on the server, as its own list reaches it. */
  trash: ServerTrash;
  performed: PerformedRequests;
  dataPath: string;
  /** The folders told to list again, in order. */
  refreshed: string[][];
  notices: string[];
  /** Another service over the same records, as after Viewer starts again. */
  again(): Operations;
  /** The job once it has ended. */
  ended(id: string, from?: Operations): Promise<OperationJob>;
  records(): Promise<string[]>;
  names(folder: string): string[];
}
const servers: FakeSFTPServer[] = [];
const services: Operations[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) await service.close();
  // stopping also checks that no removal, replacement or truncation packet was ever sent
  for (const server of servers.splice(0)) server.stop();
});

async function fixture(): Promise<Fixture> {
  const { client, server } = sftpFixture();
  servers.push(server);
  await client.connect();
  const performed = performOn(client);
  const dataPath = await temporaryRoot('viewer-remote-operations-');
  const refreshed: string[][] = [];
  const notices: string[] = [];
  const trash = new ServerTrash({ remote: performed, now: () => when });
  const make = () => {
    const operations = new Operations(
      async () => {
        throw new Error('A job on a server moved something to the Trash of this Mac.');
      },
      () => {},
      undefined,
      undefined,
      undefined,
      dataPath,
      undefined,
      (message) => notices.push(message),
    );
    operations.useRemote(
      new RemoteExecutor({
        remote: performed,
        trash,
        changed: (folders) => refreshed.push([...folders]),
      }),
    );
    services.push(operations);
    return operations;
  };
  const operations = make();
  server.directory('/home/site');
  return {
    server,
    operations,
    trash,
    performed,
    dataPath,
    refreshed,
    notices,
    again: make,
    ended: async (id, from = operations) => {
      await from.drained();
      return from.all().find((job) => job.id === id)!;
    },
    records: async () => (await readdir(path.join(dataPath, 'operation-journal-v2'))).sort(),
    names: (folder) =>
      [...server.nodes.keys()]
        .filter((file) => path.dirname(file) === folder)
        .map((file) => path.basename(file))
        .sort(),
  };
}
const rename = (operations: Operations, file: string, name: string) =>
  operations.startRemote({ type: 'rename', location: at(file), name });
const moveToTrash = (operations: Operations, file: string) =>
  operations.startRemote({ type: 'trash', locations: [at(file)] });

describe('renaming an item of a server folder', () => {
  it('renames it as a job with an Undo, recorded apart from the jobs of this Mac', async () => {
    const { server, operations, ended, records, names, refreshed, dataPath } = await fixture();
    server.file('/home/site/notes.txt', Buffer.from('twelve bytes'));
    const id = rename(operations, '/home/site/notes.txt', 'ideas.txt');
    const job = await ended(id);

    expect(job).toMatchObject({
      kind: 'rename',
      status: 'completed',
      undoable: true,
      sources: [at('/home/site/notes.txt')],
      completed: [{ source: at('/home/site/notes.txt'), destination: at('/home/site/ideas.txt') }],
      errors: [],
      itemsDone: 1,
      itemsTotal: 1,
    });
    expect(job.recovery).toBeUndefined();
    expect(names('/home/site')).toEqual(['ideas.txt']);
    expect(server.bytes('/home/site/ideas.txt').toString()).toBe('twelve bytes');
    expect(refreshed).toEqual([[at('/home/site'), at('/home/site')]]);
    // older builds read `.jsonl` only, so they leave this record alone
    expect(await records()).toEqual([id + '.rjsonl']);
    const record = JSON.parse(
      await readFile(path.join(dataPath, 'operation-journal-v2', id + '.rjsonl'), 'utf8'),
    );
    expect(record.receipt.undo).toEqual([]);
    expect(record.receipt.remoteUndo).toEqual([
      {
        from: at('/home/site/ideas.txt'),
        to: at('/home/site/notes.txt'),
        mode: 0o100644,
        size: 12,
        modified: 1_700_000_000,
        owner: 1000,
        group: 1000,
      },
    ]);
    expect(record.receipt.intent).toBeUndefined();
  });

  it('records where the item is going before it asks the server', async () => {
    const { server, operations, performed, ended, dataPath } = await fixture();
    server.file('/home/site/notes.txt');
    let recorded: string | undefined;
    performed.before = async (request) => {
      if (request.type !== 'rename') return;
      const [name] = await readdir(path.join(dataPath, 'operation-journal-v2'));
      recorded = await readFile(path.join(dataPath, 'operation-journal-v2', name!), 'utf8');
    };
    await ended(rename(operations, '/home/site/notes.txt', 'ideas.txt'));
    // the job's first record, already on disk, holds the intent and no step yet
    const lines = recorded!.split('\n').filter(Boolean);
    expect(lines).toHaveLength(1);
    const { receipt } = JSON.parse(lines[0]!);
    expect(receipt.intent).toEqual({
      source: at('/home/site/notes.txt'),
      destination: at('/home/site/ideas.txt'),
    });
    expect(receipt.remoteUndo).toEqual([]);
    expect(receipt.job.status).toBe('running');
  });

  it('renames a link itself and a folder with what it holds', async () => {
    const { server, operations, ended, names } = await fixture();
    server.file('/home/site/target.txt', Buffer.from('kept'));
    server.link('/home/site/pointer', '/home/site/target.txt');
    server.directory('/home/site/drafts');
    server.file('/home/site/drafts/one.txt', Buffer.from('1'));

    expect((await ended(rename(operations, '/home/site/pointer', 'shortcut'))).status).toBe(
      'completed',
    );
    expect((await ended(rename(operations, '/home/site/drafts', 'final'))).status).toBe(
      'completed',
    );
    expect(names('/home/site')).toEqual(['final', 'shortcut', 'target.txt']);
    expect(server.nodes.get('/home/site/shortcut')!.target).toBe('/home/site/target.txt');
    expect(server.bytes('/home/site/final/one.txt').toString()).toBe('1');
  });

  it('acts in the folder the server resolves, when the plane came through a link', async () => {
    const { server, operations, ended, names, refreshed } = await fixture();
    server.directory('/srv');
    server.directory('/srv/real');
    server.file('/srv/real/a.txt');
    server.link('/home/site/shared', '/srv/real');
    const job = await ended(rename(operations, '/home/site/shared/a.txt', 'b.txt'));
    // the item is the one asked for; where it went is named as the server resolves it
    expect(job.completed).toEqual([
      { source: at('/home/site/shared/a.txt'), destination: at('/srv/real/b.txt') },
    ]);
    expect(names('/srv/real')).toEqual(['b.txt']);
    expect(refreshed.at(-1)).toEqual([at('/srv/real'), at('/home/site/shared')]);
  });

  // a name another item has stops at a prompt instead (tests/remote-replace.test.ts)
  it.each([
    [
      'a name with a slash',
      'a/b',
      'Enter a name the server can use: without “/”, and not “.” or “..”.',
    ],
    ['its own name', 'notes.txt', 'Enter a different name.'],
  ])('refuses %s and changes nothing', async (_case, name, message) => {
    const { server, operations, ended, names } = await fixture();
    server.file('/home/site/notes.txt', Buffer.from('mine'));
    server.file('/home/site/taken.txt', Buffer.from('theirs'));
    let id: string;
    try {
      id = rename(operations, '/home/site/notes.txt', name);
    } catch (error) {
      // a name no server takes never becomes a job
      expect(name).toBe('a/b');
      expect(error).toBeInstanceOf(Error);
      expect(operations.all()).toEqual([]);
      return;
    }
    const job = await ended(id);
    expect(job.status).toBe('failed');
    expect(job.undoable).toBe(false);
    // nothing was asked of the server, so there is no place to look at afterwards
    expect(job.recovery).toBeUndefined();
    expect(job.errors).toEqual([{ path: at('/home/site/notes.txt'), message }]);
    expect(names('/home/site')).toEqual(['notes.txt', 'taken.txt']);
    expect(server.bytes('/home/site/taken.txt').toString()).toBe('theirs');
    expect(server.renameEvents).toEqual([]);
  });

  it.each([
    [
      'the home folder',
      '/home',
      'elsewhere',
      'The server or your account there needs this folder.',
    ],
    [
      'a folder that holds the Trash',
      '/home/.local',
      'local',
      'This folder holds the Trash of your account on the server.',
    ],
    [
      'an item of the Trash',
      '/home/.viewer-trash/files/old.txt',
      'new.txt',
      'The server or your account there needs this folder.',
    ],
    [
      'an item that would take the name of the Trash',
      '/home/stand-in',
      '.viewer-trash',
      'The server or your account there needs this folder.',
    ],
    ['a system folder', '/etc', 'etc2', 'The server or your account there needs this folder.'],
  ])('leaves %s under its name', async (_case, file, name, reason) => {
    const { server, operations, ended } = await fixture();
    server.directory('/etc');
    server.directory('/home/.local');
    server.directory('/home/.local/share');
    server.directory('/home/.local/share/Trash', 0o40700);
    server.directory('/home/.viewer-trash', 0o40700);
    server.directory('/home/.viewer-trash/files', 0o40700);
    server.file('/home/.viewer-trash/files/old.txt');
    server.directory('/home/stand-in');
    const before = [...server.nodes.keys()].sort();
    const job = await ended(rename(operations, file, name));
    expect(job.status).toBe('failed');
    expect(job.errors[0]!.message).toBe(`“${path.basename(file)}” keeps its name. ${reason}`);
    expect([...server.nodes.keys()].sort()).toEqual(before);
    expect(server.renameEvents).toEqual([]);
  });

  it('names both places when the server would not rename the item', async () => {
    const { server, operations, performed, ended, names } = await fixture();
    server.file('/home/site/notes.txt');
    const perform = performed.perform;
    performed.perform = async (...request) => {
      if (request[2].type === 'rename') throw new Error('Permission denied');
      return perform(...request);
    };
    const job = await ended(rename(operations, '/home/site/notes.txt', 'ideas.txt'));
    expect(job.status).toBe('failed');
    expect(job.undoable).toBe(false);
    expect(job.errors).toEqual([
      { path: at('/home/site/notes.txt'), message: 'Permission denied' },
    ]);
    expect(job.recovery).toEqual({
      source: at('/home/site/notes.txt'),
      destination: at('/home/site/ideas.txt'),
    });
    expect(names('/home/site')).toEqual(['notes.txt']);
  });

  it('says an item is gone when it left the folder first', async () => {
    const { operations, ended } = await fixture();
    const job = await ended(rename(operations, '/home/site/missing.txt', 'found.txt'));
    expect(job.status).toBe('failed');
    expect(job.errors[0]!.message).toBe('“missing.txt” is no longer in its folder on the server.');
  });

  it('fails with the request to connect when the connection is closed', async () => {
    const { server, operations, performed, ended, names } = await fixture();
    server.file('/home/site/notes.txt');
    performed.perform = async () => {
      throw Object.assign(new Error('Connect to this server first.'), {
        code: 'VIEWER_REMOTE_DISCONNECTED',
      });
    };
    const job = await ended(rename(operations, '/home/site/notes.txt', 'ideas.txt'));
    expect(job.status).toBe('failed');
    expect(job.errors[0]!.message).toBe('Connect to this server first.');
    expect(names('/home/site')).toEqual(['notes.txt']);
  });

  it('is cancelled with its server when the connection is put away', async () => {
    const { server, operations, performed, ended, names } = await fixture();
    server.file('/home/site/notes.txt');
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    performed.before = async (request) => {
      if (request.type === 'home') await held;
    };
    const id = rename(operations, '/home/site/notes.txt', 'ideas.txt');
    // what a disconnect asks of the queue: the jobs of that server stop before it goes
    const quiesced = operations.quiesce(`viewer-sftp://${connection}`);
    release();
    await quiesced;
    const job = await ended(id);
    expect(job.status).toBe('cancelled');
    expect(job.undoable).toBe(false);
    expect(names('/home/site')).toEqual(['notes.txt']);
  });
});

describe('moving an item of a server folder to the Trash there', () => {
  const record = async (dataPath: string, id: string) =>
    (await readFile(path.join(dataPath, 'operation-journal-v2', id + '.rjsonl'), 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));

  it('moves it as a job with an Undo, whose record holds the proof of what was moved', async () => {
    const { server, operations, ended, records, names, refreshed, dataPath } = await fixture();
    server.file('/home/site/notes.txt', Buffer.from('twelve bytes'));
    const id = moveToTrash(operations, '/home/site/notes.txt');
    const job = await ended(id);

    expect(job).toMatchObject({
      kind: 'trash',
      status: 'completed',
      undoable: true,
      sources: [at('/home/site/notes.txt')],
      completed: [
        { source: at('/home/site/notes.txt'), destination: at(`${viewerTrash}/files/notes.txt`) },
      ],
      errors: [],
      itemsDone: 1,
      itemsTotal: 1,
    });
    expect(job.recovery).toBeUndefined();
    expect(names('/home/site')).toEqual([]);
    expect(server.bytes(`${viewerTrash}/files/notes.txt`).toString()).toBe('twelve bytes');
    expect(refreshed).toEqual([[at('/home/site'), at('/home/site')]]);
    // one record, of the kind only a build that knows servers reads
    expect(await records()).toEqual([id + '.rjsonl']);
    const lines = await record(dataPath, id);
    expect(lines).toHaveLength(1);
    expect(lines[0].receipt.undo).toEqual([]);
    expect(lines[0].receipt.intent).toBeUndefined();
    expect(lines[0].receipt.remoteUndo).toEqual([
      {
        from: at(`${viewerTrash}/files/notes.txt`),
        to: at('/home/site/notes.txt'),
        trash: {
          info: `${viewerTrash}/info/notes.txt.trashinfo`,
          trashed: when.getTime(),
          proof: {
            complete: true,
            entries: [expect.objectContaining({ kind: 'file', size: '12' })],
          },
        },
      },
    ]);
  });

  it('records where the item is going before it writes anything on the server', async () => {
    const { server, operations, performed, ended, dataPath } = await fixture();
    server.file('/home/site/notes.txt');
    // the Trash is there already, so the first thing written is the item's Trash record
    for (const folder of [viewerTrash, `${viewerTrash}/files`, `${viewerTrash}/info`])
      server.directory(folder, 0o40700);
    const recorded: string[][] = [];
    performed.before = async (request) => {
      if (request.type !== 'write' && request.type !== 'rename') return;
      const [name] = await readdir(path.join(dataPath, 'operation-journal-v2'));
      const text = await readFile(path.join(dataPath, 'operation-journal-v2', name!), 'utf8');
      recorded.push([request.type, text]);
    };
    await ended(moveToTrash(operations, '/home/site/notes.txt'));
    expect(recorded.map(([type]) => type)).toEqual(['write', 'rename']);
    for (const [, text] of recorded) {
      const lines = text!.split('\n').filter(Boolean);
      expect(lines).toHaveLength(1);
      const { receipt } = JSON.parse(lines[0]!);
      expect(receipt.intent).toEqual({
        source: at('/home/site/notes.txt'),
        destination: at(`${viewerTrash}/files/notes.txt`),
      });
      expect(receipt.remoteUndo).toEqual([]);
      expect(receipt.job.status).toBe('running');
    }
  });

  it('moves a folder with what it holds, and a link without what it points to', async () => {
    const { server, operations, ended, names } = await fixture();
    server.directory('/home/site/drafts');
    server.file('/home/site/drafts/one.txt', Buffer.from('1'));
    server.file('/home/site/target.txt', Buffer.from('kept'));
    server.link('/home/site/pointer', '/home/site/target.txt');
    for (const file of ['/home/site/drafts', '/home/site/pointer'])
      expect((await ended(moveToTrash(operations, file))).status).toBe('completed');
    expect(names('/home/site')).toEqual(['target.txt']);
    expect(server.bytes(`${viewerTrash}/files/drafts/one.txt`).toString()).toBe('1');
    expect(server.nodes.get(`${viewerTrash}/files/pointer`)?.kind).toBe('symlink');
    expect(server.bytes('/home/site/target.txt').toString()).toBe('kept');
  });

  it('fails without a change, and names no place to look at, when the item must stay', async () => {
    const { server, operations, ended, names, records, dataPath } = await fixture();
    server.file('/home/site/notes.txt');
    // the one Trash this account could have is open to other accounts
    server.directory(viewerTrash, 0o40755);
    const before = [...server.nodes.keys()].sort();
    const id = moveToTrash(operations, '/home/site/notes.txt');
    const job = await ended(id);
    expect(job).toMatchObject({ kind: 'trash', status: 'failed', errorCount: 1 });
    expect(job.undoable).toBeFalsy();
    expect(job.errors[0]!.message).toContain(
      'Viewer can’t move “notes.txt” to the server’s Trash.',
    );
    expect(job.recovery).toBeUndefined();
    expect([...server.nodes.keys()].sort()).toEqual(before);
    expect(names('/home/site')).toEqual(['notes.txt']);
    expect(await records()).toEqual([id + '.rjsonl']);
    expect((await record(dataPath, id)).at(-1).receipt.remoteUndo).toEqual([]);
  });

  it('says where the Trash record is when the server then refuses the move', async () => {
    const { server, operations, performed, ended } = await fixture();
    server.file('/home/site/notes.txt', Buffer.from('still here'));
    performed.before = (request) => {
      // another program takes the name between Viewer's look and its rename
      if (request.type === 'rename') server.file(request.to, Buffer.from('theirs'));
    };
    const job = await ended(moveToTrash(operations, '/home/site/notes.txt'));
    expect(job.status).toBe('failed');
    expect(job.undoable).toBeFalsy();
    expect(job.errors[0]!.message).toContain(`${viewerTrash}/info/notes.txt.trashinfo`);
    // the two places the item may be, for a person to look at
    expect(job.recovery).toEqual({
      source: at('/home/site/notes.txt'),
      destination: at(`${viewerTrash}/files/notes.txt`),
    });
    expect(server.bytes('/home/site/notes.txt').toString()).toBe('still here');
    expect(server.bytes(`${viewerTrash}/files/notes.txt`).toString()).toBe('theirs');
  });

  it('refuses an agent, at the start and at Undo', async () => {
    const { server, operations, ended, names } = await fixture();
    server.file('/home/site/notes.txt');
    expect(() => asAgent(() => moveToTrash(operations, '/home/site/notes.txt'))).toThrow(
      'Server folders are available only to the person using Viewer.',
    );
    expect(operations.all()).toEqual([]);
    expect(names('/home/site')).toEqual(['notes.txt']);
    const id = moveToTrash(operations, '/home/site/notes.txt');
    await ended(id);
    expect(() => asAgent(() => operations.undo(id))).toThrow(
      'Agents need a separate Trash review for each removal.',
    );
    expect(names('/home/site')).toEqual([]);
  });
});

describe('undoing a move to a server’s Trash', () => {
  const moved = async () => {
    const made = await fixture();
    made.server.directory('/home/site/css');
    made.server.file('/home/site/css/main.css', Buffer.from('body{}'));
    const id = moveToTrash(made.operations, '/home/site/css');
    await made.ended(id);
    return { ...made, id };
  };
  const undoable = (operations: Operations, id: string) =>
    !!operations.all().find((item) => item.id === id)!.undoable;

  it('puts the item back, keeps its Trash record and offers no second Undo', async () => {
    const { server, operations, id, names, refreshed, records, dataPath } = await moved();
    await operations.undo(id);
    expect(undoable(operations, id)).toBe(false);
    expect(server.bytes('/home/site/css/main.css').toString()).toBe('body{}');
    expect(names(`${viewerTrash}/files`)).toEqual([]);
    expect(names(`${viewerTrash}/info`)).toEqual(['css.trashinfo']);
    expect(refreshed.at(-1)).toEqual([at('/home/site')]);
    await expect(operations.undo(id)).rejects.toThrow('This operation cannot be undone.');
    // the finished record is one line again, with no step and no proof left
    expect(await records()).toEqual([id + '.rjsonl']);
    const text = await readFile(
      path.join(dataPath, 'operation-journal-v2', id + '.rjsonl'),
      'utf8',
    );
    expect(text.split('\n').filter(Boolean)).toHaveLength(1);
    expect(JSON.parse(text).receipt.remoteUndo).toEqual([]);
  });

  it('is still offered after Viewer starts again', async () => {
    const { server, operations, again, id } = await moved();
    await operations.close();
    const next = again();
    await next.load();
    expect(next.all().find((item) => item.id === id)).toMatchObject({
      kind: 'trash',
      status: 'completed',
      undoable: true,
    });
    await next.undo(id);
    expect(server.bytes('/home/site/css/main.css').toString()).toBe('body{}');
    expect(undoable(next, id)).toBe(false);
  });

  it.each([
    [
      'a file in it changed',
      (server: FakeSFTPServer) =>
        server.file(`${viewerTrash}/files/css/main.css`, Buffer.from('x')),
      '“css” changed in the server’s Trash after it was moved there. It stays in the Trash.',
    ],
    [
      'it is no longer in the Trash',
      (server: FakeSFTPServer) => {
        for (const file of [...server.nodes.keys()])
          if (file.startsWith(`${viewerTrash}/files/css`)) server.nodes.delete(file);
      },
      '“css” is no longer in the server’s Trash.',
    ],
    [
      'its name was taken',
      (server: FakeSFTPServer) => server.directory('/home/site/css'),
      'Another item is now named “css” in that folder. Rename it, then put “css” back.',
    ],
  ])('changes nothing and stays offered when %s', async (_what, change, message) => {
    const { server, operations, id } = await moved();
    change(server);
    const before = [...server.nodes.keys()].sort();
    const renames = server.renameEvents.length;
    await expect(operations.undo(id)).rejects.toThrow(message);
    expect([...server.nodes.keys()].sort()).toEqual(before);
    expect(server.renameEvents).toHaveLength(renames);
    expect(undoable(operations, id)).toBe(true);
  });

  it('stays offered while the connection is closed, with the request to connect', async () => {
    const { server, operations, performed, id } = await moved();
    const perform = performed.perform;
    performed.perform = async () => {
      throw Object.assign(new Error('Connect to this server first.'), {
        code: 'VIEWER_REMOTE_DISCONNECTED',
      });
    };
    await expect(operations.undo(id)).rejects.toThrow('Connect to this server first.');
    expect(undoable(operations, id)).toBe(true);
    performed.perform = perform;
    await operations.undo(id);
    expect(server.nodes.has('/home/site/css/main.css')).toBe(true);
  });

  it('finds an Undo done when its answer was lost with the connection', async () => {
    const { server, operations, performed, id } = await moved();
    const perform = performed.perform;
    performed.perform = async (...request) => {
      const reply = await perform(...request);
      // the server renamed the item, and the connection dropped before it said so
      if (request[2].type === 'rename') throw new Error('The connection to the server was lost.');
      return reply;
    };
    await expect(operations.undo(id)).rejects.toThrow('The connection to the server was lost.');
    expect(server.nodes.has('/home/site/css/main.css')).toBe(true);
    expect(undoable(operations, id)).toBe(true);

    performed.perform = perform;
    const renames = server.renameEvents.length;
    await operations.undo(id);
    expect(server.renameEvents).toHaveLength(renames);
    expect(undoable(operations, id)).toBe(false);
  });

  it('is no longer offered once the item was put back from the Trash’s own list', async () => {
    const { server, operations, trash, again, ended, id, records, dataPath } = await moved();
    server.file('/home/site/notes.txt');
    const other = moveToTrash(operations, '/home/site/notes.txt');
    await ended(other);
    const restored = await trash.restore(connection, viewerTrash, 'css');
    expect(restored).toEqual({ from: `${viewerTrash}/files/css`, to: '/home/site/css' });
    // only the job whose item it was hears of it
    await operations.remotePutBack(at(restored.from));
    expect(undoable(operations, id)).toBe(false);
    expect(undoable(operations, other)).toBe(true);
    await expect(operations.undo(id)).rejects.toThrow('This operation cannot be undone.');
    expect(server.bytes('/home/site/css/main.css').toString()).toBe('body{}');
    expect(await records()).toEqual([id + '.rjsonl', other + '.rjsonl'].sort());
    const text = await readFile(
      path.join(dataPath, 'operation-journal-v2', id + '.rjsonl'),
      'utf8',
    );
    expect(JSON.parse(text.split('\n').filter(Boolean).at(-1)!).receipt.remoteUndo).toEqual([]);
    // and it stays so after Viewer starts again
    await operations.close();
    const next = again();
    await next.load();
    expect(undoable(next, id)).toBe(false);
    expect(undoable(next, other)).toBe(true);
  });

  it('leaves every job as it is when an item of another program was put back', async () => {
    const { server, operations, ended, id } = await moved();
    server.file('/home/site/notes.txt');
    const renamed = rename(operations, '/home/site/notes.txt', 'ideas.txt');
    await ended(renamed);
    await operations.remotePutBack(at(`${viewerTrash}/files/another`));
    await operations.remotePutBack(at('/home/site/css'));
    expect(undoable(operations, id)).toBe(true);
    // a rename is not a move to the Trash, whatever place is named
    await operations.remotePutBack(at('/home/site/ideas.txt'));
    expect(undoable(operations, renamed)).toBe(true);
  });
});

describe('who may start a job on a server', () => {
  it('keeps every server location out of the ordinary start', async () => {
    const { server, operations, names } = await fixture();
    server.file('/home/site/notes.txt');
    expect(() =>
      operations.start({ kind: 'rename', sources: [at('/home/site/notes.txt')], name: 'x.txt' }),
    ).toThrow('This location is on a server.');
    expect(() =>
      operations.start({
        kind: 'move',
        sources: ['/Users/Shared/a.txt'],
        destination: at('/home/site'),
      }),
    ).toThrow('This location is on a server.');
    expect(operations.all()).toEqual([]);
    expect(names('/home/site')).toEqual(['notes.txt']);
  });

  it('refuses an agent, at the start and at Undo', async () => {
    const { server, operations, ended, names } = await fixture();
    server.file('/home/site/notes.txt');
    expect(() => asAgent(() => rename(operations, '/home/site/notes.txt', 'x.txt'))).toThrow(
      'Server folders are available only to the person using Viewer.',
    );
    expect(operations.all()).toEqual([]);
    const id = rename(operations, '/home/site/notes.txt', 'ideas.txt');
    await ended(id);
    expect(() => asAgent(() => operations.undo(id))).toThrow(
      'Agents need a separate Trash review for each removal.',
    );
    expect(names('/home/site')).toEqual(['ideas.txt']);
  });

  it('has no server jobs in a build without server connections', async () => {
    const dataPath = await temporaryRoot('viewer-remote-operations-');
    const operations = new Operations(
      async () => {},
      () => {},
      undefined,
      undefined,
      undefined,
      dataPath,
    );
    services.push(operations);
    expect(() =>
      operations.startRemote({ type: 'rename', location: at('/home/a.txt'), name: 'b.txt' }),
    ).toThrow('Server connections are not available in this build.');
  });
});

describe('undoing a rename on a server', () => {
  it('renames the item back and offers no second Undo', async () => {
    const { server, operations, ended, names, refreshed, records, dataPath } = await fixture();
    server.file('/home/site/notes.txt', Buffer.from('twelve bytes'));
    const id = rename(operations, '/home/site/notes.txt', 'ideas.txt');
    await ended(id);
    await operations.undo(id);

    const job = operations.all().find((item) => item.id === id)!;
    expect(job.undoable).toBe(false);
    expect(job.redoable).toBeFalsy();
    expect(names('/home/site')).toEqual(['notes.txt']);
    expect(server.bytes('/home/site/notes.txt').toString()).toBe('twelve bytes');
    expect(refreshed.at(-1)).toEqual([at('/home/site'), at('/home/site')]);
    await expect(operations.undo(id)).rejects.toThrow('This operation cannot be undone.');
    // the finished record is one line again, with no step left
    expect(await records()).toEqual([id + '.rjsonl']);
    const text = await readFile(
      path.join(dataPath, 'operation-journal-v2', id + '.rjsonl'),
      'utf8',
    );
    expect(text.split('\n').filter(Boolean)).toHaveLength(1);
    expect(JSON.parse(text).receipt.remoteUndo).toEqual([]);
  });

  it('is still offered after Viewer starts again', async () => {
    const { server, operations, again, ended, names } = await fixture();
    server.file('/home/site/notes.txt');
    const id = rename(operations, '/home/site/notes.txt', 'ideas.txt');
    await ended(id);
    await operations.close();

    const next = again();
    await next.load();
    const job = next.all().find((item) => item.id === id)!;
    expect(job).toMatchObject({ status: 'completed', undoable: true });
    await next.undo(id);
    expect(names('/home/site')).toEqual(['notes.txt']);
  });

  it('keeps a folder’s Undo when items came and went inside it', async () => {
    const { server, operations, ended, names } = await fixture();
    server.directory('/home/site/drafts');
    const id = rename(operations, '/home/site/drafts', 'final');
    await ended(id);
    server.file('/home/site/final/added.txt');
    server.nodes.get('/home/site/final')!.attrs.mtime = 1_700_000_500;
    await operations.undo(id);
    expect(names('/home/site')).toEqual(['drafts']);
    expect(server.nodes.has('/home/site/drafts/added.txt')).toBe(true);
  });

  it.each([
    [
      'the item changed since',
      (server: FakeSFTPServer) => {
        server.file('/home/site/ideas.txt', Buffer.from('another length'));
      },
      '“ideas.txt” changed on the server after it was renamed, so it keeps this name.',
    ],
    [
      'the item was written again in the same length',
      (server: FakeSFTPServer) => {
        server.nodes.get('/home/site/ideas.txt')!.attrs.mtime = 1_700_000_001;
      },
      '“ideas.txt” changed on the server after it was renamed, so it keeps this name.',
    ],
    [
      'the item became a folder',
      (server: FakeSFTPServer) => {
        server.directory('/home/site/ideas.txt');
      },
      '“ideas.txt” changed on the server after it was renamed, so it keeps this name.',
    ],
    [
      'the item is gone',
      (server: FakeSFTPServer) => {
        server.nodes.delete('/home/site/ideas.txt');
      },
      '“ideas.txt” is no longer in its folder on the server.',
    ],
    [
      'another item took the earlier name',
      (server: FakeSFTPServer) => {
        server.file('/home/site/notes.txt', Buffer.from('newer'));
      },
      'Another item is now named “notes.txt” in that folder. Rename it, then undo this.',
    ],
    [
      'a dangling link took the earlier name',
      (server: FakeSFTPServer) => {
        server.link('/home/site/notes.txt', '/nowhere');
      },
      'Another item is now named “notes.txt” in that folder. Rename it, then undo this.',
    ],
  ])('changes nothing and stays offered when %s', async (_case, change, message) => {
    const { server, operations, ended } = await fixture();
    server.file('/home/site/notes.txt', Buffer.from('twelve bytes'));
    const id = rename(operations, '/home/site/notes.txt', 'ideas.txt');
    await ended(id);
    change(server);
    const before = [...server.nodes.keys()].sort();
    const renames = server.renameEvents.length;

    await expect(operations.undo(id)).rejects.toThrow(message);
    expect([...server.nodes.keys()].sort()).toEqual(before);
    expect(server.renameEvents).toHaveLength(renames);
    expect(operations.all().find((item) => item.id === id)!.undoable).toBe(true);
  });

  it('does not follow a link put where the folder was', async () => {
    const { server, operations, ended } = await fixture();
    server.directory('/home/site/box');
    server.file('/home/site/box/notes.txt');
    const id = rename(operations, '/home/site/box/notes.txt', 'ideas.txt');
    await ended(id);
    // the folder is moved away and a link to another place takes its name
    server.directory('/home/elsewhere');
    server.nodes.set('/home/elsewhere/ideas.txt', server.nodes.get('/home/site/box/ideas.txt')!);
    server.nodes.delete('/home/site/box/ideas.txt');
    server.nodes.delete('/home/site/box');
    server.link('/home/site/box', '/home/elsewhere');

    await expect(operations.undo(id)).rejects.toThrow(
      'The folder “ideas.txt” was renamed in is no longer on the server.',
    );
    expect(server.nodes.has('/home/elsewhere/ideas.txt')).toBe(true);
    expect(server.nodes.has('/home/elsewhere/notes.txt')).toBe(false);
  });

  it('stays offered while the connection is closed, with the request to connect', async () => {
    const { server, operations, performed, ended, names } = await fixture();
    server.file('/home/site/notes.txt');
    const id = rename(operations, '/home/site/notes.txt', 'ideas.txt');
    await ended(id);
    const perform = performed.perform;
    performed.perform = async () => {
      throw Object.assign(new Error('Connect to this server first.'), {
        code: 'VIEWER_REMOTE_DISCONNECTED',
      });
    };
    await expect(operations.undo(id)).rejects.toThrow('Connect to this server first.');
    expect(operations.all().find((item) => item.id === id)!.undoable).toBe(true);

    performed.perform = perform;
    await operations.undo(id);
    expect(names('/home/site')).toEqual(['notes.txt']);
  });

  it('finds an Undo done when its answer was lost with the connection', async () => {
    const { server, operations, performed, ended, names } = await fixture();
    server.file('/home/site/notes.txt', Buffer.from('twelve bytes'));
    const id = rename(operations, '/home/site/notes.txt', 'ideas.txt');
    await ended(id);
    const perform = performed.perform;
    performed.perform = async (...request) => {
      const reply = await perform(...request);
      // the server renamed the item, and the connection dropped before it said so
      if (request[2].type === 'rename') throw new Error('The connection to the server was lost.');
      return reply;
    };
    await expect(operations.undo(id)).rejects.toThrow('The connection to the server was lost.');
    expect(names('/home/site')).toEqual(['notes.txt']);
    expect(operations.all().find((item) => item.id === id)!.undoable).toBe(true);

    performed.perform = perform;
    const renames = server.renameEvents.length;
    await operations.undo(id);
    expect(server.renameEvents).toHaveLength(renames);
    expect(operations.all().find((item) => item.id === id)!.undoable).toBe(false);
    expect(names('/home/site')).toEqual(['notes.txt']);
  });
});

describe('the record of a job on a server', () => {
  it('keeps an interrupted rename as a failed job that says where to look', async () => {
    const { server, operations, performed, again, dataPath } = await fixture();
    server.file('/home/site/notes.txt');
    let stopped = () => {};
    const reached = new Promise<void>((resolve) => (stopped = resolve));
    performed.before = async (request) => {
      if (request.type !== 'rename') return;
      stopped();
      // Viewer ends here: the server is never asked, and the job never settles
      await new Promise(() => {});
    };
    const id = rename(operations, '/home/site/notes.txt', 'ideas.txt');
    await reached;
    services.splice(services.indexOf(operations), 1);

    const next = again();
    await next.load();
    const job = next.all().find((item) => item.id === id)!;
    expect(job.status).toBe('failed');
    expect(job.undoable).toBe(false);
    expect(job.recovery).toEqual({
      source: at('/home/site/notes.txt'),
      destination: at('/home/site/ideas.txt'),
    });
    expect(job.errors.at(-1)!.message).toContain('Interrupted operation.');
    expect(await readdir(path.join(dataPath, 'operation-journal-v2'))).toEqual([id + '.rjsonl']);
  });

  it('does not read a server location from a record of this Mac’s jobs', async () => {
    const { server, operations, again, ended, dataPath, notices } = await fixture();
    server.file('/home/site/notes.txt');
    const id = rename(operations, '/home/site/notes.txt', 'ideas.txt');
    await ended(id);
    await operations.close();
    // the same lines under the name of a local record
    const folder = path.join(dataPath, 'operation-journal-v2');
    const text = await readFile(path.join(folder, id + '.rjsonl'), 'utf8');
    const other = '11111111-2222-4333-8444-555555555555';
    await writeFile(path.join(folder, other + '.jsonl'), text.replaceAll(id, other));

    const next = again();
    await next.load();
    expect(next.all().map((job) => job.id)).toEqual([id]);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain('couldn’t be read');
    const kept = (await readdir(folder)).sort();
    expect(kept).toHaveLength(2);
    expect(kept.some((name) => name.startsWith(other + '.jsonl.unreadable-'))).toBe(true);
  });

  it('keeps a record it cannot read beside the others, and says so', async () => {
    const { again, dataPath, notices, operations } = await fixture();
    await operations.load();
    const folder = path.join(dataPath, 'operation-journal-v2');
    const name = '11111111-2222-4333-8444-555555555555.rjsonl';
    await writeFile(path.join(folder, name), '{"t":"start","sequence":1,"receipt":{}}\n');
    const next = again();
    await next.load();
    expect(next.all()).toEqual([]);
    expect(notices).toHaveLength(1);
    expect((await readdir(folder)).some((kept) => kept.startsWith(name + '.unreadable-'))).toBe(
      true,
    );
  });
});

const real = process.env.VIEWER_TEST_SFTP_SERVER === '1' && existsSync('/usr/libexec/sftp-server');
describe.runIf(real)('OpenSSH sftp-server', () => {
  const sessions: SFTPInterop[] = [];
  afterEach(async () => {
    for (const session of sessions.splice(0)) await session.stop();
  });

  it('renames a file, a link and a folder, asks about a taken name, and undoes each', async () => {
    const session = await sftpInterop();
    sessions.push(session);
    await session.client.connect();
    const { root } = session;
    const operations = new Operations(
      async () => {},
      () => {},
      undefined,
      undefined,
      undefined,
      await temporaryRoot('viewer-remote-operations-'),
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
    await mkdir(path.join(root, 'site', 'css'), { recursive: true });
    await writeFile(path.join(root, 'site', 'css', 'main.css'), 'body{}');
    await writeFile(path.join(root, 'site', 'Raport ș 100%.txt'), 'raport');
    await writeFile(path.join(root, 'site', 'taken.txt'), 'theirs');
    await symlink('css/main.css', path.join(root, 'site', 'latest'));
    const place = (file: string) => `viewer-sftp://${connection}${path.join(root, file)}`;
    const run = async (file: string, name: string) => {
      const id = operations.startRemote({ type: 'rename', location: place(file), name });
      await operations.drained();
      return operations.all().find((job) => job.id === id)!;
    };

    const file = await run('site/Raport ș 100%.txt', 'Raport final ț.txt');
    const link = await run('site/latest', 'newest');
    const folder = await run('site/css', 'styles');
    for (const job of [file, link, folder])
      expect(job.status, job.errors[0]?.message).toBe('completed');
    expect((await readdir(path.join(root, 'site'))).sort()).toEqual([
      'Raport final ț.txt',
      'newest',
      'styles',
      'taken.txt',
    ]);
    // the link kept its own target, which the folder's rename has left dangling
    expect(await readlink(path.join(root, 'site', 'newest'))).toBe('css/main.css');
    expect(await readFile(path.join(root, 'site', 'styles', 'main.css'), 'utf8')).toBe('body{}');

    // a taken name waits for the person, who skips it here: nothing changes
    const asking = operations.startRemote({
      type: 'rename',
      location: place('site/newest'),
      name: 'taken.txt',
    });
    const prompt = async () => {
      for (;;) {
        const job = operations.all().find((item) => item.id === asking)!;
        if (job.status === 'collision') return job;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    };
    const waiting = await prompt();
    expect(waiting.collision).toEqual({
      source: place('site/newest'),
      destination: place('site/taken.txt'),
    });
    operations.resolve(asking, 'skip', false, waiting.revision);
    await operations.drained();
    const skipped = operations.all().find((job) => job.id === asking)!;
    expect(skipped).toMatchObject({ status: 'completed', completed: [], undoable: false });
    expect(await readFile(path.join(root, 'site', 'taken.txt'), 'utf8')).toBe('theirs');

    // newest first, as a person undoes
    for (const job of [folder, link, file]) await operations.undo(job.id);
    expect((await readdir(path.join(root, 'site'))).sort()).toEqual([
      'Raport ș 100%.txt',
      'css',
      'latest',
      'taken.txt',
    ]);
    expect(await readFile(path.join(root, 'site', 'Raport ș 100%.txt'), 'utf8')).toBe('raport');
    // a rename looks, resolves and renames: it opens, writes, makes and sets nothing
    const asked = new Set(session.requests.map((request) => request.kind));
    expect(
      [...asked].filter(
        (kind) => !['realpath', 'lstat', 'stat', 'rename', 'limits'].includes(kind),
      ),
    ).toEqual([]);
    expect(asked.has('rename')).toBe(true);
  });
});

describe('several items of a server folder at once', () => {
  it('moves them to the server’s Trash as one job, and one Undo puts them all back', async () => {
    const { server, operations, ended, names, records } = await fixture();
    server.file('/home/site/a.txt', Buffer.from('a'));
    server.file('/home/site/b.txt', Buffer.from('b'));
    server.directory('/home/site/css');
    server.file('/home/site/css/main.css', Buffer.from('body{}'));
    server.file('/home/site/kept.txt');
    const locations = ['a.txt', 'b.txt', 'css'].map((name) => at('/home/site/' + name));
    const id = operations.startRemote({ type: 'trash', locations });
    const job = await ended(id);

    expect(job).toMatchObject({
      kind: 'trash',
      status: 'completed',
      sources: locations,
      itemsDone: 3,
      itemsTotal: 3,
      undoable: true,
      errors: [],
    });
    expect(job.completed.map((done) => done.source)).toEqual(locations);
    expect(names('/home/site')).toEqual(['kept.txt']);
    expect(await records()).toEqual([id + '.rjsonl']);

    await operations.undo(id);
    expect(names('/home/site')).toEqual(['a.txt', 'b.txt', 'css', 'kept.txt']);
    expect(server.bytes('/home/site/css/main.css').toString()).toBe('body{}');
    expect(names(`${viewerTrash}/files`)).toEqual([]);
  });

  it('puts them all back after Viewer starts again', async () => {
    const { server, operations, again, ended, names } = await fixture();
    server.file('/home/site/a.txt', Buffer.from('a'));
    server.file('/home/site/b.txt', Buffer.from('b'));
    const locations = [at('/home/site/a.txt'), at('/home/site/b.txt')];
    const id = operations.startRemote({ type: 'trash', locations });
    await ended(id);
    await operations.close();
    const next = again();
    await next.load();
    await next.undo(id);
    expect(names('/home/site')).toEqual(['a.txt', 'b.txt']);
  });

  it('goes on past an item that stays, says which, and can undo the rest', async () => {
    const { server, operations, ended, names } = await fixture();
    server.file('/home/site/a.txt', Buffer.from('a'));
    server.file('/home/site/c.txt', Buffer.from('c'));
    const locations = ['a.txt', 'gone.txt', 'c.txt'].map((name) => at('/home/site/' + name));
    const id = operations.startRemote({ type: 'trash', locations });
    const job = await ended(id);
    expect(job.errors.map((error) => error.path)).toEqual([at('/home/site/gone.txt')]);
    expect(job.completed.map((done) => done.source)).toEqual([locations[0], locations[2]]);
    expect(job).toMatchObject({ itemsDone: 3, itemsTotal: 3, undoable: true });
    expect(names('/home/site')).toEqual([]);
    await operations.undo(id);
    expect(names('/home/site')).toEqual(['a.txt', 'c.txt']);
  });

  it('copies each beside itself, and one Undo takes the copies away', async () => {
    const { server, operations, ended, names } = await fixture();
    server.file('/home/site/a.txt', Buffer.from('a'));
    server.directory('/home/site/css');
    server.file('/home/site/css/main.css', Buffer.from('body{}'));
    const locations = [at('/home/site/a.txt'), at('/home/site/css')];
    const id = operations.startRemote({ type: 'duplicate', locations });
    const job = await ended(id);
    expect(job).toMatchObject({ status: 'completed', itemsDone: 2, itemsTotal: 2, undoable: true });
    expect(names('/home/site')).toEqual(['a copy.txt', 'a.txt', 'css', 'css copy']);
    expect(server.bytes('/home/site/css copy/main.css').toString()).toBe('body{}');
    await operations.undo(id);
    expect(names('/home/site')).toEqual(['a.txt', 'css']);
  });

  it('takes an item once, and one inside a chosen folder with that folder', async () => {
    const { server, operations, ended, names } = await fixture();
    server.directory('/home/site/css');
    server.file('/home/site/css/main.css', Buffer.from('body{}'));
    const id = operations.startRemote({
      type: 'trash',
      locations: ['css/main.css', 'css', 'css'].map((name) => at('/home/site/' + name)),
    });
    const job = await ended(id);
    expect(job).toMatchObject({
      status: 'completed',
      sources: [at('/home/site/css')],
      itemsTotal: 1,
    });
    await operations.undo(id);
    expect(names('/home/site/css')).toEqual(['main.css']);
  });
});

describe('making a folder on a server', () => {
  const make = (operations: Operations, folder: string, name: string) =>
    operations.startRemote({ type: 'create-folder', location: at(folder), name });

  it('makes it as a job whose Undo moves the empty folder to the server’s Trash', async () => {
    const { server, operations, ended, names, refreshed } = await fixture();
    const id = make(operations, '/home/site', 'Drafts');
    const job = await ended(id);
    const made = at('/home/site/Drafts');
    expect(job).toMatchObject({
      kind: 'mkdir',
      status: 'completed',
      sources: [],
      destination: at('/home/site'),
      completed: [{ source: made, destination: made }],
      itemsDone: 1,
      itemsTotal: 1,
      undoable: true,
    });
    expect(names('/home/site')).toEqual(['Drafts']);
    expect(refreshed.at(-1)).toContain(at('/home/site'));
    await operations.undo(id);
    expect(names('/home/site')).toEqual([]);
    expect(names(`${viewerTrash}/files`)).toEqual(['Drafts']);
    expect(server.nodes.has(`${viewerTrash}/files/Drafts`)).toBe(true);
  });

  it('keeps what was put into it since: Undo then says so and moves nothing', async () => {
    const { server, operations, ended, names } = await fixture();
    const id = make(operations, '/home/site', 'Drafts');
    await ended(id);
    server.file('/home/site/Drafts/mine.txt', Buffer.from('mine'));
    await expect(operations.undo(id)).rejects.toThrow();
    expect(names('/home/site')).toEqual(['Drafts']);
    expect(server.bytes('/home/site/Drafts/mine.txt').toString()).toBe('mine');
  });

  it('asks about a taken name, offers no Replace, and Keep Both gives it another', async () => {
    const { server, operations, names } = await fixture();
    server.directory('/home/site/Drafts');
    const id = make(operations, '/home/site', 'Drafts');
    await expect.poll(() => operations.all()[0]?.status).toBe('collision');
    const { collision, revision } = operations.all()[0]!;
    expect(collision).toMatchObject({
      destination: at('/home/site/Drafts'),
      replaceable: false,
    });
    operations.resolve(id, 'keep-both', false, revision);
    await operations.drained();
    expect(names('/home/site')).toEqual(['Drafts', 'Drafts copy']);
  });

  it('refuses the places the account there needs, and a name no server takes', async () => {
    const { operations, ended, server } = await fixture();
    const job = await ended(make(operations, '/home', '.viewer-trash'));
    expect(job).toMatchObject({ status: 'failed', undoable: false });
    expect(server.nodes.has('/home/.viewer-trash')).toBe(false);
    expect(() => make(operations, '/home/site', 'a/b')).toThrow();
  });
});

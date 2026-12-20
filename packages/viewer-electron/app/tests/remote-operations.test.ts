/**
 * Operations on a server (ADR 0023, package 8): a rename in a server folder is a job of the one
 * operations queue, kept in a record of its own kind, and undone only after every check. Nothing
 * on a server is replaced or removed.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, readlink, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { OperationJob } from '../src/domain/contracts';
import { asAgent } from '../src/desktop/operations/actor';
import { Operations } from '../src/desktop/operations/operations';
import { RemoteExecutor } from '../src/desktop/operations/remote-executor';
import { temporaryRoot } from '../tools/temporary';
import type { FakeSFTPServer } from './support/fake-sftp-server';
import { sftpFixture } from './support/sftp-fixture';
import { sftpInterop } from './support/sftp-interop';
import type { SFTPInterop } from './support/sftp-interop';
import { performOn } from './support/sftp-perform';
import type { PerformedRequests } from './support/sftp-perform';

const connection = 'server01';
const at = (file: string) => `viewer-sftp://${connection}${file}`;

interface Fixture {
  server: FakeSFTPServer;
  operations: Operations;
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

  it.each([
    [
      'a name another item has',
      'taken.txt',
      'Another item is already named “taken.txt” in this folder.',
    ],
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

  it('renames a file, a link and a folder, refuses a taken name, and undoes each', async () => {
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
    operations.useRemote(
      new RemoteExecutor({ remote: performOn(session.client, root), changed: () => {} }),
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

    const refused = await run('site/newest', 'taken.txt');
    expect(refused.status).toBe('failed');
    expect(refused.errors[0]!.message).toBe(
      'Another item is already named “taken.txt” in this folder.',
    );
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

/**
 * A copy on a server (ADR 0023, package 8): Duplicate in a server folder is a job of the one
 * operations queue. The copy is written under a hidden name and takes its own name once all of it
 * is there; Undo moves it to the Trash of the account on the server. A copy that does not finish
 * leaves no part of a file behind under a name of its own: the part goes to that Trash, or stays
 * and is named. Nothing on a server is replaced or deleted.
 */
import { existsSync } from 'node:fs';
import {
  chmod,
  lstat,
  mkdir,
  readFile,
  readdir,
  readlink,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { OperationJob } from '../src/domain/contracts';
import { asAgent } from '../src/desktop/operations/actor';
import { Operations } from '../src/desktop/operations/operations';
import { RemoteExecutor } from '../src/desktop/operations/remote-executor';
import type { RemoteConnections } from '../src/desktop/remote/connections';
import { ServerTrash } from '../src/desktop/remote/server-trash';
import { sftpExtensions } from '../src/desktop/remote/sftp/codec';
import { temporaryRoot } from '../tools/temporary';
import type { FakeSFTPOptions, FakeSFTPServer } from './support/fake-sftp-server';
import { sftpFixture } from './support/sftp-fixture';
import { sftpInterop } from './support/sftp-interop';
import type { SFTPInterop } from './support/sftp-interop';
import { performOn } from './support/sftp-perform';
import type { PerformedRequests } from './support/sftp-perform';

const connection = 'server01';
const at = (file: string) => `viewer-sftp://${connection}${file}`;
const when = new Date('2026-12-20T10:11:12Z');
const viewerTrash = '/home/.viewer-trash';
const inTrash = 'The part already copied is in the Trash of your account on the server.';
/** The hidden name the bytes of “notes copy.txt” are written under. */
const hidden = /^\.notes copy\.txt\.viewer-copy-[0-9a-f]{12}$/;

/** Every extension of the fake server but the one that copies bytes on the server itself. */
const withoutServerCopy = new Map(
  Object.entries(sftpExtensions)
    .filter(([key]) => key !== 'copyData')
    .map(([key, name]) => [name, Buffer.from(key === 'statvfs' ? '2' : '1')] as const),
);

/** Where a job says an item is going, as its record keeps it. */
interface RecordedIntent {
  source: string;
  destination: string;
  staging?: string;
}
/** A line of a job's record, as far as these tests read one. */
interface RecordLine {
  t: 'start' | 'remote-undo' | 'intent';
  /** On a `start` line. */
  receipt: { undo: unknown[]; remoteUndo: unknown[]; intent?: RecordedIntent };
  /** On a `remote-undo` line. */
  steps: unknown[];
  /** On an `intent` line. */
  intent: RecordedIntent;
}
interface Fixture {
  server: FakeSFTPServer;
  operations: Operations;
  trash: ServerTrash;
  performed: PerformedRequests;
  dataPath: string;
  /** The folders told to list again, in order. */
  refreshed: string[][];
  /** Another service over the same records, as after Viewer starts again. */
  again(): Operations;
  /** The job once it has ended. */
  ended(id: string, from?: Operations): Promise<OperationJob>;
  /** The lines of a job's record, oldest first. */
  record(id: string): Promise<RecordLine[]>;
  names(folder: string): string[];
}
const servers: FakeSFTPServer[] = [];
const services: Operations[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) await service.close();
  // stopping also checks that no removal, replacement or truncation packet was ever sent
  for (const server of servers.splice(0)) server.stop();
});

async function fixture(options: FakeSFTPOptions = {}): Promise<Fixture> {
  const { client, server } = sftpFixture(options);
  servers.push(server);
  await client.connect();
  const performed = performOn(client);
  const dataPath = await temporaryRoot('viewer-remote-duplicate-');
  const refreshed: string[][] = [];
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
    again: make,
    ended: async (id, from = operations) => {
      await from.drained();
      return from.all().find((job) => job.id === id)!;
    },
    record: async (id) =>
      (await readFile(path.join(dataPath, 'operation-journal-v2', id + '.rjsonl'), 'utf8'))
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as RecordLine),
    names: (folder) =>
      [...server.nodes.keys()]
        .filter((file) => path.dirname(file) === folder)
        .map((file) => path.basename(file))
        .sort(),
  };
}
const duplicate = (operations: Operations, file: string) =>
  operations.startRemote({ type: 'duplicate', location: at(file) });
const undoable = (operations: Operations, id: string) =>
  !!operations.all().find((item) => item.id === id)!.undoable;
/** Bytes that differ from block to block. */
const pattern = (length: number) => Buffer.from(Array.from({ length }, (_, index) => index % 251));

describe('duplicating a file of a server folder', () => {
  it('makes a copy beside it as a job with an Undo, named as a copy is on this Mac', async () => {
    const { server, operations, ended, record, names, refreshed } = await fixture();
    const original = server.file('/home/site/notes.txt', Buffer.from('twelve bytes'), 0o100640);
    original.attrs.mtime = 1_650_000_000;
    const id = duplicate(operations, '/home/site/notes.txt');
    const job = await ended(id);

    expect(job).toMatchObject({
      kind: 'duplicate',
      status: 'completed',
      undoable: true,
      sources: [at('/home/site/notes.txt')],
      completed: [
        { source: at('/home/site/notes.txt'), destination: at('/home/site/notes copy.txt') },
      ],
      errors: [],
      itemsDone: 1,
      itemsTotal: 1,
      bytesDone: 12,
      bytesTotal: 12,
    });
    expect(job.recovery).toBeUndefined();
    // the hidden name is gone: it became the copy's
    expect(names('/home/site')).toEqual(['notes copy.txt', 'notes.txt']);
    expect(server.bytes('/home/site/notes copy.txt').toString()).toBe('twelve bytes');
    expect(server.bytes('/home/site/notes.txt').toString()).toBe('twelve bytes');
    expect(server.nodes.get('/home/site/notes copy.txt')!.attrs).toMatchObject({
      permissions: 0o100640,
      mtime: 1_650_000_000,
    });
    expect(refreshed).toEqual([[at('/home/site'), at('/home/site')]]);
    const lines = await record(id);
    expect(lines.at(-1)!.receipt.undo).toEqual([]);
    expect(lines.at(-1)!.receipt.remoteUndo).toEqual([
      {
        made: at('/home/site/notes copy.txt'),
        mode: 0o100640,
        size: 12,
        modified: 1_650_000_000,
        owner: 1000,
        group: 1000,
      },
    ]);
  });

  it('numbers the copies after the first, and keeps an extension last', async () => {
    const { server, operations, ended, names } = await fixture();
    server.file('/home/site/notes.txt', Buffer.from('n'));
    server.file('/home/site/site.tar.gz', Buffer.from('z'));
    server.file('/home/site/.profile', Buffer.from('p'));
    server.file('/home/site/Makefile', Buffer.from('m'));
    for (const file of [
      'notes.txt',
      'notes.txt',
      'notes.txt',
      'site.tar.gz',
      '.profile',
      'Makefile',
    ])
      await ended(duplicate(operations, `/home/site/${file}`));
    expect(names('/home/site')).toEqual([
      '.profile',
      '.profile copy',
      'Makefile',
      'Makefile copy',
      'notes copy 2.txt',
      'notes copy 3.txt',
      'notes copy.txt',
      'notes.txt',
      'site.tar copy.gz',
      'site.tar.gz',
    ]);
  });

  it('records the copy’s name and the hidden one before the server makes anything', async () => {
    const { server, operations, performed, ended, record, names } = await fixture();
    server.file('/home/site/notes.txt', Buffer.from('twelve bytes'));
    const id = duplicate(operations, '/home/site/notes.txt');
    let seen: { intent: RecordedIntent | undefined; names: string[] } | undefined;
    performed.before = async (request) => {
      if (request.type !== 'copy' || seen) return;
      seen = { intent: (await record(id)).at(-1)!.receipt.intent, names: names('/home/site') };
    };
    await ended(id);

    expect(seen!.names).toEqual(['notes.txt']);
    expect(seen!.intent).toEqual({
      source: at('/home/site/notes.txt'),
      destination: at('/home/site/notes copy.txt'),
      staging: expect.stringMatching(/^viewer-sftp:\/\/server01\/home\/site\/\.notes copy\.txt/),
    });
    expect(path.basename(seen!.intent!.staging!)).toMatch(hidden);
    // a finished job keeps no intent: nothing is left to look for
    const finished = await record(id);
    expect(finished).toHaveLength(1);
    expect(finished[0]!.receipt.intent).toBeUndefined();
  });

  it('gives the copy its name only once every byte is on the server', async () => {
    const { server, operations, performed, ended, names } = await fixture();
    const bytes = pattern(200_000);
    server.file('/home/site/notes.txt', bytes);
    const id = duplicate(operations, '/home/site/notes.txt');
    let before: string[] = [];
    performed.before = (request) => {
      if (request.type === 'rename') before = names('/home/site');
    };
    await ended(id);

    expect(before).toHaveLength(2);
    expect(before[0]).toMatch(hidden);
    expect(before[1]).toBe('notes.txt');
    expect(server.bytes('/home/site/notes copy.txt').equals(bytes)).toBe(true);
    // on the lane kept for transfers, so no listing waits for it
    expect(performed.requests.filter((request) => request.type === 'copy')).toHaveLength(1);
  });

  it('makes a link again with the place it points to', async () => {
    const { server, operations, ended, record, names } = await fixture();
    server.file('/home/site/notes.txt', Buffer.from('twelve bytes'));
    server.link('/home/site/latest', 'notes.txt');
    const id = duplicate(operations, '/home/site/latest');
    const job = await ended(id);

    expect(job).toMatchObject({ status: 'completed', undoable: true });
    expect(names('/home/site')).toEqual(['latest', 'latest copy', 'notes.txt']);
    expect(server.nodes.get('/home/site/latest copy')).toMatchObject({
      kind: 'symlink',
      target: 'notes.txt',
    });
    expect((await record(id)).at(-1)!.receipt.remoteUndo[0]).toMatchObject({
      made: at('/home/site/latest copy'),
      mode: 0o120777,
    });
  });

  it('takes the next name when another item took the first while the bytes were copied', async () => {
    const { server, operations, performed, ended, names } = await fixture();
    server.file('/home/site/notes.txt', Buffer.from('twelve bytes'));
    const id = duplicate(operations, '/home/site/notes.txt');
    let raced = false;
    performed.before = (request) => {
      if (request.type !== 'rename' || raced) return;
      raced = true;
      server.file('/home/site/notes copy.txt', Buffer.from('theirs'));
    };
    const job = await ended(id);

    expect(job).toMatchObject({
      status: 'completed',
      completed: [{ destination: at('/home/site/notes copy 2.txt') }],
    });
    expect(job.recovery).toBeUndefined();
    expect(names('/home/site')).toEqual(['notes copy 2.txt', 'notes copy.txt', 'notes.txt']);
    expect(server.bytes('/home/site/notes copy.txt').toString()).toBe('theirs');
    expect(server.bytes('/home/site/notes copy 2.txt').toString()).toBe('twelve bytes');
  });

  it('keeps the copy under its name when the server named it and the answer never came', async () => {
    const { server, operations, performed, ended, names } = await fixture();
    server.file('/home/site/notes.txt', Buffer.from('twelve bytes'));
    const perform = performed.perform;
    let unanswered = 0;
    performed.perform = async (...request) => {
      const reply = await perform(...request);
      if (request[2].type !== 'rename' || unanswered++) return reply;
      throw Object.assign(new Error('The server did not answer in time.'), { code: 'ETIMEDOUT' });
    };
    const id = duplicate(operations, '/home/site/notes.txt');
    const job = await ended(id);

    // not a second name for the one copy, and not a failure beside a finished copy
    expect(job).toMatchObject({
      status: 'completed',
      errors: [],
      completed: [{ destination: at('/home/site/notes copy.txt') }],
      undoable: true,
    });
    expect(job.recovery).toBeUndefined();
    expect(names('/home/site')).toEqual(['notes copy.txt', 'notes.txt']);
    expect(server.bytes('/home/site/notes copy.txt').toString()).toBe('twelve bytes');
    await operations.undo(id);
    expect(names('/home/site')).toEqual(['notes.txt']);
  });

  it('fails, naming the part, when the name is another item’s and the answer never came', async () => {
    const { server, operations, performed, ended, names } = await fixture();
    server.file('/home/site/notes.txt', Buffer.from('twelve bytes'));
    const perform = performed.perform;
    performed.perform = async (...request) => {
      // the move of the part to the Trash, later, is answered
      if (request[2].type !== 'rename' || path.dirname(request[2].to) !== '/home/site')
        return perform(...request);
      // another item takes each name the copy is about to take, and the server never answers
      server.file(request[2].to, Buffer.from('theirs'));
      throw Object.assign(new Error('The server did not answer in time.'), { code: 'ETIMEDOUT' });
    };
    const job = await ended(duplicate(operations, '/home/site/notes.txt'));

    expect(job.status).toBe('failed');
    expect(job.errors[0]!.message).toBe(
      'The server did not answer in time. ' +
        'The part already copied is in the Trash of your account on the server.',
    );
    // three names were tried, each is the other item's, and the copy's bytes are in the Trash
    expect(names('/home/site')).toEqual([
      'notes copy 2.txt',
      'notes copy 3.txt',
      'notes copy.txt',
      'notes.txt',
    ]);
    for (const name of ['notes copy.txt', 'notes copy 2.txt', 'notes copy 3.txt'])
      expect(server.bytes(`/home/site/${name}`).toString()).toBe('theirs');
    expect(names(viewerTrash + '/files')).toHaveLength(1);
    expect(names(viewerTrash + '/files')[0]).toMatch(hidden);
  });

  it('acts in the folder the server resolves, when the plane came through a link', async () => {
    const { server, operations, ended, names, refreshed } = await fixture();
    server.file('/home/site/notes.txt', Buffer.from('twelve bytes'));
    server.link('/home/www', '/home/site');
    const job = await ended(duplicate(operations, '/home/www/notes.txt'));
    // the item as the plane named it, and the copy where the server says its folder is
    expect(job.completed).toEqual([
      { source: at('/home/www/notes.txt'), destination: at('/home/site/notes copy.txt') },
    ]);
    expect(names('/home/site')).toEqual(['notes copy.txt', 'notes.txt']);
    // both the folder itself and the one the plane shows
    expect(refreshed).toEqual([[at('/home/site'), at('/home/www')]]);
  });

  it('refuses a folder, a pipe and an item of the Trash, and makes nothing', async () => {
    const { server, operations, ended, performed } = await fixture();
    server.directory('/home/site/photos');
    server.special('/home/site/pipe', 'fifo');
    server.directory(viewerTrash, 0o40700);
    server.directory(`${viewerTrash}/files`, 0o40700);
    server.file(`${viewerTrash}/files/old.txt`, Buffer.from('old'));
    const before = [...server.nodes.keys()].sort();
    const refusals: [string, string][] = [
      [
        '/home/site/photos',
        '“photos” was not duplicated. On a server, Viewer duplicates a file or a link, not a folder.',
      ],
      ['/home/site/pipe', '“pipe” was not duplicated. It is neither a file nor a link.'],
      [
        `${viewerTrash}/files/old.txt`,
        '“old.txt” was not duplicated. The server or your account there needs this folder.',
      ],
    ];
    for (const [file, message] of refusals) {
      const job = await ended(duplicate(operations, file));
      expect(job).toMatchObject({ status: 'failed', errorCount: 1 });
      expect(job.errors[0]!.message).toBe(message);
      expect(job.undoable).toBeFalsy();
      // refused before anything was recorded as about to happen
      expect(job.recovery).toBeUndefined();
    }
    expect([...server.nodes.keys()].sort()).toEqual(before);
    expect(performed.requests.some((request) => request.type === 'copy')).toBe(false);
  });

  it('refuses a file larger than the room the server’s disk has', async () => {
    const { server, operations, performed, ended, names } = await fixture();
    server.file('/home/site/big.bin', pattern(300_000));
    const perform = performed.perform;
    performed.perform = async (...request) => {
      const reply = await perform(...request);
      if (reply.type !== 'statvfs') return reply;
      return { ...reply, filesystem: { ...reply.filesystem, availableBlocks: 25n } };
    };
    const job = await ended(duplicate(operations, '/home/site/big.bin'));
    expect(job.status).toBe('failed');
    expect(job.errors[0]!.message).toBe(
      '“big.bin” was not duplicated. It is 300 KB and the server’s disk has 102.4 KB free.',
    );
    expect(job.recovery).toBeUndefined();
    expect(names('/home/site')).toEqual(['big.bin']);
    expect(performed.requests.some((request) => request.type === 'copy')).toBe(false);
  });

  it('says an item is gone when it left the folder first', async () => {
    const { operations, ended } = await fixture();
    const job = await ended(duplicate(operations, '/home/site/notes.txt'));
    expect(job.status).toBe('failed');
    expect(job.errors[0]!.message).toBe('“notes.txt” is no longer in its folder on the server.');
  });

  it('refuses an agent', async () => {
    const { server, operations, names } = await fixture();
    server.file('/home/site/notes.txt');
    expect(() => asAgent(() => duplicate(operations, '/home/site/notes.txt'))).toThrow(
      'Server folders are available only to the person using Viewer.',
    );
    expect(operations.all()).toEqual([]);
    expect(names('/home/site')).toEqual(['notes.txt']);
  });
});

describe('a copy on a server that does not finish', () => {
  it('moves the part already copied to the Trash there, and leaves no place to look at', async () => {
    for (const extensions of [true, withoutServerCopy] as const) {
      // room for the original and for part of its copy
      const { server, operations, trash, ended, names } = await fixture({
        extensions,
        quotaBytes: 600_000,
      });
      const bytes = pattern(400_000);
      server.file('/home/site/notes.txt', bytes);
      const job = await ended(duplicate(operations, '/home/site/notes.txt'));

      expect(job).toMatchObject({ kind: 'duplicate', status: 'failed', errorCount: 1 });
      expect(job.errors[0]!.path).toBe(at('/home/site/notes.txt'));
      expect(job.errors[0]!.message.endsWith(' ' + inTrash)).toBe(true);
      expect(job.undoable).toBeFalsy();
      expect(job.completed).toEqual([]);
      expect(job.recovery).toBeUndefined();
      // neither a copy nor a part of one in the folder
      expect(names('/home/site')).toEqual(['notes.txt']);
      expect(server.bytes('/home/site/notes.txt').equals(bytes)).toBe(true);
      const { items } = await trash.list(connection);
      expect(items).toHaveLength(1);
      expect(items[0]!.name).toMatch(hidden);
      expect(path.dirname(items[0]!.original!)).toBe('/home/site');
      expect(items[0]!.size).toBeLessThan(400_000);
    }
  });

  it('names the part that stays when the Trash there cannot take it', async () => {
    const { server, operations, ended, names } = await fixture({ quotaBytes: 600_000 });
    server.file('/home/site/notes.txt', pattern(400_000));
    // the one Trash this account could have is open to other accounts
    server.directory(viewerTrash, 0o40755);
    const job = await ended(duplicate(operations, '/home/site/notes.txt'));

    expect(job.status).toBe('failed');
    const [part] = names('/home/site');
    expect(part).toMatch(hidden);
    expect(names('/home/site')).toEqual([part, 'notes.txt']);
    expect(job.errors[0]!.message).toContain(
      `The part already copied stays in the folder, named “${part}”. Viewer can’t move “${part}” to the server’s Trash.`,
    );
    expect(job.recovery).toEqual({
      source: at('/home/site/notes.txt'),
      destination: at('/home/site/notes copy.txt'),
      staging: at(`/home/site/${part}`),
    });
    expect(names(viewerTrash)).toEqual([]);
  });

  it('names no part when the server made no file for the copy', async () => {
    const { server, operations, performed, ended, names } = await fixture();
    server.file('/home/site/notes.txt', Buffer.from('twelve bytes'));
    performed.before = (request) => {
      if (request.type === 'copy') throw new Error('The server would not open the file.');
    };
    const job = await ended(duplicate(operations, '/home/site/notes.txt'));
    expect(job.status).toBe('failed');
    expect(job.errors[0]!.message).toBe('The server would not open the file.');
    expect(job.recovery).toBeUndefined();
    expect(names('/home/site')).toEqual(['notes.txt']);
    expect(names(viewerTrash)).toEqual([]);
  });

  it('says a part may be there when the connection is lost with the copy', async () => {
    const { server, operations, performed, ended } = await fixture();
    server.file('/home/site/notes.txt', Buffer.from('twelve bytes'));
    const perform = performed.perform;
    let lost = false;
    performed.perform = async (...request) => {
      if (request[2].type === 'copy') lost = true;
      if (lost)
        throw Object.assign(new Error('Connect to this server first.'), {
          code: 'VIEWER_REMOTE_DISCONNECTED',
        });
      return perform(...request);
    };
    const job = await ended(duplicate(operations, '/home/site/notes.txt'));

    expect(job.status).toBe('failed');
    const staging = job.recovery!.staging!;
    expect(path.basename(staging)).toMatch(hidden);
    expect(job.errors[0]!.message).toBe(
      `Connect to this server first. A part of the copy may be in the folder, named “${path.basename(staging)}”.`,
    );
    expect(job.recovery).toEqual({
      source: at('/home/site/notes.txt'),
      destination: at('/home/site/notes copy.txt'),
      staging,
    });
  });

  it('puts the part away when the person cancels, and says where it is', async () => {
    const { server, operations, performed, trash, ended, names } = await fixture({
      extensions: withoutServerCopy,
    });
    server.file('/home/site/notes.txt', pattern(900_000));
    const perform = performed.perform;
    let id = '';
    performed.perform = (server, lane, request, signal, thumbnail, progress) =>
      perform(server, lane, request, signal, thumbnail, (bytes) => {
        progress?.(bytes);
        // the first bytes are on the server: the person cancels
        if (request.type === 'copy') operations.cancel(id);
      });
    id = duplicate(operations, '/home/site/notes.txt');
    const job = await ended(id);

    expect(job).toMatchObject({ status: 'cancelled', errors: [], detail: inTrash });
    expect(job.undoable).toBeFalsy();
    expect(job.recovery).toBeUndefined();
    expect(names('/home/site')).toEqual(['notes.txt']);
    const { items } = await trash.list(connection);
    expect(items).toHaveLength(1);
    expect(items[0]!.name).toMatch(hidden);
  });

  it('names the part that stays when a cancelled copy cannot be put away', async () => {
    const { server, operations, performed, ended, names } = await fixture({
      extensions: withoutServerCopy,
    });
    server.file('/home/site/notes.txt', pattern(900_000));
    server.directory(viewerTrash, 0o40755);
    const perform = performed.perform;
    let id = '';
    performed.perform = (server, lane, request, signal, thumbnail, progress) =>
      perform(server, lane, request, signal, thumbnail, (bytes) => {
        progress?.(bytes);
        if (request.type === 'copy') operations.cancel(id);
      });
    id = duplicate(operations, '/home/site/notes.txt');
    const job = await ended(id);

    expect(job.status).toBe('cancelled');
    const [part] = names('/home/site');
    expect(part).toMatch(hidden);
    expect(job.errors).toHaveLength(1);
    expect(job.errors[0]!.message).toContain(
      `The part already copied stays in the folder, named “${part}”.`,
    );
    expect(job.recovery!.staging).toBe(at(`/home/site/${part}`));
  });
});

describe('undoing a copy on a server', () => {
  const copied = async () => {
    const made = await fixture();
    made.server.file('/home/site/notes.txt', Buffer.from('twelve bytes'));
    const id = duplicate(made.operations, '/home/site/notes.txt');
    await made.ended(id);
    made.refreshed.length = 0;
    return { ...made, id };
  };

  it('moves the copy to the Trash there and offers no second Undo', async () => {
    const { server, operations, trash, id, names, refreshed, record } = await copied();
    await operations.undo(id);

    expect(undoable(operations, id)).toBe(false);
    expect(names('/home/site')).toEqual(['notes.txt']);
    expect(server.bytes('/home/site/notes.txt').toString()).toBe('twelve bytes');
    // in the Trash with a record of where it was, so its own list can put it back
    expect(await trash.list(connection)).toMatchObject({
      items: [{ name: 'notes copy.txt', original: '/home/site/notes copy.txt', kind: 'file' }],
      more: 0,
    });
    expect(refreshed.at(-1)).toEqual([at('/home/site')]);
    await expect(operations.undo(id)).rejects.toThrow('This operation cannot be undone.');
    // the finished record is one line again, with no step left
    const lines = await record(id);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.receipt.remoteUndo).toEqual([]);
    expect(lines[0]!.receipt.intent).toBeUndefined();
  });

  it('records where in the Trash the copy goes before the server is asked to move it', async () => {
    const { operations, performed, id, record, names } = await copied();
    let seen: { lines: RecordLine[]; names: string[] } | undefined;
    performed.before = async (request) => {
      // the first thing an Undo writes on the server is the copy's Trash record
      if (request.type !== 'write' || seen) return;
      seen = { lines: await record(id), names: names('/home/site') };
    };
    await operations.undo(id);

    const destination = at(`${viewerTrash}/files/notes copy.txt`);
    expect(seen!.names).toEqual(['notes copy.txt', 'notes.txt']);
    expect(seen!.lines.map((line) => line.t)).toEqual(['start', 'remote-undo', 'intent']);
    expect(seen!.lines[1]!.steps).toMatchObject([
      { made: at('/home/site/notes copy.txt'), undoing: destination },
    ]);
    expect(seen!.lines[2]!.intent).toEqual({
      source: at('/home/site/notes copy.txt'),
      destination,
    });
  });

  it('is still offered after Viewer starts again', async () => {
    const { operations, again, id, names } = await copied();
    await operations.close();
    const next = again();
    await next.load();
    expect(next.all().find((job) => job.id === id)).toMatchObject({
      kind: 'duplicate',
      status: 'completed',
      undoable: true,
    });
    await next.undo(id);
    expect(names('/home/site')).toEqual(['notes.txt']);
    expect(names(`${viewerTrash}/files`)).toEqual(['notes copy.txt']);
  });

  it('leaves a copy that changed since it was made', async () => {
    const { server, operations, id, names } = await copied();
    server.file('/home/site/notes copy.txt', Buffer.from('edited since, and longer'));
    await expect(operations.undo(id)).rejects.toThrow(
      '“notes copy.txt” changed on the server after it was made, so it stays there.',
    );
    expect(undoable(operations, id)).toBe(true);
    expect(names('/home/site')).toEqual(['notes copy.txt', 'notes.txt']);
    expect(names(viewerTrash)).toEqual([]);
  });

  it('says the copy is gone when it left its folder', async () => {
    const { server, operations, id } = await copied();
    server.nodes.delete('/home/site/notes copy.txt');
    await expect(operations.undo(id)).rejects.toThrow(
      '“notes copy.txt” is no longer in its folder on the server.',
    );
    expect(undoable(operations, id)).toBe(true);
  });

  it('stays offered while the connection is closed, with the request to connect', async () => {
    const { operations, performed, id, names } = await copied();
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
    expect(names('/home/site')).toEqual(['notes.txt']);
  });

  it('finds an Undo done when its answer was lost with the connection', async () => {
    const { server, operations, performed, id, names } = await copied();
    const perform = performed.perform;
    performed.perform = async (...request) => {
      const reply = await perform(...request);
      // the server moved the copy, and the connection dropped before it said so
      if (request[2].type === 'rename') throw new Error('The connection to the server was lost.');
      return reply;
    };
    await expect(operations.undo(id)).rejects.toThrow('The connection to the server was lost.');
    expect(names('/home/site')).toEqual(['notes.txt']);
    expect(undoable(operations, id)).toBe(true);

    performed.perform = perform;
    const renames = server.renameEvents.length;
    await operations.undo(id);
    expect(server.renameEvents).toHaveLength(renames);
    expect(undoable(operations, id)).toBe(false);
    expect(names(`${viewerTrash}/files`)).toEqual(['notes copy.txt']);
  });

  it('keeps its Undo when the Trash’s own list puts another item back', async () => {
    const { operations, id } = await copied();
    // a copy is not a move to the Trash, whatever place is named
    await operations.remotePutBack(at('/home/site/notes copy.txt'));
    await operations.remotePutBack(at(`${viewerTrash}/files/notes copy.txt`));
    expect(undoable(operations, id)).toBe(true);
  });

  it('refuses an agent', async () => {
    const { operations, id, names } = await copied();
    expect(() => asAgent(() => operations.undo(id))).toThrow(
      'Agents need a separate Trash review for each removal.',
    );
    expect(names('/home/site')).toEqual(['notes copy.txt', 'notes.txt']);
  });
});

const real = process.env.VIEWER_TEST_SFTP_SERVER === '1' && existsSync('/usr/libexec/sftp-server');
describe.runIf(real)('OpenSSH sftp-server', () => {
  const sessions: SFTPInterop[] = [];
  afterEach(async () => {
    for (const session of sessions.splice(0)) await session.stop();
  });

  it('duplicates a file and a link, refuses a folder, and undoes each copy', async () => {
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
      await temporaryRoot('viewer-remote-duplicate-'),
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
    const bytes = pattern(20_000_000);
    await mkdir(path.join(site, 'css'), { recursive: true });
    await writeFile(path.join(site, 'Raport ș 100%.bin'), bytes);
    await chmod(path.join(site, 'Raport ș 100%.bin'), 0o640);
    await utimes(path.join(site, 'Raport ș 100%.bin'), 1_650_000_000, 1_650_000_000);
    await symlink('Raport ș 100%.bin', path.join(site, 'latest'));
    const place = (file: string) => `viewer-sftp://${connection}${path.join(root, file)}`;
    const run = async (file: string) => {
      const id = operations.startRemote({ type: 'duplicate', location: place(file) });
      await operations.drained();
      return operations.all().find((job) => job.id === id)!;
    };

    const file = await run('site/Raport ș 100%.bin');
    const link = await run('site/latest');
    for (const job of [file, link]) expect(job.status, job.errors[0]?.message).toBe('completed');
    expect((await readdir(site)).sort()).toEqual([
      'Raport ș 100% copy.bin',
      'Raport ș 100%.bin',
      'css',
      'latest',
      'latest copy',
    ]);
    const copy = path.join(site, 'Raport ș 100% copy.bin');
    expect((await readFile(copy)).equals(bytes)).toBe(true);
    // the permissions and the time of the original, not those of a new file
    const facts = await lstat(copy);
    expect(facts.mode & 0o777).toBe(0o640);
    expect(Math.floor(facts.mtimeMs / 1000)).toBe(1_650_000_000);
    expect(await readlink(path.join(site, 'latest copy'))).toBe('Raport ș 100%.bin');
    expect(file.bytesDone).toBe(20_000_000);

    const folder = await run('site/css');
    expect(folder.status).toBe('failed');
    expect(folder.errors[0]!.message).toContain('not a folder');

    for (const job of [link, file]) await operations.undo(job.id);
    expect((await readdir(site)).sort()).toEqual(['Raport ș 100%.bin', 'css', 'latest']);
    expect((await readdir(path.join(root, '.viewer-trash', 'files'))).sort()).toEqual([
      'Raport ș 100% copy.bin',
      'latest copy',
    ]);
    // a copy opens, reads or copies, writes, syncs and sets: it removes and truncates nothing
    const asked = new Set(session.requests.map((request) => request.kind));
    expect(asked.has('rename')).toBe(true);
    expect(asked.has('symlink')).toBe(true);
    expect(asked.has('copyData') || asked.has('write')).toBe(true);
  });

  it('puts the part of a copy cancelled part of the way in the Trash, under its hidden name', async () => {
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
      await temporaryRoot('viewer-remote-duplicate-'),
    );
    services.push(operations);
    const performed = performOn(session.client, root);
    let id = '';
    const heard: number[] = [];
    // the person cancels at the first report of bytes that are on the server
    const watched: Pick<RemoteConnections, 'perform'> = {
      perform: (server, lane, request, signal, thumbnail, progress) =>
        performed.perform(server, lane, request, signal, thumbnail, (done) => {
          progress?.(done);
          if (request.type !== 'copy') return;
          heard.push(done);
          operations.cancel(id);
        }),
    };
    const trash = new ServerTrash({ remote: performed });
    operations.useRemote(new RemoteExecutor({ remote: watched, trash, changed: () => {} }));
    const site = path.join(root, 'site');
    const bytes = pattern(20_000_000);
    await mkdir(site, { recursive: true });
    await writeFile(path.join(site, 'big.bin'), bytes);

    id = operations.startRemote({
      type: 'duplicate',
      location: `viewer-sftp://${connection}${path.join(site, 'big.bin')}`,
    });
    await operations.drained();
    const job = operations.all().find((item) => item.id === id)!;
    expect(job).toMatchObject({
      status: 'cancelled',
      errors: [],
      detail: 'The part already copied is in the Trash of your account on the server.',
    });
    expect(job.recovery).toBeUndefined();
    // some of the file was there, and not all of it
    expect(heard[0]).toBeGreaterThan(0);
    expect(heard[0]).toBeLessThan(20_000_000);
    // the folder holds the original alone, whole
    expect(await readdir(site)).toEqual(['big.bin']);
    expect((await readFile(path.join(site, 'big.bin'))).equals(bytes)).toBe(true);
    const parts = await readdir(path.join(root, '.viewer-trash', 'files'));
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatch(/^\.big copy\.bin\.viewer-copy-[0-9a-f]{12}$/);
    const part = await lstat(path.join(root, '.viewer-trash', 'files', parts[0]!));
    expect(part.size).toBeLessThan(20_000_000);
    expect(part.mode & 0o777).toBe(0o600);
    expect((await trash.list(connection)).items.map((item) => item.original)).toEqual([
      path.join(site, parts[0]!),
    ]);
  });
});

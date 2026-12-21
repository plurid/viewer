/**
 * A folder's copy on a server (ADR 0023, package 8): Duplicate of a folder is the same job as a
 * file's. The folder is walked first, within the limits of a copy on a server; the copy is made
 * under a hidden name that only the account can open, and takes its own name once all of it is
 * there. A copy that does not finish goes to the Trash of the account there, whole, or stays and
 * is named. Undo moves the copy to that Trash only while it holds what the job made.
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
import { remoteLimits } from '../src/domain/remote/limits';
import { Operations } from '../src/desktop/operations/operations';
import { RemoteExecutor } from '../src/desktop/operations/remote-executor';
import type { RemoteConnections } from '../src/desktop/remote/connections';
import type { RemoteLane, RemotePrimitive } from '../src/desktop/remote/session';
import { ServerTrash } from '../src/desktop/remote/server-trash';
import type { SFTPRequest } from '../src/desktop/remote/sftp/codec';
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
/** The hidden name the items of “photos copy” are made under. */
const hidden = /^\.photos copy\.viewer-copy-[0-9a-f]{12}$/;
const changedWhileCopied = '“photos” changed on the server while it was copied.';

/** Every extension of the fake server but the one that copies bytes on the server itself. */
const withoutServerCopy = new Map(
  Object.entries(sftpExtensions)
    .filter(([key]) => key !== 'copyData')
    .map(([key, name]) => [name, Buffer.from(key === 'statvfs' ? '2' : '1')] as const),
);

/** Bytes that differ from block to block. */
const pattern = (length: number) => Buffer.from(Array.from({ length }, (_, index) => index % 251));

/** Where a job says an item is going, as its record keeps it. */
interface RecordedIntent {
  source: string;
  destination: string;
  staging?: string;
}
interface RecordLine {
  t: 'start' | 'remote-undo' | 'intent';
  receipt: {
    remoteUndo: { made?: string; proof?: { entries: unknown[] } }[];
    intent?: RecordedIntent;
  };
  intent: RecordedIntent;
}

/**
 * A real server gives a folder a new time when an item is made, renamed or put in it; the fake
 * one does not by itself. Each such change dates the folder by the server's clock, one second on.
 */
function datesFolders(server: FakeSFTPServer): void {
  let now = 1_750_000_000;
  server.clock = () => now++;
  const touch = (file: string) => {
    const folder = server.nodes.get(path.posix.dirname(file));
    if (folder?.kind === 'directory') folder.attrs.mtime = server.clock();
  };
  const name = (bytes: Buffer) => path.posix.resolve('/home', bytes.toString('utf8'));
  server.afterRequest = (request: SFTPRequest) => {
    if (request.kind === 'rename') {
      const to = name(request.to);
      if (!server.nodes.has(to)) return;
      touch(name(request.from));
      touch(to);
    } else if (
      (request.kind === 'mkdir' || request.kind === 'symlink' || request.kind === 'open') &&
      (request.kind !== 'open' || request.mode === 'create')
    ) {
      const made = name(request.path);
      if (server.nodes.has(made)) touch(made);
    }
  };
}

interface Fixture {
  server: FakeSFTPServer;
  operations: Operations;
  trash: ServerTrash;
  performed: PerformedRequests;
  /** Each request with the lane it was sent on, in order. */
  lanes: [RemoteLane, RemotePrimitive['type']][];
  again(): Operations;
  ended(id: string, from?: Operations): Promise<OperationJob>;
  record(id: string): Promise<RecordLine[]>;
  names(folder: string): string[];
  dataPath: string;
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
  datesFolders(server);
  const performed = performOn(client);
  const lanes: [RemoteLane, RemotePrimitive['type']][] = [];
  const watched: Pick<RemoteConnections, 'perform'> = {
    perform: (id, lane, request, signal, thumbnail, progress) => {
      lanes.push([lane, request.type]);
      return performed.perform(id, lane, request, signal, thumbnail, progress);
    },
  };
  const dataPath = await temporaryRoot('viewer-remote-duplicate-folder-');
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
    operations.useRemote(new RemoteExecutor({ remote: watched, trash, changed: () => {} }));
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
    lanes,
    dataPath,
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
        .filter((file) => path.posix.dirname(file) === folder)
        .map((file) => path.posix.basename(file))
        .sort(),
  };
}

/**
 * A folder of photos: two files, a link, a folder with a file and an empty folder in it, each
 * with its own permissions and a time of its own.
 */
function photos(server: FakeSFTPServer, bytes = pattern(300_000)): void {
  const folder = (file: string, permissions: number, mtime: number) => {
    const node = server.directory(file, permissions);
    node.attrs.mtime = mtime;
    node.attrs.atime = mtime + 5;
  };
  const file = (file: string, data: Buffer, permissions: number, mtime: number) => {
    const node = server.file(file, data, permissions);
    node.attrs.mtime = mtime;
    node.attrs.atime = mtime + 5;
  };
  folder('/home/site/photos', 0o40750, 1_600_000_000);
  file('/home/site/photos/beach.jpg', bytes, 0o100640, 1_600_000_100);
  file('/home/site/photos/notes.txt', Buffer.from('twelve bytes'), 0o100600, 1_600_000_150);
  server.link('/home/site/photos/latest', 'beach.jpg');
  folder('/home/site/photos/raw', 0o40700, 1_600_000_200);
  file('/home/site/photos/raw/beach.raw', pattern(50_000), 0o100644, 1_600_000_250);
  folder('/home/site/photos/raw/empty', 0o40555, 1_600_000_300);
}

/** The paths below `root` and what each is, for comparing a copy with its original. */
function tree(server: FakeSFTPServer, root: string) {
  return [...server.nodes]
    .filter(([file]) => file.startsWith(root + '/'))
    .map(([file, node]) => ({
      path: file.slice(root.length + 1),
      kind: node.kind,
      permissions: node.attrs.permissions,
      ...(node.kind === 'symlink' ? { target: node.target } : { mtime: node.attrs.mtime }),
      ...(node.kind === 'file' ? { bytes: server.contents(node).toString('hex') } : {}),
    }))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
}

const duplicate = (operations: Operations, file: string) =>
  operations.startRemote({ type: 'duplicate', locations: [at(file)] });
const undoable = (operations: Operations, id: string) =>
  !!operations.all().find((item) => item.id === id)!.undoable;

describe('duplicating a folder of a server folder', () => {
  it('copies it with all it holds as one job with an Undo, named as a copy is on this Mac', async () => {
    const { server, operations, ended, record, names } = await fixture();
    photos(server);
    const before = tree(server, '/home/site/photos');
    const id = duplicate(operations, '/home/site/photos');
    const job = await ended(id);

    expect(job).toMatchObject({
      kind: 'duplicate',
      status: 'completed',
      undoable: true,
      completed: [{ source: at('/home/site/photos'), destination: at('/home/site/photos copy') }],
      errors: [],
      itemsDone: 1,
      itemsTotal: 1,
      bytesDone: 350_012,
      bytesTotal: 350_012,
      progress: 1,
    });
    expect(job.recovery).toBeUndefined();
    expect(names('/home/site')).toEqual(['photos', 'photos copy']);
    // the same items, bytes, permissions and times; a link points where its original does
    expect(tree(server, '/home/site/photos copy')).toEqual(before);
    expect(server.nodes.get('/home/site/photos copy')!.attrs).toMatchObject({
      permissions: 0o40750,
      mtime: 1_600_000_000,
    });
    // the original is as it was
    expect(tree(server, '/home/site/photos')).toEqual(before);
    const step = (await record(id)).at(-1)!.receipt.remoteUndo[0]!;
    expect(step).toMatchObject({ made: at('/home/site/photos copy'), mode: 0o40750 });
    expect(step.proof).toMatchObject({ complete: true });
    expect(step.proof!.entries).toHaveLength(7);
  });

  it('names a folder’s copy without taking an ending for an extension', async () => {
    const { server, operations, ended, names } = await fixture();
    server.directory('/home/site/site.v2');
    for (let copy = 0; copy < 2; copy++) await ended(duplicate(operations, '/home/site/site.v2'));
    expect(names('/home/site')).toEqual(['site.v2', 'site.v2 copy', 'site.v2 copy 2']);
  });

  it('records the copy’s name and the hidden folder before the server makes anything', async () => {
    const { server, operations, performed, ended, record, names } = await fixture();
    photos(server);
    const id = duplicate(operations, '/home/site/photos');
    let seen: { intent: RecordedIntent | undefined; names: string[] } | undefined;
    performed.before = async (request) => {
      if (request.type !== 'mkdir' || seen) return;
      seen = { intent: (await record(id)).at(-1)!.receipt.intent, names: names('/home/site') };
    };
    await ended(id);

    expect(seen!.names).toEqual(['photos']);
    expect(seen!.intent).toMatchObject({
      source: at('/home/site/photos'),
      destination: at('/home/site/photos copy'),
    });
    expect(path.posix.basename(seen!.intent!.staging!)).toMatch(hidden);
    expect(path.posix.dirname(seen!.intent!.staging!)).toBe(at('/home/site'));
  });

  it('keeps the copy under a hidden name only the account can open until all of it is there', async () => {
    const { server, operations, performed, ended, names } = await fixture();
    photos(server);
    const id = duplicate(operations, '/home/site/photos');
    const seen: { request: string; names: string[]; mode: number }[] = [];
    performed.before = (request) => {
      if (!['copy', 'symlink', 'rename'].includes(request.type)) return;
      const staging = names('/home/site').find((name) => hidden.test(name))!;
      const mode = server.nodes.get(`/home/site/${staging}`)!.attrs.permissions!;
      seen.push({ request: request.type, names: names('/home/site'), mode });
    };
    await ended(id);

    expect(seen.map((item) => item.request)).toEqual(['copy', 'symlink', 'copy', 'copy', 'rename']);
    for (const { names: listed, mode, request } of seen) {
      // nothing but the original and the hidden folder, which no other account can open
      expect(listed).toHaveLength(2);
      expect(listed[0]).toMatch(hidden);
      expect(listed[1]).toBe('photos');
      expect(mode).toBe(request === 'rename' ? 0o40750 : 0o40700);
    }
  });

  it('walks the original on the walk lane and makes the copy on the transfer lane', async () => {
    const { server, operations, ended, lanes } = await fixture();
    photos(server);
    await ended(duplicate(operations, '/home/site/photos'));
    for (const [lane, type] of lanes) {
      if (type === 'list' || type === 'readlink') expect(lane, type).toBe('walk');
      if (['mkdir', 'symlink', 'copy', 'setstat'].includes(type))
        expect(lane, type).toBe('transfer');
    }
    expect(lanes.filter(([, type]) => type === 'setstat')).toHaveLength(3);
  });

  it('says the copy of a folder of empty folders is whole once it has its name', async () => {
    const { server, operations, ended } = await fixture();
    for (let depth = 0; depth < 4; depth++)
      server.directory('/home/site/photos' + '/inner'.repeat(depth));
    const job = await ended(duplicate(operations, '/home/site/photos'));
    expect(job).toMatchObject({ status: 'completed', bytesDone: 0, bytesTotal: 0, progress: 1 });
    expect(server.nodes.has('/home/site/photos copy/inner/inner/inner')).toBe(true);
  });

  it('acts in the folder the server resolves, when the plane came through a link', async () => {
    const { server, operations, ended, names } = await fixture();
    photos(server);
    server.link('/home/www', '/home/site');
    const job = await ended(duplicate(operations, '/home/www/photos'));
    expect(job.completed).toEqual([
      { source: at('/home/www/photos'), destination: at('/home/site/photos copy') },
    ]);
    expect(names('/home/site')).toEqual(['photos', 'photos copy']);
  });
});

describe('a folder a copy on a server does not take', () => {
  const refused = async (prepare: (made: Fixture) => void, options?: FakeSFTPOptions) => {
    const made = await fixture(options);
    prepare(made);
    const before = [...made.server.nodes.keys()].sort();
    const job = await made.ended(duplicate(made.operations, '/home/site/photos'));
    expect(job).toMatchObject({ status: 'failed', errorCount: 1 });
    expect(job.undoable).toBeFalsy();
    // refused before anything was recorded as about to happen, and nothing was made
    expect(job.recovery).toBeUndefined();
    expect([...made.server.nodes.keys()].sort()).toEqual(before);
    for (const type of ['mkdir', 'copy', 'symlink', 'setstat', 'rename'])
      expect(
        made.performed.requests.some((request) => request.type === type),
        type,
      ).toBe(false);
    return job.errors[0]!.message;
  };

  it('is refused when it holds a pipe or a socket', async () => {
    for (const kind of ['fifo', 'socket'] as const) {
      const message = await refused(({ server }) => {
        photos(server);
        server.special('/home/site/photos/raw/queue', kind);
      });
      expect(message).toBe(
        '“photos” was not duplicated. It holds “raw/queue”, which is neither a file, a link nor a folder.',
      );
    }
  });

  it('is refused when it holds a name that is not text', async () => {
    const message = await refused(({ server }) => server.directory('/home/site/photos'), {
      hostileNames: [Buffer.from([0x66, 0xff, 0x6f])],
    });
    expect(message).toBe(
      '“photos” was not duplicated. It holds an item whose name the server gives in bytes that are not text.',
    );
  });

  it('is refused when it holds more items than a copy takes', async () => {
    const message = await refused(({ server }) => {
      server.directory('/home/site/photos');
      // with the folder itself, one more than a copy takes
      for (let index = 0; index < remoteLimits.copyFolderItems; index++)
        server.file(`/home/site/photos/${index}.jpg`);
    });
    expect(message).toBe(
      '“photos” was not duplicated. With what it holds it is more than 10,000 items, more than Viewer copies on a server at once.',
    );
  });

  it('is refused when its folders are nested deeper than a copy takes, and copied when they are not', async () => {
    const message = await refused(({ server }) => {
      for (let depth = 0; depth <= remoteLimits.copyFolderDepth + 1; depth++)
        server.directory('/home/site/photos' + '/d'.repeat(depth));
    });
    expect(message).toBe('“photos” was not duplicated. It holds folders more than 64 deep.');

    const { server, operations, ended } = await fixture();
    for (let depth = 0; depth <= remoteLimits.copyFolderDepth; depth++)
      server.directory('/home/site/photos' + '/d'.repeat(depth));
    const job = await ended(duplicate(operations, '/home/site/photos'));
    expect(job.status, job.errors[0]?.message).toBe('completed');
    expect(server.nodes.has('/home/site/photos copy' + '/d'.repeat(64))).toBe(true);
  });

  it('is refused when it holds the Trash of the account', async () => {
    const { server, operations, ended, names } = await fixture();
    server.directory('/home/.local');
    server.directory('/home/.local/share');
    const job = await ended(duplicate(operations, '/home/.local'));
    expect(job.status).toBe('failed');
    expect(job.errors[0]!.message).toBe(
      '“.local” was not duplicated. This folder holds the Trash of your account on the server.',
    );
    expect(names('/home')).toEqual(['.local', 'site']);
  });

  it('is refused when its files need more room than the server’s disk has', async () => {
    const message = await refused(({ server, performed }) => {
      photos(server);
      const perform = performed.perform;
      performed.perform = async (...request) => {
        const reply = await perform(...request);
        if (reply.type !== 'statvfs') return reply;
        return { ...reply, filesystem: { ...reply.filesystem, availableBlocks: 25n } };
      };
    });
    expect(message).toBe(
      '“photos” was not duplicated. Its files are 350 KB and the server’s disk has 102.4 KB free.',
    );
  });

  it('is refused on a disk that is read-only', async () => {
    const message = await refused(({ server }) => photos(server), {
      subtrees: [{ path: '/home/site', readOnly: true }],
    });
    expect(message).toBe('“photos” was not duplicated. The server’s disk is read-only.');
  });
});

describe('a folder’s copy on a server that does not finish', () => {
  /** What the server's Trash holds of the copy: the hidden folder, whole, or nothing. */
  const parts = (names: Fixture['names']) =>
    names(`${viewerTrash}/files`).filter((name) => hidden.test(name));

  it('moves the part already made to the Trash there, as one folder, and leaves no place to look at', async () => {
    for (const extensions of [true, withoutServerCopy] as const) {
      // room for the original and for part of its copy
      const { server, operations, trash, ended, names } = await fixture({
        extensions,
        quotaBytes: 500_000,
      });
      photos(server);
      const job = await ended(duplicate(operations, '/home/site/photos'));

      expect(job).toMatchObject({ kind: 'duplicate', status: 'failed', errorCount: 1 });
      expect(job.errors[0]!.message.endsWith(' ' + inTrash)).toBe(true);
      expect(job.undoable).toBeFalsy();
      expect(job.completed).toEqual([]);
      expect(job.recovery).toBeUndefined();
      expect(names('/home/site')).toEqual(['photos']);
      const { items } = await trash.list(connection);
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ kind: 'directory' });
      expect(items[0]!.name).toMatch(hidden);
      expect(path.posix.dirname(items[0]!.original!)).toBe('/home/site');
      // what was made before the disk filled went with it
      expect(names(`${viewerTrash}/files/${items[0]!.name}`)).toContain('beach.jpg');
    }
  });

  it('puts the part away when the person cancels between two items', async () => {
    const { server, operations, performed, ended, names } = await fixture();
    photos(server);
    let id = '';
    performed.before = (request) => {
      if (request.type === 'symlink') operations.cancel(id);
    };
    id = duplicate(operations, '/home/site/photos');
    const job = await ended(id);

    expect(job).toMatchObject({ status: 'cancelled', errors: [], detail: inTrash });
    expect(job.undoable).toBeFalsy();
    expect(job.recovery).toBeUndefined();
    expect(names('/home/site')).toEqual(['photos']);
    expect(parts(names)).toHaveLength(1);
    // the copy stopped at the item it was making
    expect(performed.requests.filter((request) => request.type === 'copy')).toHaveLength(1);
  });

  it('puts the part away when the person cancels inside a file’s copy', async () => {
    const { server, operations, performed, ended, names } = await fixture({
      extensions: withoutServerCopy,
    });
    photos(server, pattern(900_000));
    const perform = performed.perform;
    let id = '';
    performed.perform = (server, lane, request, signal, thumbnail, progress) =>
      perform(server, lane, request, signal, thumbnail, (bytes) => {
        progress?.(bytes);
        if (request.type === 'copy') operations.cancel(id);
      });
    id = duplicate(operations, '/home/site/photos');
    const job = await ended(id);

    expect(job).toMatchObject({ status: 'cancelled', errors: [], detail: inTrash });
    expect(names('/home/site')).toEqual(['photos']);
    const [part] = parts(names) as string[];
    expect(part).toMatch(hidden);
    // the file was cut short, and nothing after it was made
    expect(server.nodes.get(`${viewerTrash}/files/${part}/beach.jpg`)!.size).toBeLessThan(900_000);
    expect(names(`${viewerTrash}/files/${part}`)).toEqual(['beach.jpg']);
  });

  it('names the part that stays when the Trash there cannot take it', async () => {
    const { server, operations, ended, names } = await fixture({ quotaBytes: 500_000 });
    photos(server);
    // the one Trash this account could have is open to other accounts
    server.directory(viewerTrash, 0o40755);
    const job = await ended(duplicate(operations, '/home/site/photos'));

    expect(job.status).toBe('failed');
    const [part] = names('/home/site');
    expect(part).toMatch(hidden);
    expect(names('/home/site')).toEqual([part, 'photos']);
    expect(job.errors[0]!.message).toContain(
      `The part already copied stays in the folder, named “${part}”.`,
    );
    expect(job.recovery).toEqual({
      source: at('/home/site/photos'),
      destination: at('/home/site/photos copy'),
      staging: at(`/home/site/${part}`),
    });
    // still the account's alone
    expect(server.nodes.get(`/home/site/${part}`)!.attrs.permissions).toBe(0o40700);
  });
});

describe('an original that changes while its folder’s copy is made', () => {
  const changing = async (change: (server: FakeSFTPServer) => void, after = 'copy') => {
    const made = await fixture();
    photos(made.server);
    let seen = 0;
    made.performed.before = (request) => {
      // once the first file is copied
      if (request.type === after && ++seen === 2) change(made.server);
    };
    const job = await made.ended(duplicate(made.operations, '/home/site/photos'));
    expect(job).toMatchObject({ status: 'failed', errorCount: 1 });
    expect(job.undoable).toBeFalsy();
    expect(made.names('/home/site')).toEqual(['photos']);
    expect(parts(made.names)).toHaveLength(1);
    return job.errors[0]!.message;
  };
  const parts = (names: Fixture['names']) =>
    names(`${viewerTrash}/files`).filter((name) => hidden.test(name));

  it('fails when a file it already copied changes', async () => {
    const message = await changing((server) => {
      server.nodes.get('/home/site/photos/beach.jpg')!.attrs.mtime = 1_600_009_999;
    });
    expect(message).toBe(`${changedWhileCopied} ${inTrash}`);
  });

  it('fails when an item is added to it', async () => {
    const message = await changing((server) => {
      server.file('/home/site/photos/raw/later.raw', Buffer.from('later'));
    });
    expect(message).toBe(`${changedWhileCopied} ${inTrash}`);
  });

  it('fails when a file goes before its turn', async () => {
    const message = await changing((server) => {
      server.nodes.delete('/home/site/photos/raw/beach.raw');
    });
    expect(message).toBe(`${changedWhileCopied} ${inTrash}`);
  });

  it('fails when a file is replaced by a link before its turn', async () => {
    const message = await changing((server) => {
      server.link('/home/site/photos/raw/beach.raw', '../beach.jpg');
    });
    expect(message).toBe(`${changedWhileCopied} ${inTrash}`);
  });

  it('fails when its own permissions change', async () => {
    const message = await changing((server) => {
      server.nodes.get('/home/site/photos')!.attrs.permissions = 0o40700;
    }, 'setstat');
    expect(message).toBe(`${changedWhileCopied} ${inTrash}`);
  });
});

describe('naming a folder’s copy on a server', () => {
  it('takes the next name when another item took the first while the folder was copied', async () => {
    const { server, operations, performed, ended, names } = await fixture();
    photos(server);
    let raced = false;
    performed.before = (request) => {
      if (request.type !== 'rename' || raced) return;
      raced = true;
      server.directory('/home/site/photos copy');
    };
    const job = await ended(duplicate(operations, '/home/site/photos'));

    expect(job).toMatchObject({
      status: 'completed',
      completed: [{ destination: at('/home/site/photos copy 2') }],
    });
    expect(names('/home/site')).toEqual(['photos', 'photos copy', 'photos copy 2']);
    expect(names('/home/site/photos copy')).toEqual([]);
    expect(names('/home/site/photos copy 2')).toEqual(['beach.jpg', 'latest', 'notes.txt', 'raw']);
  });

  it('keeps the copy under its name when the server named it and the answer never came', async () => {
    const { server, operations, performed, ended, names } = await fixture();
    photos(server);
    const perform = performed.perform;
    let unanswered = 0;
    performed.perform = async (...request) => {
      const reply = await perform(...request);
      if (request[2].type !== 'rename' || unanswered++) return reply;
      throw Object.assign(new Error('The server did not answer in time.'), { code: 'ETIMEDOUT' });
    };
    const id = duplicate(operations, '/home/site/photos');
    const job = await ended(id);

    expect(job).toMatchObject({
      status: 'completed',
      errors: [],
      completed: [{ destination: at('/home/site/photos copy') }],
      undoable: true,
    });
    expect(names('/home/site')).toEqual(['photos', 'photos copy']);
    await operations.undo(id);
    expect(names('/home/site')).toEqual(['photos']);
  });

  it('does not take what holds more than the copy for it, when the answer never came', async () => {
    const { server, operations, performed, ended, names } = await fixture();
    photos(server);
    const perform = performed.perform;
    let raced = false;
    performed.perform = async (...request) => {
      const [, , ask] = request;
      if (ask.type !== 'rename' || raced || path.posix.dirname(ask.to) !== '/home/site')
        return perform(...request);
      raced = true;
      // the server moved the copy, then another program put a folder of the same kind there
      const reply = await perform(...request);
      server.directory(`${ask.to}/extra`);
      void reply;
      throw Object.assign(new Error('The server did not answer in time.'), { code: 'ETIMEDOUT' });
    };
    const job = await ended(duplicate(operations, '/home/site/photos'));
    // what is under the name holds an item the copy did not make, so it is not taken for the copy
    expect(job.status).toBe('failed');
    expect(names('/home/site')).toEqual(['photos', 'photos copy']);
    expect(names('/home/site/photos copy')).toContain('extra');
  });
});

describe('undoing a folder’s copy on a server', () => {
  const copied = async () => {
    const made = await fixture();
    photos(made.server);
    const id = duplicate(made.operations, '/home/site/photos');
    const job = await made.ended(id);
    expect(job.status, job.errors[0]?.message).toBe('completed');
    return { ...made, id };
  };

  it('moves the copy, with all it holds, to the Trash there', async () => {
    const { server, operations, trash, id, names } = await copied();
    const before = tree(server, '/home/site/photos copy');
    await operations.undo(id);

    expect(undoable(operations, id)).toBe(false);
    expect(names('/home/site')).toEqual(['photos']);
    expect(await trash.list(connection)).toMatchObject({
      items: [{ name: 'photos copy', original: '/home/site/photos copy', kind: 'directory' }],
      more: 0,
    });
    expect(tree(server, `${viewerTrash}/files/photos copy`)).toEqual(before);
  });

  it('is still offered after Viewer starts again, and checks what the copy held', async () => {
    const { server, operations, again, id, names } = await copied();
    await operations.close();
    const next = again();
    await next.load();
    expect(next.all().find((job) => job.id === id)).toMatchObject({ undoable: true });
    server.file('/home/site/photos copy/raw/added.txt', Buffer.from('added'));
    await expect(next.undo(id)).rejects.toThrow(
      '“photos copy” changed on the server after it was made, so it stays there.',
    );
    server.nodes.delete('/home/site/photos copy/raw/added.txt');
    await next.undo(id);
    expect(names('/home/site')).toEqual(['photos']);
  });

  it('leaves a copy whose items changed since it was made, and stays offered', async () => {
    const changes: [string, (server: FakeSFTPServer) => () => void][] = [
      [
        'a file edited',
        (server) => {
          const node = server.nodes.get('/home/site/photos copy/notes.txt')!;
          const mtime = node.attrs.mtime;
          node.attrs.mtime = mtime! + 60;
          return () => (node.attrs.mtime = mtime);
        },
      ],
      [
        'an item added',
        (server) => {
          server.file('/home/site/photos copy/raw/empty/new.txt');
          return () => server.nodes.delete('/home/site/photos copy/raw/empty/new.txt');
        },
      ],
      [
        'an item taken away',
        (server) => {
          const node = server.nodes.get('/home/site/photos copy/latest')!;
          server.nodes.delete('/home/site/photos copy/latest');
          return () => server.nodes.set('/home/site/photos copy/latest', node);
        },
      ],
      [
        'a folder’s permissions changed',
        (server) => {
          const node = server.nodes.get('/home/site/photos copy/raw')!;
          node.attrs.permissions = 0o40755;
          return () => (node.attrs.permissions = 0o40700);
        },
      ],
      [
        'a link pointed elsewhere',
        (server) => {
          const node = server.nodes.get('/home/site/photos copy/latest')!;
          node.target = 'notes.txt';
          return () => (node.target = 'beach.jpg');
        },
      ],
    ];
    const { server, operations, id, names } = await copied();
    for (const [what, change] of changes) {
      const undo = change(server);
      await expect(operations.undo(id), what).rejects.toThrow(
        '“photos copy” changed on the server after it was made, so it stays there.',
      );
      expect(undoable(operations, id), what).toBe(true);
      expect(names('/home/site'), what).toEqual(['photos', 'photos copy']);
      undo();
    }
    expect(names(viewerTrash)).toEqual([]);
    await operations.undo(id);
    expect(names('/home/site')).toEqual(['photos']);
  });

  it('finds an Undo done when its answer was lost with the connection', async () => {
    const { server, operations, performed, id, names } = await copied();
    const perform = performed.perform;
    performed.perform = async (...request) => {
      const reply = await perform(...request);
      if (request[2].type === 'rename') throw new Error('The connection to the server was lost.');
      return reply;
    };
    await expect(operations.undo(id)).rejects.toThrow('The connection to the server was lost.');
    expect(undoable(operations, id)).toBe(true);
    performed.perform = perform;
    const renames = server.renameEvents.length;
    await operations.undo(id);
    expect(server.renameEvents).toHaveLength(renames);
    expect(undoable(operations, id)).toBe(false);
    expect(names(`${viewerTrash}/files`)).toEqual(['photos copy']);
  });
});

const real = process.env.VIEWER_TEST_SFTP_SERVER === '1' && existsSync('/usr/libexec/sftp-server');
describe.runIf(real)('OpenSSH sftp-server', () => {
  const sessions: SFTPInterop[] = [];
  afterEach(async () => {
    for (const session of sessions.splice(0)) await session.stop();
  });

  it('duplicates a folder with its files, links and folders, and undoes the copy', async () => {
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
      await temporaryRoot('viewer-remote-duplicate-folder-'),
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
    const original = path.join(site, 'Fotografii ș 100%');
    const bytes = pattern(3_000_000);
    await mkdir(path.join(original, 'brute', 'gol'), { recursive: true });
    await writeFile(path.join(original, 'plajă.jpg'), bytes);
    await writeFile(path.join(original, 'brute', 'plajă.raw'), pattern(70_000));
    await symlink('plajă.jpg', path.join(original, 'ultima'));
    await chmod(path.join(original, 'plajă.jpg'), 0o640);
    await chmod(path.join(original, 'brute', 'gol'), 0o555);
    await chmod(path.join(original, 'brute'), 0o700);
    await chmod(original, 0o750);
    const dated = [
      [path.join(original, 'plajă.jpg'), 1_650_000_000],
      [path.join(original, 'brute', 'plajă.raw'), 1_650_000_100],
      [path.join(original, 'brute', 'gol'), 1_650_000_200],
      [path.join(original, 'brute'), 1_650_000_300],
      [original, 1_650_000_400],
    ] as const;
    for (const [file, time] of dated) await utimes(file, time, time);
    const place = (file: string) => `viewer-sftp://${connection}${path.join(root, file)}`;

    const id = operations.startRemote({
      type: 'duplicate',
      locations: [place('site/Fotografii ș 100%')],
    });
    await operations.drained();
    const job = operations.all().find((item) => item.id === id)!;
    expect(job.status, job.errors[0]?.message).toBe('completed');
    expect(job.bytesDone).toBe(3_070_000);
    expect((await readdir(site)).sort()).toEqual(['Fotografii ș 100%', 'Fotografii ș 100% copy']);
    const copy = path.join(site, 'Fotografii ș 100% copy');
    expect((await readFile(path.join(copy, 'plajă.jpg'))).equals(bytes)).toBe(true);
    expect(await readlink(path.join(copy, 'ultima'))).toBe('plajă.jpg');
    // each folder has its original's permissions and time, set after what it holds was made
    for (const [file, time] of dated) {
      const made = await lstat(path.join(copy, path.relative(original, file)));
      const own = await lstat(file);
      expect(made.mode, file).toBe(own.mode);
      expect(Math.floor(made.mtimeMs / 1000), file).toBe(time);
    }

    await operations.undo(id);
    expect(await readdir(site)).toEqual(['Fotografii ș 100%']);
    expect(await readdir(path.join(root, '.viewer-trash', 'files'))).toEqual([
      'Fotografii ș 100% copy',
    ]);
    // a copy makes folders, files and links, sets them and renames: it removes nothing
    const asked = new Set(session.requests.map((request) => request.kind));
    for (const kind of ['mkdir', 'symlink', 'setstat', 'rename'] as const)
      expect(asked.has(kind), kind).toBe(true);
  });
});

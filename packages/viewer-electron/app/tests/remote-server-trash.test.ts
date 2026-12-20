/**
 * Removal on a server (ADR 0023, package 7): an item is renamed into the Trash of the account
 * there with a record beside it, and renamed back by Undo or from the restore list. Nothing is
 * ever deleted: when no safe Trash on the item's disk can be used, the item stays.
 */
import { existsSync } from 'node:fs';
import { lstat, mkdir, readFile, readdir, readlink, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { remoteConnection } from '../src/domain/remote/connections';
import { remoteLimits } from '../src/domain/remote/limits';
import { trashListShown } from '../src/domain/remote/trash';
import { RemoteConnections } from '../src/desktop/remote/connections';
import type { RemoteCaller } from '../src/desktop/remote/connections';
import { ServerTrash } from '../src/desktop/remote/server-trash';
import type { RemotePrimitive } from '../src/desktop/remote/session';
import { temporaryRoot } from '../tools/temporary';
import type { FakeSFTPOptions } from './support/fake-sftp-server';
import type { FakeSFTPServer } from './support/fake-sftp-server';
import { sftpFixture } from './support/sftp-fixture';
import { sftpInterop } from './support/sftp-interop';
import type { SFTPInterop } from './support/sftp-interop';
import { buildFakeSSH, fakeSSHExecutable } from './support/remote-transport';
import type { FakeSSHFixture } from './support/remote-transport';
import { performOn } from './support/sftp-perform';
import type { PerformedRequests } from './support/sftp-perform';

vi.mock('electron', () => ({ utilityProcess: { fork: vi.fn() }, shell: {} }));

const connection = 'server01';
const at = (file: string) => `viewer-sftp://${connection}${file}`;
const when = new Date('2026-12-20T10:11:12Z');
const viewerTrash = '/home/.viewer-trash';
const homeTrash = '/home/.local/share/Trash';

interface Fixture {
  server: FakeSFTPServer;
  trash: ServerTrash;
  performed: PerformedRequests;
  dataPath: string;
  /** Another instance over the same record of moves, as after Viewer starts again. */
  again(): ServerTrash;
  log(): Promise<{ type: string; [key: string]: unknown }[]>;
  names(folder: string): string[];
}
const servers: FakeSFTPServer[] = [];
afterEach(() => {
  // stopping also checks that no removal, replacement or truncation packet was ever sent
  for (const server of servers.splice(0)) server.stop();
});

async function fixture(options: FakeSFTPOptions = {}): Promise<Fixture> {
  const { client, server } = sftpFixture(options);
  servers.push(server);
  await client.connect();
  const performed = performOn(client);
  const dataPath = await temporaryRoot('viewer-server-trash-');
  let next = 0;
  const make = () =>
    new ServerTrash({
      remote: performed,
      dataPath,
      now: () => when,
      id: () => `move-${++next}`,
    });
  return {
    server,
    performed,
    dataPath,
    trash: make(),
    again: make,
    log: async () =>
      (await readFile(path.join(dataPath, 'server-trash-v1.jsonl'), 'utf8'))
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line)),
    names: (folder) =>
      [...server.nodes.keys()]
        .filter((file) => path.dirname(file) === folder)
        .map((file) => path.basename(file))
        .sort(),
  };
}
const mode = (server: FakeSFTPServer, file: string) => server.nodes.get(file)!.attrs.permissions!;

describe('moving an item to a server’s Trash', () => {
  it('makes Viewer’s own Trash in a home without one, closed to everyone else', async () => {
    const { server, trash, names } = await fixture();
    server.directory('/home/site');
    server.file('/home/site/notes.txt', Buffer.from('twelve bytes'));
    const receipt = await trash.trash(at('/home/site/notes.txt'));

    expect(receipt).toMatchObject({
      id: 'move-1',
      connection,
      name: 'notes.txt',
      source: '/home/site/notes.txt',
      destination: `${viewerTrash}/files/notes.txt`,
      info: `${viewerTrash}/info/notes.txt.trashinfo`,
      trashed: when.getTime(),
    });
    expect(names('/home/site')).toEqual([]);
    expect(server.bytes(`${viewerTrash}/files/notes.txt`).toString()).toBe('twelve bytes');
    expect(server.bytes(`${viewerTrash}/info/notes.txt.trashinfo`).toString()).toBe(
      '[Trash Info]\nPath=/home/site/notes.txt\nDeletionDate=2026-12-20T10:11:12\n',
    );
    for (const folder of [viewerTrash, `${viewerTrash}/files`, `${viewerTrash}/info`])
      expect(mode(server, folder) & 0o777, folder).toBe(0o700);
    expect(mode(server, `${viewerTrash}/info/notes.txt.trashinfo`) & 0o777).toBe(0o600);
    // the record was flushed by the server before the item moved
    expect(server.fsyncs).toEqual([`${viewerTrash}/info/notes.txt.trashinfo`]);
    // nothing was made under ~/.local, which this home does not have
    expect(server.nodes.has('/home/.local')).toBe(false);
  });

  it('uses the home Trash other programs keep, and a free name in it', async () => {
    const { server, trash, names } = await fixture();
    server.directory('/home/.local');
    server.directory('/home/.local/share');
    server.directory(homeTrash, 0o40700);
    server.directory(`${homeTrash}/files`, 0o40700);
    server.directory(`${homeTrash}/info`, 0o40700);
    // taken by an item, by a record without its item, and by an item without its record
    server.file(`${homeTrash}/files/a.txt`);
    server.file(`${homeTrash}/info/a.txt.trashinfo`);
    server.file(`${homeTrash}/info/a.txt.2.trashinfo`);
    server.file(`${homeTrash}/files/a.txt.3`);
    server.directory('/home/site');
    server.file('/home/site/a.txt', Buffer.from('mine'));

    const receipt = await trash.trash(at('/home/site/a.txt'));
    expect(receipt.destination).toBe(`${homeTrash}/files/a.txt.4`);
    expect(receipt.info).toBe(`${homeTrash}/info/a.txt.4.trashinfo`);
    expect(server.bytes(`${homeTrash}/files/a.txt.4`).toString()).toBe('mine');
    expect(names(`${homeTrash}/files`)).toEqual(['a.txt', 'a.txt.3', 'a.txt.4']);
    expect(server.nodes.has(viewerTrash)).toBe(false);
  });

  it('makes the home Trash when ~/.local/share is there without one', async () => {
    const { server, trash } = await fixture();
    server.directory('/home/.local');
    server.directory('/home/.local/share');
    server.file('/home/a.txt');
    const receipt = await trash.trash(at('/home/a.txt'));
    expect(receipt.destination).toBe(`${homeTrash}/files/a.txt`);
    expect(mode(server, homeTrash) & 0o777).toBe(0o700);
  });

  it('writes its intent on this Mac before the record on the server, then the receipt', async () => {
    const { server, trash, performed, log } = await fixture();
    server.file('/home/a.txt');
    const seen: string[][] = [];
    performed.before = async (request) => {
      if (request.type === 'write' || request.type === 'rename')
        seen.push((await log()).map((line) => line.type));
    };
    await trash.trash(at('/home/a.txt'));
    expect(seen).toEqual([['intent'], ['intent']]);
    expect(await log()).toEqual([
      {
        type: 'intent',
        id: 'move-1',
        connection,
        source: '/home/a.txt',
        root: viewerTrash,
        at: when.getTime(),
      },
      { type: 'receipt', receipt: expect.objectContaining({ id: 'move-1' }) },
    ]);
  });

  it('moves a link itself and leaves what it points to', async () => {
    const { server, trash, names } = await fixture();
    server.directory('/home/site');
    server.file('/home/site/target.txt', Buffer.from('kept'));
    server.link('/home/site/shortcut', 'target.txt');
    const receipt = await trash.trash(at('/home/site/shortcut'));
    expect(names('/home/site')).toEqual(['target.txt']);
    expect(server.nodes.get(receipt.destination)).toMatchObject({
      kind: 'symlink',
      target: 'target.txt',
    });
    expect(receipt.proof).toEqual({
      complete: true,
      entries: [expect.objectContaining({ path: '', kind: 'link', target: 'target.txt' })],
    });
  });

  it('names the item by its folder’s real place when the folder was reached through a link', async () => {
    const { server, trash } = await fixture();
    server.directory('/home/data');
    server.file('/home/data/a.txt');
    server.link('/home/shortcut', 'data');
    const receipt = await trash.trash(at('/home/shortcut/a.txt'));
    expect(receipt.source).toBe('/home/data/a.txt');
    expect(server.bytes(receipt.info).toString()).toContain('Path=/home/data/a.txt\n');
  });

  it('proves a folder by everything in it', async () => {
    const { server, trash } = await fixture();
    server.directory('/home/site');
    server.directory('/home/site/css', 0o40700);
    server.file('/home/site/css/main.css', Buffer.from('body{}'));
    server.file('/home/site/index.html', Buffer.from('<html>'));
    server.link('/home/site/latest', 'index.html');
    const { proof } = await trash.trash(at('/home/site'));
    expect(proof.complete).toBe(true);
    expect(
      proof.entries.map((entry) => [entry.path, entry.kind, entry.size, entry.target]),
    ).toEqual([
      ['', 'directory', undefined, undefined],
      ['css', 'directory', undefined, undefined],
      ['css/main.css', 'file', '6', undefined],
      ['index.html', 'file', '6', undefined],
      ['latest', 'link', undefined, 'index.html'],
    ]);
    expect(proof.entries[1]).toMatchObject({ permissions: 0o40700, mtime: 1_700_000_000 });
  });

  it('gives two items of one name their own names, also when moved at once', async () => {
    const { server, trash } = await fixture();
    server.directory('/home/one');
    server.directory('/home/two');
    server.file('/home/one/a.txt', Buffer.from('1'));
    server.file('/home/two/a.txt', Buffer.from('2'));
    const [first, second] = await Promise.all([
      trash.trash(at('/home/one/a.txt')),
      trash.trash(at('/home/two/a.txt')),
    ]);
    expect([first.destination, second.destination]).toEqual([
      `${viewerTrash}/files/a.txt`,
      `${viewerTrash}/files/a.txt.2`,
    ]);
    expect(server.bytes(second.destination).toString()).toBe('2');
    expect(server.bytes(second.info).toString()).toContain('Path=/home/two/a.txt\n');
  });

  it('covers 10,000 items of a larger folder and says the proof is partial', async () => {
    const { server, trash } = await fixture();
    server.directory('/home/many');
    for (let index = 0; index < remoteLimits.proofEntries + 5; index++)
      server.file(`/home/many/file-${String(index).padStart(5, '0')}`);
    const receipt = await trash.trash(at('/home/many'));
    expect(receipt.proof.complete).toBe(false);
    expect(receipt.proof.entries).toHaveLength(remoteLimits.proofEntries);
    expect(server.nodes.has(`${viewerTrash}/files/many/file-00000`)).toBe(true);
    // what it covers is checked again by Undo
    await trash.undo(receipt.id);
    expect(server.nodes.has('/home/many/file-10004')).toBe(true);
  }, 60000);
});

describe('an item that stays where it is', () => {
  const stays = async (
    options: FakeSFTPOptions,
    prepare: (server: FakeSFTPServer) => void,
    item: string,
    message: string,
  ) => {
    const { server, trash, performed } = await fixture(options);
    prepare(server);
    const before = [...server.nodes.keys()].sort();
    await expect(trash.trash(at(item))).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_TRASH_REFUSED',
      message,
    });
    return { server, performed, before };
  };
  const untouched = (server: FakeSFTPServer, before: string[]) =>
    expect([...server.nodes.keys()].sort()).toEqual(before);

  it.each([
    ['/home', 'home'],
    ['/etc', 'etc'],
    ['/', '/'],
    ['/home/.viewer-trash', '.viewer-trash'],
    ['/home/.viewer-trash/files/old.txt', 'old.txt'],
    ['/home/.local/share/Trash/info', 'info'],
  ])('is a folder the server or the account needs: %s', async (item, name) => {
    const { server, performed, before } = await stays(
      {},
      (server) => {
        server.directory('/etc');
        server.directory(viewerTrash, 0o40700);
        server.directory(`${viewerTrash}/files`, 0o40700);
        server.file(`${viewerTrash}/files/old.txt`);
        server.directory('/home/.local');
        server.directory('/home/.local/share');
        server.directory(homeTrash, 0o40700);
        server.directory(`${homeTrash}/info`, 0o40700);
      },
      item,
      `Viewer can’t move “${name}” to the server’s Trash. The server or your account there needs this folder. Nothing was removed.`,
    );
    untouched(server, before);
    expect(performed.requests.some((request) => request.type === 'rename')).toBe(false);
  });

  it('is a folder that holds the account’s Trash', async () => {
    const { server, before } = await stays(
      {},
      (server) => {
        server.directory('/home/.local');
        server.directory('/home/.local/share');
      },
      '/home/.local',
      'Viewer can’t move “.local” to the server’s Trash. This folder holds the Trash of your account on the server. Nothing was removed.',
    );
    untouched(server, before);
  });

  it('is on another disk than the Trash', async () => {
    const { server, performed } = await stays(
      { subtrees: [{ path: '/srv', filesystemID: 2n }] },
      (server) => {
        server.directory('/srv');
        server.directory('/srv/data');
        server.file('/srv/data/big.bin');
      },
      '/srv/data/big.bin',
      'Viewer can’t move “big.bin” to the server’s Trash. This item is on another disk of the server than the Trash of your account there. Nothing was removed.',
    );
    expect(server.nodes.has('/srv/data/big.bin')).toBe(true);
    // no record was written and no Trash folder made for a move that could not happen
    expect(performed.requests.some((request) => request.type === 'write')).toBe(false);
    expect(performed.requests.some((request) => request.type === 'mkdir')).toBe(false);
    expect(server.nodes.has(viewerTrash)).toBe(false);
  });

  it('is on a server that does not say which disk a folder is on', async () => {
    const { server, before } = await stays(
      { extensions: false },
      (server) => server.file('/home/a.txt'),
      '/home/a.txt',
      'Viewer can’t move “a.txt” to the server’s Trash. The server does not say which disk its folders are on. Nothing was removed.',
    );
    untouched(server, before);
  });

  it('is on a read-only disk', async () => {
    const { server, before } = await stays(
      { subtrees: [{ path: '/', readOnly: true }] },
      (server) => server.file('/home/a.txt'),
      '/home/a.txt',
      'Viewer can’t move “a.txt” to the server’s Trash. The server’s disk is read-only. Nothing was removed.',
    );
    untouched(server, before);
  });

  it('is on a server that will not make a Trash folder, with the server’s own reason', async () => {
    const { server, trash, performed } = await fixture();
    server.file('/home/a.txt');
    const before = [...server.nodes.keys()].sort();
    const perform = performed.perform;
    performed.perform = async (...request) => {
      if (request[2].type === 'mkdir')
        throw Object.assign(new Error('Permission denied'), { code: 'VIEWER_REMOTE_DENIED' });
      return perform(...request);
    };
    await expect(trash.trash(at('/home/a.txt'))).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_TRASH_REFUSED',
      message:
        'Viewer can’t move “a.txt” to the server’s Trash. The server would not make a Trash folder: Permission denied. Nothing was removed.',
    });
    untouched(server, before);
  });

  it('has a Trash on a read-only disk', async () => {
    const { server } = await stays(
      { subtrees: [{ path: '/', readOnly: true }] },
      (server) => {
        server.directory(viewerTrash, 0o40700);
        server.directory(`${viewerTrash}/files`, 0o40700);
        server.directory(`${viewerTrash}/info`, 0o40700);
        server.file('/home/a.txt');
      },
      '/home/a.txt',
      'Viewer can’t move “a.txt” to the server’s Trash. The server’s disk is read-only. Nothing was removed.',
    );
    expect(server.nodes.has('/home/a.txt')).toBe(true);
  });

  it.each([
    ['a link', (server: FakeSFTPServer) => server.link(viewerTrash, '/tmp/elsewhere')],
    [
      'another account’s',
      (server: FakeSFTPServer) => {
        server.directory(viewerTrash, 0o40700).attrs.uid = 0;
      },
    ],
    ['open to others', (server: FakeSFTPServer) => server.directory(viewerTrash, 0o40755)],
    [
      'holding a files folder others can write to',
      (server: FakeSFTPServer) => {
        server.directory(viewerTrash, 0o40700);
        server.directory(`${viewerTrash}/files`, 0o40770);
      },
    ],
    [
      'holding an info folder that is a link',
      (server: FakeSFTPServer) => {
        server.directory(viewerTrash, 0o40700);
        server.directory(`${viewerTrash}/files`, 0o40700);
        server.link(`${viewerTrash}/info`, '/tmp');
      },
    ],
  ])('has only a Trash that is %s', async (_what, prepare) => {
    const { server, before, performed } = await stays(
      {},
      (server) => {
        server.directory('/tmp');
        server.directory('/tmp/elsewhere');
        prepare(server);
        server.file('/home/a.txt');
      },
      '/home/a.txt',
      'Viewer can’t move “a.txt” to the server’s Trash. The Trash folder of your account on the server is a link, belongs to another account or is open to other accounts. Nothing was removed.',
    );
    untouched(server, before);
    expect(performed.requests.some((request) => request.type === 'write')).toBe(false);
  });

  it('skips an unsafe home Trash for Viewer’s own', async () => {
    const { server, trash } = await fixture();
    server.directory('/home/.local');
    server.directory('/home/.local/share');
    server.directory(homeTrash, 0o40777);
    server.file('/home/a.txt');
    const receipt = await trash.trash(at('/home/a.txt'));
    expect(receipt.destination).toBe(`${viewerTrash}/files/a.txt`);
  });

  it('skips a home Trash under a folder others can write to, or of another account', async () => {
    for (const spoil of [
      (server: FakeSFTPServer) => {
        server.nodes.get('/home/.local/share')!.attrs.permissions = 0o40777;
      },
      (server: FakeSFTPServer) => {
        server.nodes.get('/home/.local/share')!.attrs.uid = 0;
      },
    ]) {
      const { server, trash } = await fixture();
      server.directory('/home/.local');
      server.directory('/home/.local/share');
      spoil(server);
      server.file('/home/a.txt');
      const receipt = await trash.trash(at('/home/a.txt'));
      expect(receipt.destination).toBe(`${viewerTrash}/files/a.txt`);
      expect(server.nodes.has(homeTrash)).toBe(false);
    }
  });

  it('is on a server whose disks all answer to the same empty name', async () => {
    const { server, before } = await stays(
      { subtrees: [{ path: '/', filesystemID: 0n }] },
      (server) => server.file('/home/a.txt'),
      '/home/a.txt',
      'Viewer can’t move “a.txt” to the server’s Trash. The server does not say which disk its folders are on. Nothing was removed.',
    );
    // no Trash folder is made for a move that cannot happen
    untouched(server, before);
  });

  it('has a Trash on a full disk', async () => {
    const { server, trash, performed } = await fixture();
    server.file('/home/a.txt');
    const perform = performed.perform;
    performed.perform = async (...request) => {
      const reply = await perform(...request);
      return reply.type === 'statvfs'
        ? { ...reply, filesystem: { ...reply.filesystem, availableBlocks: 0n } }
        : reply;
    };
    await expect(trash.trash(at('/home/a.txt'))).rejects.toMatchObject({
      message:
        'Viewer can’t move “a.txt” to the server’s Trash. The server’s disk is full. Nothing was removed.',
    });
    expect(server.nodes.has('/home/a.txt')).toBe(true);
    expect(performed.requests.some((request) => request.type === 'write')).toBe(false);
    expect(server.nodes.has(viewerTrash)).toBe(false);
  });

  it('skips a home Trash reached through a link', async () => {
    const { server, trash } = await fixture();
    server.directory('/home/elsewhere');
    server.directory('/home/elsewhere/share');
    server.link('/home/.local', 'elsewhere');
    server.file('/home/a.txt');
    const receipt = await trash.trash(at('/home/a.txt'));
    expect(receipt.destination).toBe(`${viewerTrash}/files/a.txt`);
    expect(server.nodes.has('/home/elsewhere/share/Trash')).toBe(false);
  });

  it('is gone before it could be moved', async () => {
    const { trash } = await fixture();
    await expect(trash.trash(at('/home/nothing.txt'))).rejects.toMatchObject({
      code: 'ENOENT',
      message: '“nothing.txt” is no longer in its folder on the server.',
    });
  });

  it('keeps the record it wrote when the server then refuses the move, and says where it is', async () => {
    const { server, trash, performed, log } = await fixture();
    server.file('/home/a.txt', Buffer.from('still here'));
    performed.before = (request) => {
      // another program takes the name between Viewer's look and its rename
      if (request.type === 'rename') server.file(request.to, Buffer.from('theirs'));
    };
    const info = `${viewerTrash}/info/a.txt.trashinfo`;
    await expect(trash.trash(at('/home/a.txt'))).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_TRASH_ORPHAN',
      message: `Viewer can’t move “a.txt” to the server’s Trash. The server would not move it: The server destination already exists. Nothing was removed. The Trash record written for it stays at ${info}.`,
    });
    expect(server.bytes('/home/a.txt').toString()).toBe('still here');
    expect(server.bytes(`${viewerTrash}/files/a.txt`).toString()).toBe('theirs');
    expect(server.nodes.has(info)).toBe(true);
    expect((await log()).map((line) => [line.type, line.info])).toEqual([
      ['intent', undefined],
      ['failed', info],
    ]);
    expect(await trash.undoable(connection)).toEqual([]);
  });

  it('says so when a thousand names are taken', async () => {
    const { server, trash } = await fixture();
    server.directory(viewerTrash, 0o40700);
    server.directory(`${viewerTrash}/files`, 0o40700);
    server.directory(`${viewerTrash}/info`, 0o40700);
    server.file(`${viewerTrash}/files/a.txt`);
    for (let attempt = 1; attempt < remoteLimits.trashInfoAttempts; attempt++)
      server.file(`${viewerTrash}/files/a.txt.${attempt + 1}`);
    server.file('/home/a.txt');
    await expect(trash.trash(at('/home/a.txt'))).rejects.toMatchObject({
      message:
        'Viewer can’t move “a.txt” to the server’s Trash. The server’s Trash holds too many items of this name. Nothing was removed.',
    });
    expect(server.nodes.has('/home/a.txt')).toBe(true);
  });
});

describe('undoing a move', () => {
  const moved = async () => {
    const made = await fixture();
    made.server.directory('/home/site');
    made.server.directory('/home/site/css');
    made.server.file('/home/site/css/main.css', Buffer.from('body{}'));
    made.server.file('/home/site/index.html', Buffer.from('<html>'));
    const receipt = await made.trash.trash(at('/home/site'));
    return { ...made, receipt };
  };

  it('puts the item back under its name and keeps its Trash record', async () => {
    const { server, trash, receipt, names, log } = await moved();
    expect((await trash.undoable(connection)).map((item) => item.id)).toEqual(['move-1']);
    await trash.undo(receipt.id);
    expect(server.bytes('/home/site/css/main.css').toString()).toBe('body{}');
    expect(names(`${viewerTrash}/files`)).toEqual([]);
    expect(names(`${viewerTrash}/info`)).toEqual(['site.trashinfo']);
    expect(await trash.undoable(connection)).toEqual([]);
    expect((await log()).at(-1)).toEqual({ type: 'restored', id: 'move-1', at: when.getTime() });
    await expect(trash.undo(receipt.id)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_TRASH_UNKNOWN',
      message: 'This move can no longer be undone.',
    });
  });

  it('is still offered after Viewer starts again, and not once it was undone', async () => {
    const { server, receipt, again } = await moved();
    const second = again();
    expect((await second.undoable(connection)).map((item) => item.source)).toEqual(['/home/site']);
    expect(await second.undoable('server02')).toEqual([]);
    await second.undo(receipt.id);
    expect(server.nodes.has('/home/site/index.html')).toBe(true);
    expect(await again().undoable(connection)).toEqual([]);
  });

  it('survives a line of its record cut short by a crash', async () => {
    const { dataPath, again } = await moved();
    const file = path.join(dataPath, 'server-trash-v1.jsonl');
    await writeFile(file, (await readFile(file, 'utf8')) + '{"type":"receipt","rece');
    expect((await again().undoable(connection)).map((item) => item.id)).toEqual(['move-1']);
  });

  it.each([
    [
      'a file in it changed',
      (server: FakeSFTPServer) =>
        server.file(`${viewerTrash}/files/site/index.html`, Buffer.from('x')),
      '“site” changed in the server’s Trash after it was moved there. It stays in the Trash.',
    ],
    [
      'something was added to it',
      (server: FakeSFTPServer) => server.file(`${viewerTrash}/files/site/new.txt`),
      '“site” changed in the server’s Trash after it was moved there. It stays in the Trash.',
    ],
    [
      'it is no longer in the Trash',
      (server: FakeSFTPServer) => {
        for (const file of [...server.nodes.keys()])
          if (file.startsWith(`${viewerTrash}/files/site`)) server.nodes.delete(file);
      },
      '“site” is no longer in the server’s Trash.',
    ],
    [
      'its name was taken',
      (server: FakeSFTPServer) => server.directory('/home/site'),
      'Another item is now named “site” in that folder. Rename it, then put “site” back.',
    ],
  ])('leaves everything as it is when %s', async (_what, change, message) => {
    const { server, trash, receipt } = await moved();
    change(server);
    const before = [...server.nodes.keys()].sort();
    await expect(trash.undo(receipt.id)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_TRASH_CHANGED',
      message,
    });
    expect([...server.nodes.keys()].sort()).toEqual(before);
    // the move can still be undone once the person has dealt with it
    expect((await trash.undoable(connection)).map((item) => item.id)).toEqual([receipt.id]);
  });

  it('leaves the item in the Trash when its folder is gone or became a link', async () => {
    const made = await fixture();
    made.server.directory('/home/site');
    made.server.file('/home/site/a.txt');
    const receipt = await made.trash.trash(at('/home/site/a.txt'));
    made.server.nodes.delete('/home/site');
    await expect(made.trash.undo(receipt.id)).rejects.toMatchObject({
      message: 'The folder “a.txt” was in is no longer on the server. It stays in the Trash.',
    });
    made.server.directory('/home/other');
    made.server.link('/home/site', 'other');
    await expect(made.trash.undo(receipt.id)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_TRASH_CHANGED',
    });
    expect(made.server.nodes.has('/home/other/a.txt')).toBe(false);
    expect(made.server.nodes.has(receipt.destination)).toBe(true);
  });

  it('leaves the item in the Trash when a folder above its own became a link', async () => {
    const made = await fixture();
    made.server.directory('/home/work');
    made.server.directory('/home/work/site');
    made.server.file('/home/work/site/a.txt');
    const receipt = await made.trash.trash(at('/home/work/site/a.txt'));
    // the same names now lead somewhere else
    made.server.directory('/home/elsewhere');
    made.server.directory('/home/elsewhere/site');
    made.server.nodes.delete('/home/work/site');
    made.server.nodes.delete('/home/work');
    made.server.link('/home/work', 'elsewhere');
    await expect(made.trash.undo(receipt.id)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_TRASH_CHANGED',
      message: 'The folder “a.txt” was in is no longer on the server. It stays in the Trash.',
    });
    expect(made.server.nodes.has('/home/elsewhere/site/a.txt')).toBe(false);
    expect(made.server.nodes.has(receipt.destination)).toBe(true);
  });

  it('is still offered after a failed connection, which changes nothing', async () => {
    const { trash, receipt, performed } = await moved();
    const perform = performed.perform;
    performed.perform = async () => {
      throw Object.assign(new Error('Connect to this server first.'), {
        code: 'VIEWER_REMOTE_DISCONNECTED',
      });
    };
    await expect(trash.undo(receipt.id)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DISCONNECTED',
    });
    performed.perform = perform;
    await trash.undo(receipt.id);
    expect(await trash.undoable(connection)).toEqual([]);
  });
});

describe('the restore list', () => {
  const listed = async () => {
    const made = await fixture();
    const { server } = made;
    server.directory('/home/site');
    server.file('/home/site/mine.txt', Buffer.from('12345'));
    await made.trash.trash(at('/home/site/mine.txt'));
    // another program's item, in the home Trash, with its own record
    server.directory('/home/.local');
    server.directory('/home/.local/share');
    server.directory(homeTrash, 0o40700);
    server.directory(`${homeTrash}/files`, 0o40700);
    server.directory(`${homeTrash}/info`, 0o40700);
    server.directory(`${homeTrash}/files/Old photos`);
    server.file(
      `${homeTrash}/info/Old photos.trashinfo`,
      Buffer.from('[Trash Info]\nPath=/home/site/Old%20photos\nDeletionDate=2025-03-04T05:06:07\n'),
    ).attrs.mtime = 1_600_000_000;
    // an item without a record, and a record without an item: neither can be put back
    server.file(`${homeTrash}/files/stray.bin`);
    server.file(
      `${homeTrash}/info/gone.txt.trashinfo`,
      Buffer.from('[Trash Info]\nPath=/home/x\n'),
    );
    return made;
  };

  it('lists what has a record, newest first, from both Trash folders', async () => {
    const { trash, server } = await listed();
    const before = [...server.nodes.keys()].sort();
    expect(await trash.list(connection)).toEqual({
      more: 0,
      items: [
        {
          name: 'mine.txt',
          root: viewerTrash,
          kind: 'file',
          size: 5,
          original: '/home/site/mine.txt',
          deleted: '2026-12-20T10:11:12',
          // the server's date of the record, not the time the record states
          removed: 1_700_000_000_000,
        },
        {
          name: 'Old photos',
          root: homeTrash,
          kind: 'directory',
          original: '/home/site/Old photos',
          deleted: '2025-03-04T05:06:07',
          removed: 1_600_000_000_000,
        },
      ],
    });
    // listing makes nothing on the server
    expect([...server.nodes.keys()].sort()).toEqual(before);
  });

  it('is empty on a server without a Trash, and makes none to say so', async () => {
    const { trash, server } = await fixture();
    expect(await trash.list(connection)).toEqual({ items: [], more: 0 });
    expect(server.nodes.has(viewerTrash)).toBe(false);
  });

  it('leaves out a Trash that is not safe to use', async () => {
    const { trash, server } = await listed();
    server.nodes.get(homeTrash)!.attrs.permissions = 0o40777;
    expect((await trash.list(connection)).items.map((item) => item.name)).toEqual(['mine.txt']);
  });

  it('lists an item whose record cannot be read without a place to put it back', async () => {
    const { trash, server } = await listed();
    server.file(`${homeTrash}/info/Old photos.trashinfo`, Buffer.from('not a record'));
    const items = (await trash.list(connection)).items;
    expect(items.find((item) => item.name === 'Old photos')).toEqual({
      name: 'Old photos',
      root: homeTrash,
      kind: 'directory',
    });
  });

  it(`reads the records of the newest ${trashListShown} and counts the rest`, async () => {
    const { trash, server } = await fixture();
    server.directory(viewerTrash, 0o40700);
    server.directory(`${viewerTrash}/files`, 0o40700);
    server.directory(`${viewerTrash}/info`, 0o40700);
    for (let index = 0; index < trashListShown + 7; index++) {
      const name = `item-${String(index).padStart(3, '0')}`;
      server.file(`${viewerTrash}/files/${name}`);
      server.file(
        `${viewerTrash}/info/${name}.trashinfo`,
        Buffer.from(`[Trash Info]\nPath=/home/${name}\n`),
      ).attrs.mtime = 1_700_000_000 + index;
    }
    const listing = await trash.list(connection);
    expect(listing.more).toBe(7);
    expect(listing.items).toHaveLength(trashListShown);
    expect(listing.items[0]).toMatchObject({ name: 'item-206', original: '/home/item-206' });
    expect(listing.items.at(-1)!.name).toBe('item-007');
  }, 30000);

  it('puts an item back where its record says, and keeps the record', async () => {
    const { trash, server, names } = await listed();
    await trash.restore(connection, homeTrash, 'Old photos');
    expect(server.nodes.get('/home/site/Old photos')?.kind).toBe('directory');
    expect(names(`${homeTrash}/files`)).toEqual(['stray.bin']);
    expect(server.nodes.has(`${homeTrash}/info/Old photos.trashinfo`)).toBe(true);
  });

  it('follows a link in the recorded folder to the folder it now names', async () => {
    const { trash, server } = await listed();
    server.link('/home/alias', 'site');
    server.file(`${viewerTrash}/files/x`, Buffer.from('x'));
    server.file(
      `${viewerTrash}/info/x.trashinfo`,
      Buffer.from('[Trash Info]\nPath=/home/alias/x\n'),
    );
    expect(await trash.restore(connection, viewerTrash, 'x')).toBe('/home/site/x');
    expect(server.bytes('/home/site/x').toString()).toBe('x');
  });

  it.each([
    ['a system folder', 'up', '/', '/home/up/etc'],
    ['the Trash', 'shortcut', '.viewer-trash/files', '/home/shortcut/x'],
    ['the home', 'up', '/', '/home/up/home'],
  ])(
    'leaves an item whose record leads through a link to %s',
    async (_what, link, target, recorded) => {
      const { trash, server } = await listed();
      server.directory('/etc');
      server.link(`/home/${link}`, target);
      server.file(`${viewerTrash}/files/x`);
      server.file(
        `${viewerTrash}/info/x.trashinfo`,
        Buffer.from(`[Trash Info]\nPath=${recorded}\n`),
      );
      const before = [...server.nodes.keys()].sort();
      await expect(trash.restore(connection, viewerTrash, 'x')).rejects.toMatchObject({
        code: 'VIEWER_REMOTE_TRASH_CHANGED',
        message: '“x” was in a place Viewer does not put items back to.',
      });
      expect([...server.nodes.keys()].sort()).toEqual(before);
    },
  );

  it('puts nothing back from inside an item of the Trash', async () => {
    const { trash, server } = await listed();
    // a record that would name the inner item, were a name allowed to hold a folder
    server.file(`${homeTrash}/files/Old photos/inner.txt`);
    server.directory(`${homeTrash}/info/Old photos`);
    server.file(
      `${homeTrash}/info/Old photos/inner.txt.trashinfo`,
      Buffer.from('[Trash Info]\nPath=/home/site/inner.txt\n'),
    );
    const before = [...server.nodes.keys()].sort();
    await expect(
      trash.restore(connection, homeTrash, 'Old photos/inner.txt'),
    ).rejects.toMatchObject({
      message: 'This item is not in the Trash of your account on the server.',
    });
    expect([...server.nodes.keys()].sort()).toEqual(before);
  });

  it.each([
    ['others can write to', 0o40770],
    ['others can read', 0o40755],
  ])('puts nothing back from a Trash that %s', async (_what, mode) => {
    const { trash, server } = await listed();
    server.nodes.get(viewerTrash)!.attrs.permissions = mode;
    const before = [...server.nodes.keys()].sort();
    await expect(trash.restore(connection, viewerTrash, 'mine.txt')).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_TRASH_CHANGED',
      message: 'This item is not in the Trash of your account on the server.',
    });
    expect([...server.nodes.keys()].sort()).toEqual(before);
    // and it is not listed either
    expect((await trash.list(connection)).items.map((item) => item.name)).toEqual(['Old photos']);
  });

  it('forgets the Undo of a move whose item was put back from the list', async () => {
    const { trash, server } = await listed();
    expect(await trash.undoable(connection)).toHaveLength(1);
    await trash.restore(connection, viewerTrash, 'mine.txt');
    expect(server.bytes('/home/site/mine.txt').toString()).toBe('12345');
    expect(await trash.undoable(connection)).toEqual([]);
  });

  it.each([
    ['a Trash that is not the account’s', '/tmp/Trash', 'mine.txt'],
    ['a name with a folder in it', viewerTrash, '../info/mine.txt.trashinfo'],
    ['a name that is a folder step', viewerTrash, '..'],
    ['an empty name', viewerTrash, ''],
  ])('refuses %s', async (_what, root, name) => {
    const { trash, server } = await listed();
    const before = [...server.nodes.keys()].sort();
    await expect(trash.restore(connection, root, name)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_TRASH_CHANGED',
      message: 'This item is not in the Trash of your account on the server.',
    });
    expect([...server.nodes.keys()].sort()).toEqual(before);
  });

  it.each([
    ['Path=/etc', '“x” was in a place Viewer does not put items back to.'],
    ['Path=/home', '“x” was in a place Viewer does not put items back to.'],
    ['Path=/home/.viewer-trash/files/y', '“x” was in a place Viewer does not put items back to.'],
    ['Path=relative/x', 'The Trash record of “x” does not say where it was.'],
    [
      'Path=/home/missing/x',
      'The folder “x” was in is no longer on the server. It stays in the Trash.',
    ],
    [
      'Path=/home/site',
      'Another item is now named “site” in that folder. Rename it, then put “x” back.',
    ],
  ])('leaves an item whose record says %s', async (record, message) => {
    const { trash, server } = await listed();
    server.directory('/etc');
    server.file(`${viewerTrash}/files/x`);
    server.file(`${viewerTrash}/info/x.trashinfo`, Buffer.from(`[Trash Info]\n${record}\n`));
    await expect(trash.restore(connection, viewerTrash, 'x')).rejects.toMatchObject({ message });
    expect(server.nodes.has(`${viewerTrash}/files/x`)).toBe(true);
  });
});

const real = process.env.VIEWER_TEST_SFTP_SERVER === '1' && existsSync('/usr/libexec/sftp-server');
describe.runIf(real)('OpenSSH sftp-server', () => {
  const sessions: SFTPInterop[] = [];
  afterEach(async () => {
    for (const session of sessions.splice(0)) await session.stop();
  });

  it('moves a file, a link and a folder to a Trash it makes, and puts them back', async () => {
    const session = await sftpInterop();
    sessions.push(session);
    await session.client.connect();
    const { root } = session;
    const performed = performOn(session.client, root);
    const trash = new ServerTrash({
      remote: performed,
      dataPath: await temporaryRoot('viewer-server-trash-'),
      now: () => when,
    });
    await mkdir(path.join(root, 'site', 'css'), { recursive: true });
    await writeFile(path.join(root, 'site', 'css', 'main.css'), 'body{}');
    await writeFile(path.join(root, 'site', 'Raport ș 100%.txt'), 'raport');
    await symlink('css/main.css', path.join(root, 'site', 'latest'));
    await writeFile(path.join(root, 'notes.txt'), 'notes');
    const place = (file: string) => `viewer-sftp://${connection}${path.join(root, file)}`;

    const file = await trash.trash(place('notes.txt'));
    const link = await trash.trash(place('site/latest'));
    const folder = await trash.trash(place('site'));
    const made = path.join(root, '.viewer-trash');
    expect(file.destination).toBe(path.join(made, 'files', 'notes.txt'));
    for (const item of [made, path.join(made, 'files'), path.join(made, 'info')])
      expect((await lstat(item)).mode & 0o777, item).toBe(0o700);
    expect((await readdir(root)).sort()).toEqual(['.viewer-trash']);
    expect((await readdir(path.join(made, 'files'))).sort()).toEqual([
      'latest',
      'notes.txt',
      'site',
    ]);
    expect(await readFile(file.info, 'utf8')).toBe(
      `[Trash Info]\nPath=${path.join(root, 'notes.txt')}\nDeletionDate=2026-12-20T10:11:12\n`,
    );
    expect((await lstat(file.info)).mode & 0o777).toBe(0o600);
    expect(await readlink(link.destination)).toBe('css/main.css');
    expect(folder.proof.entries.map((entry) => [entry.path, entry.kind, entry.size])).toEqual([
      ['', 'directory', undefined],
      ['Raport ș 100%.txt', 'file', '6'],
      ['css', 'directory', undefined],
      ['css/main.css', 'file', '6'],
    ]);
    // a second item of the same name gets its own
    await writeFile(path.join(root, 'notes.txt'), 'again');
    const second = await trash.trash(place('notes.txt'));
    expect(second.destination).toBe(path.join(made, 'files', 'notes.txt.2'));

    const listing = await trash.list(connection);
    expect(listing.more).toBe(0);
    expect(listing.items.map((item) => [item.name, item.kind, item.original]).sort()).toEqual([
      ['latest', 'link', path.join(root, 'site', 'latest')],
      ['notes.txt', 'file', path.join(root, 'notes.txt')],
      ['notes.txt.2', 'file', path.join(root, 'notes.txt')],
      ['site', 'directory', path.join(root, 'site')],
    ]);

    // newest first is how a person undoes: the folder, then the link that was in it
    await trash.undo(folder.id);
    await trash.undo(link.id);
    expect(await readFile(path.join(root, 'site', 'latest'), 'utf8')).toBe('body{}');
    await trash.undo(second.id);
    expect(await readFile(path.join(root, 'notes.txt'), 'utf8')).toBe('again');
    await expect(trash.undo(file.id)).rejects.toMatchObject({
      message:
        'Another item is now named “notes.txt” in that folder. Rename it, then put “notes.txt” back.',
    });
    expect(await readFile(file.destination, 'utf8')).toBe('notes');
    // every record is still there, as the format expects
    expect((await readdir(path.join(made, 'info'))).sort()).toEqual([
      'latest.trashinfo',
      'notes.txt.2.trashinfo',
      'notes.txt.trashinfo',
      'site.trashinfo',
    ]);
    const sent = performed.requests.map((request: RemotePrimitive) => request.type);
    expect(new Set(sent)).toEqual(
      new Set([
        'home',
        'realpath',
        'stat',
        'statvfs',
        'mkdir',
        'list',
        'write',
        'rename',
        'readlink',
        'read',
      ]),
    );
  }, 60000);

  it('leaves a changed folder in the Trash', async () => {
    const session = await sftpInterop();
    sessions.push(session);
    await session.client.connect();
    const { root } = session;
    const trash = new ServerTrash({
      remote: performOn(session.client, root),
      dataPath: await temporaryRoot('viewer-server-trash-'),
    });
    await mkdir(path.join(root, 'site'));
    await writeFile(path.join(root, 'site', 'index.html'), '<html>');
    const receipt = await trash.trash(`viewer-sftp://${connection}${path.join(root, 'site')}`);
    await writeFile(path.join(receipt.destination, 'index.html'), '<html><body>');
    await expect(trash.undo(receipt.id)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_TRASH_CHANGED',
    });
    expect(existsSync(path.join(root, 'site'))).toBe(false);
    expect(await readFile(path.join(receipt.destination, 'index.html'), 'utf8')).toBe(
      '<html><body>',
    );
  }, 60000);
});

describe('through ssh and the worker', () => {
  const caller: RemoteCaller = { owner: 7, role: 'settings', agentDriven: false };
  const base = remoteConnection.parse({ id: connection, name: 'Build box', host: 'build-box' });
  let ssh: FakeSSHFixture;
  let sockets: string;
  const services: RemoteConnections[] = [];

  beforeAll(async () => {
    ssh = await buildFakeSSH();
    sockets = await temporaryRoot('viewer-sockets-', '/private/tmp');
  }, 30000);
  afterEach(async () => {
    await Promise.all(services.splice(0).map((service) => service.close()));
    vi.unstubAllEnvs();
  });

  it('moves a file to the Trash and puts it back, on a connection that is signed in', async () => {
    vi.stubEnv('VIEWER_REMOTE', '1');
    const bin = await temporaryRoot('viewer-ssh-bin-');
    const remote = new RemoteConnections({
      dataPath: await temporaryRoot('viewer-connections-'),
      worker: ssh.worker,
      helper: '/fixtures/viewer-askpass',
      prompt: async () => null,
      event: () => {},
      backend: 'thread',
      sshExecutable: await fakeSSHExecutable(ssh, bin, path.join(bin, 'ssh.jsonl')),
      temporaryDirectory: sockets,
    });
    services.push(remote);
    const trash = new ServerTrash({
      remote,
      dataPath: await temporaryRoot('viewer-server-trash-'),
      now: () => when,
    });
    await remote.request({ type: 'save', connection: base }, caller);
    // nothing is asked of a server that is not connected
    await expect(trash.trash(at('/hello.txt'))).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DISCONNECTED',
    });
    await remote.request({ type: 'connect', id: base.id }, caller);

    const stat = async (file: string) =>
      remote.perform(connection, 'browse', { type: 'stat', path: file }).then(
        () => true,
        () => false,
      );
    const receipt = await trash.trash(at('/hello.txt'));
    expect(receipt).toMatchObject({
      source: '/hello.txt',
      destination: `${viewerTrash}/files/hello.txt`,
      info: `${viewerTrash}/info/hello.txt.trashinfo`,
    });
    expect(await stat('/hello.txt')).toBe(false);
    expect(await stat(receipt.destination)).toBe(true);
    const started = Date.now();
    const listed = (await trash.list(connection)).items;
    expect(listed).toEqual([
      {
        name: 'hello.txt',
        root: viewerTrash,
        kind: 'file',
        size: 24,
        original: '/hello.txt',
        deleted: '2026-12-20T10:11:12',
        removed: expect.any(Number),
      },
    ]);
    // dated by the server when the record was written, a moment ago
    expect(Math.abs(listed[0]!.removed! - started)).toBeLessThan(60_000);
    await trash.undo(receipt.id);
    expect(await stat('/hello.txt')).toBe(true);
    expect(await stat(receipt.destination)).toBe(false);
    // the worker refuses a rename onto a taken name, and paths that are not absolute
    await expect(
      remote.perform(connection, 'browse', { type: 'rename', path: '/hello.txt', to: '/home' }),
    ).rejects.toThrow('The server destination already exists.');
    await expect(
      remote.perform(connection, 'browse', { type: 'rename', path: '/hello.txt', to: 'x' }),
    ).rejects.toBeTruthy();
    await expect(
      remote.perform(connection, 'browse', { type: 'mkdir', path: '../x', permissions: 0o700 }),
    ).rejects.toBeTruthy();
    expect(await stat('/hello.txt')).toBe(true);
  }, 60000);
});

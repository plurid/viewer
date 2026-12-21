/**
 * Moves between this Mac and a server, and copies and moves between two servers or two folders of
 * one (ADR 0023, package 9). A move copies first and checks the copy; only then does its original
 * go to the Trash of its own side, and when that Trash refuses it, the move ends as a copy with
 * both items in place. Undo puts the original back before the copy goes to its Trash. Between
 * servers the bytes pass through this Mac's memory, never its disk.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Operations } from '../src/desktop/operations/operations';
import { at, pattern, serverTrash, transferFixture } from './support/transfer-fixture';

const move = (operations: Operations, sources: string[], destination: string) =>
  operations.startRemote({ type: 'move', sources, destination });
const copy = (operations: Operations, sources: string[], destination: string) =>
  operations.startRemote({ type: 'copy', sources, destination });
const bothKept = 'The copy is in place, and the original stays where it was.';

describe('moving an item of this Mac to a server', () => {
  it('copies it, then puts the original in this Mac’s Trash; Undo puts it back first', async () => {
    const { server, operations, mac, trash, performed, ended, names, local, macTrashed } =
      await transferFixture();
    const file = path.join(mac, 'notes.txt');
    await writeFile(file, 'mine');
    const id = move(operations, [file], at('/home/site'));
    const job = await ended(id);

    expect(job).toMatchObject({
      kind: 'move',
      status: 'completed',
      undoable: true,
      errors: [],
      completed: [{ source: file, destination: at('/home/site/notes.txt') }],
    });
    expect(server.bytes('/home/site/notes.txt').toString()).toBe('mine');
    expect(await local(mac)).toEqual([]);
    expect(await macTrashed()).toEqual(['notes.txt']);

    // the copy goes to the Trash there only once the original is back
    let backFirst: boolean | undefined;
    performed.before = async (request) => {
      if (request.type === 'rename' && backFirst === undefined)
        backFirst = await readFile(file, 'utf8').then(
          (text) => text === 'mine',
          () => false,
        );
    };
    await operations.undo(id);
    expect(backFirst).toBe(true);
    expect(await readFile(file, 'utf8')).toBe('mine');
    expect(names('/home/site')).toEqual([]);
    expect((await trash.list('server01')).items.map((item) => item.name)).toEqual(['notes.txt']);
  });

  it('ends as a copy, with both items in place, where this Mac’s volume has no Trash', async () => {
    const { server, operations, mac, ended } = await transferFixture({}, { noMacTrash: true });
    const file = path.join(mac, 'notes.txt');
    await writeFile(file, 'mine');
    const job = await ended(move(operations, [file], at('/home/site')));

    expect(job.status).toBe('failed');
    expect(job.errors[0]!.message).toBe(
      `notes.txt was not moved: this volume has no Trash, and Viewer never deletes items. ${bothKept}`,
    );
    expect(await readFile(file, 'utf8')).toBe('mine');
    expect(server.bytes('/home/site/notes.txt').toString()).toBe('mine');
    // the copy keeps its Undo
    expect(job.undoable).toBe(true);
  });

  it('leaves the original where it is when its copy does not finish', async () => {
    const { operations, mac, ended, names, macTrashed } = await transferFixture({
      quotaBytes: 100_000,
    });
    const file = path.join(mac, 'notes.txt');
    await writeFile(file, pattern(300_000));
    const job = await ended(move(operations, [file], at('/home/site')));
    expect(job.status).toBe('failed');
    expect((await readFile(file)).equals(pattern(300_000))).toBe(true);
    expect(await macTrashed()).toEqual([]);
    expect(names('/home/site')).toEqual([]);
  });

  it('keeps the original when it changes after it was copied', async () => {
    const { operations, mac, performed, ended, macTrashed } = await transferFixture();
    const file = path.join(mac, 'notes.txt');
    await writeFile(file, 'mine');
    performed.before = async (request) => {
      // the copy has its name: the person edits the original
      if (request.type === 'rename') await writeFile(file, 'edited');
    };
    const job = await ended(move(operations, [file], at('/home/site')));
    expect(job.errors[0]!.message).toBe(`“notes.txt” changed after it was copied. ${bothKept}`);
    expect(await readFile(file, 'utf8')).toBe('edited');
    expect(await macTrashed()).toEqual([]);
  });
});

describe('moving an item of a server to this Mac', () => {
  it('copies it, then puts the original in the Trash there; Undo puts it back first', async () => {
    const { server, operations, mac, trash, ended, names, local, macTrashed } =
      await transferFixture();
    server.directory('/home/site/www');
    server.file('/home/site/www/index.html', Buffer.from('<h1>www</h1>'));
    const id = move(operations, [at('/home/site/www')], mac);
    const job = await ended(id);

    expect(job).toMatchObject({ kind: 'move', status: 'completed', undoable: true, errors: [] });
    expect(await readFile(path.join(mac, 'www', 'index.html'), 'utf8')).toBe('<h1>www</h1>');
    expect(names('/home/site')).toEqual([]);
    expect((await trash.list('server01')).items.map((item) => item.name)).toEqual(['www']);

    await operations.undo(id);
    expect(names('/home/site/www')).toEqual(['index.html']);
    expect((await local(mac)).filter((name) => !name.startsWith('.'))).toEqual([]);
    expect(await macTrashed()).toEqual(['www']);
  });

  it('ends as a copy, with both items in place, when the Trash there refuses the original', async () => {
    const { server, operations, mac, ended, names } = await transferFixture();
    server.file('/home/site/notes.txt', Buffer.from('theirs'));
    // the one Trash this account could have is open to other accounts
    server.directory(serverTrash, 0o40755);
    const job = await ended(move(operations, [at('/home/site/notes.txt')], mac));

    expect(job.status).toBe('failed');
    expect(job.errors[0]!.message.endsWith(bothKept)).toBe(true);
    expect(names('/home/site')).toEqual(['notes.txt']);
    expect(await readFile(path.join(mac, 'notes.txt'), 'utf8')).toBe('theirs');
    expect(job.undoable).toBe(true);
  });

  it('refuses to move the home folder, before anything is made', async () => {
    const { operations, mac, ended, local } = await transferFixture();
    const job = await ended(move(operations, [at('/home')], mac));
    expect(job.errors[0]!.message).toBe(
      '“home” was not moved. This folder holds the Trash of your account on the server.',
    );
    expect(await local(mac)).toEqual([]);
  });
});

describe('moving and copying between folders of one server', () => {
  it('renames an item into another folder on the same disk, with an Undo', async () => {
    const { server, operations, ended, names, performed } = await transferFixture();
    server.file('/home/site/notes.txt', Buffer.from('mine'));
    server.directory('/home/archive');
    const id = move(operations, [at('/home/site/notes.txt')], at('/home/archive'));
    const job = await ended(id);

    expect(job).toMatchObject({
      status: 'completed',
      completed: [
        { source: at('/home/site/notes.txt'), destination: at('/home/archive/notes.txt') },
      ],
    });
    expect(performed.requests.map((request) => request.type)).not.toContain('copy');
    expect(names('/home/archive')).toEqual(['notes.txt']);
    await operations.undo(id);
    expect(names('/home/site')).toEqual(['notes.txt']);
    expect(names('/home/archive')).toEqual([]);
  });

  it('copies an item to another disk of the server and puts the original in the Trash', async () => {
    const { server, operations, trash, ended, names } = await transferFixture({
      subtrees: [{ path: '/srv', filesystemID: 2n }],
    });
    server.directory('/srv');
    server.directory('/srv/data');
    server.file('/home/site/notes.txt', Buffer.from('mine'));
    const job = await ended(move(operations, [at('/home/site/notes.txt')], at('/srv/data')));
    expect(job).toMatchObject({ status: 'completed', errors: [] });
    expect(server.bytes('/srv/data/notes.txt').toString()).toBe('mine');
    expect(names('/home/site')).toEqual([]);
    expect((await trash.list('server01')).items.map((item) => item.name)).toEqual(['notes.txt']);
  });

  it('copies into the same folder beside the original, and never into itself', async () => {
    const { server, operations, ended, names } = await transferFixture();
    server.directory('/home/site/www');
    server.file('/home/site/www/index.html', Buffer.from('<h1>www</h1>'));
    const beside = await ended(copy(operations, [at('/home/site/www')], at('/home/site')));
    expect(beside.completed).toEqual([
      { source: at('/home/site/www'), destination: at('/home/site/www copy') },
    ]);
    const into = await ended(copy(operations, [at('/home/site/www')], at('/home/site/www')));
    expect(into.errors[0]!.message).toBe('“www” was not copied. A folder cannot go inside itself.');
    expect(names('/home/site')).toEqual(['www', 'www copy']);
  });
});

describe('copying and moving between two servers', () => {
  it('copies a file through this Mac’s memory, with its permissions and date', async () => {
    const { servers, operations, ended, performed } = await transferFixture({}, { servers: 2 });
    const node = servers.get('server01')!.file('/home/site/notes.txt', pattern(200_000), 0o100640);
    node.attrs.mtime = 1_650_000_000;
    const id = copy(operations, [at('/home/site/notes.txt')], at('/home/site', 'server02'));
    const job = await ended(id);

    expect(job).toMatchObject({ status: 'completed', bytesDone: 200_000, errors: [] });
    const two = servers.get('server02')!;
    expect(two.bytes('/home/site/notes.txt').equals(pattern(200_000))).toBe(true);
    expect(two.nodes.get('/home/site/notes.txt')!.attrs).toMatchObject({
      permissions: 0o100640,
      mtime: 1_650_000_000,
    });
    const kinds = performed.requests.map((request) => request.type);
    expect(kinds).toContain('relay');
    expect(kinds).not.toContain('download');
    expect(kinds).not.toContain('upload');
  });

  it('moves a folder with a link, then puts the original in its server’s Trash; Undo puts it back', async () => {
    const { servers, operations, trash, ended, names } = await transferFixture({}, { servers: 2 });
    const one = servers.get('server01')!;
    one.directory('/home/site/www');
    one.file('/home/site/www/index.html', Buffer.from('<h1>www</h1>'));
    one.link('/home/site/www/current', 'index.html');
    const id = move(operations, [at('/home/site/www')], at('/home/site', 'server02'));
    const job = await ended(id);

    expect(job).toMatchObject({ status: 'completed', undoable: true, errors: [] });
    expect(names('/home/site/www', 'server02')).toEqual(['current', 'index.html']);
    expect(servers.get('server02')!.nodes.get('/home/site/www/current')).toMatchObject({
      kind: 'symlink',
      target: 'index.html',
    });
    expect(names('/home/site')).toEqual([]);
    expect((await trash.list('server01')).items.map((item) => item.name)).toEqual(['www']);

    await operations.undo(id);
    expect(names('/home/site/www')).toEqual(['current', 'index.html']);
    expect(names('/home/site', 'server02')).toEqual([]);
    expect((await trash.list('server02')).items.map((item) => item.name)).toEqual(['www']);
  });

  it('fails plainly when the server it copies from is not connected', async () => {
    const { operations, ended, names } = await transferFixture({}, { servers: 2 });
    const job = await ended(
      copy(operations, [at('/home/site/notes.txt', 'server03')], at('/home/site', 'server02')),
    );
    expect(job.status).toBe('failed');
    expect(job.errors[0]!.message).toBe('Connect to this server first.');
    expect(names('/home/site', 'server02')).toEqual([]);
  });
});

describe('a move never leaves an item in neither place', () => {
  it('checks every step of an Undo first, and changes nothing when one is in the way', async () => {
    const { server, operations, mac, ended, macTrashed } = await transferFixture();
    const file = path.join(mac, 'notes.txt');
    await writeFile(file, 'mine');
    const id = move(operations, [file], at('/home/site'));
    await ended(id);
    // another file took the original's place on this Mac
    await writeFile(file, 'another');
    await expect(operations.undo(id)).rejects.toThrow('already exists');
    expect(server.bytes('/home/site/notes.txt').toString()).toBe('mine');
    expect(await macTrashed()).toEqual(['notes.txt']);
    expect(operations.all().find((job) => job.id === id)!.undoable).toBe(true);
    expect(await readFile(file, 'utf8')).toBe('another');
  });
});

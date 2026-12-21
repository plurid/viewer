/**
 * Copies between this Mac and a server (ADR 0023, package 9): a file sent to a server or brought
 * from one, as a job of the one operations queue. A copy is made under a hidden or private name
 * and takes its own once all of it is there; a person's Replace puts the item that had the name in
 * a Trash; Undo moves the copy to the Trash of its side. A copy that does not finish leaves no part
 * of a file under a name of its own. Nothing on a server is replaced or deleted.
 */
import { execFileSync } from 'node:child_process';
import { chmod, lstat, readFile, symlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { asAgent } from '../src/desktop/operations/actor';
import type { Operations } from '../src/desktop/operations/operations';
import { at, pattern, transferFixture } from './support/transfer-fixture';
import type { RecordedIntent } from './support/transfer-fixture';

const copy = (operations: Operations, sources: string[], destination: string) =>
  operations.startRemote({ type: 'copy', sources, destination });
const umask = process.umask();
const inServerTrash = 'The part already copied is in the Trash of your account on the server.';
/** The hidden name the bytes of “notes.txt” are written under on a server. */
const hidden = /^\.notes\.txt\.viewer-copy-[0-9a-f]{12}$/;

describe('copying a file of this Mac to a server', () => {
  it('sends its bytes under a hidden name, then gives the copy its name, permissions and date', async () => {
    const { server, operations, mac, ended, record, names, performed } = await transferFixture();
    const file = path.join(mac, 'notes.txt');
    const bytes = pattern(300_000);
    await writeFile(file, bytes);
    await chmod(file, 0o640);
    await utimes(file, 1_650_000_000, 1_650_000_000);
    let seen: { names: string[]; intent?: RecordedIntent } | undefined;
    const id = copy(operations, [file], at('/home/site'));
    performed.before = async (request) => {
      if (request.type !== 'upload' || seen) return;
      seen = { names: names('/home/site'), intent: (await record(id)).at(-1)!.receipt?.intent };
    };
    const job = await ended(id);

    expect(job).toMatchObject({
      kind: 'copy',
      status: 'completed',
      undoable: true,
      sources: [file],
      destination: at('/home/site'),
      completed: [{ source: file, destination: at('/home/site/notes.txt') }],
      errors: [],
      itemsDone: 1,
      itemsTotal: 1,
      bytesDone: 300_000,
      bytesTotal: 300_000,
    });
    expect(job.recovery).toBeUndefined();
    // the copy's name and the hidden one are on disk before the server is asked for anything
    expect(seen!.names).toEqual([]);
    expect(seen!.intent).toEqual({
      source: file,
      destination: at('/home/site/notes.txt'),
      staging: expect.stringMatching(/^viewer-sftp:\/\/server01\/home\/site\/\.notes\.txt/),
    });
    expect(path.posix.basename(seen!.intent!.staging!)).toMatch(hidden);
    expect(names('/home/site')).toEqual(['notes.txt']);
    expect(server.bytes('/home/site/notes.txt').equals(bytes)).toBe(true);
    expect(server.nodes.get('/home/site/notes.txt')!.attrs).toMatchObject({
      permissions: 0o100640,
      mtime: 1_650_000_000,
    });
    // flushed under its hidden name, before it had its own
    expect(server.fsyncs).toHaveLength(1);
    expect(path.posix.basename(server.fsyncs[0]!)).toMatch(hidden);
    expect((await readFile(file)).equals(bytes)).toBe(true);
  });

  it('makes a link as a link, pointing where it points', async () => {
    const { server, operations, mac, ended } = await transferFixture();
    await symlink('../shared/notes.txt', path.join(mac, 'notes link'));
    const job = await ended(copy(operations, [path.join(mac, 'notes link')], at('/home/site')));
    expect(job.status).toBe('completed');
    expect(server.nodes.get('/home/site/notes link')).toMatchObject({
      kind: 'symlink',
      target: '../shared/notes.txt',
    });
  });

  it('refuses a name longer than the server takes, before anything is made', async () => {
    const { operations, mac, ended, names, performed } = await transferFixture();
    // 130 characters, 260 bytes: a Mac disk takes it, a server's 255 bytes do not
    const name = 'é'.repeat(130);
    await writeFile(path.join(mac, name), 'long');
    const job = await ended(copy(operations, [path.join(mac, name)], at('/home/site')));
    expect(job.status).toBe('failed');
    expect(job.errors[0]!.message).toBe(
      `“${name}” was not copied. Its name is longer than the server takes (255 bytes).`,
    );
    expect(job.recovery).toBeUndefined();
    expect(names('/home/site')).toEqual([]);
    expect(performed.requests.map((request) => request.type)).not.toContain('upload');
  });

  it('refuses a pipe, and makes nothing', async () => {
    const { operations, mac, ended, names } = await transferFixture();
    execFileSync('/usr/bin/mkfifo', [path.join(mac, 'pipe')]);
    const pipe = await ended(copy(operations, [path.join(mac, 'pipe')], at('/home/site')));
    expect(pipe.errors[0]!.message).toBe(
      '“pipe” was not copied. It is neither a file, a link nor a folder.',
    );
    expect(names('/home/site')).toEqual([]);
  });
});

describe('copying a file of a server to this Mac', () => {
  it('brings its bytes into a private folder, marks it as downloaded, and gives it its name', async () => {
    const { server, operations, mac, marked, ended, local } = await transferFixture();
    const bytes = pattern(250_000);
    const node = server.file('/home/site/report.txt', bytes, 0o104755);
    node.attrs.mtime = 1_650_000_000;
    node.attrs.atime = 1_650_000_100;
    const id = copy(operations, [at('/home/site/report.txt')], mac);
    const job = await ended(id);

    expect(job).toMatchObject({
      kind: 'copy',
      status: 'completed',
      undoable: true,
      completed: [
        { source: at('/home/site/report.txt'), destination: path.join(mac, 'report.txt') },
      ],
      errors: [],
      bytesDone: 250_000,
      bytesTotal: 250_000,
    });
    const file = path.join(mac, 'report.txt');
    expect((await readFile(file)).equals(bytes)).toBe(true);
    const info = await lstat(file);
    // never setuid, and never more than this Mac gives what it makes
    expect(info.mode & 0o7777).toBe(0o755 & ~umask);
    expect(info.mtimeMs).toBe(1_650_000_000_000);
    // marked once, in its private folder, before it had its name
    expect(marked).toHaveLength(1);
    expect(marked[0]).toMatch(/\/\.viewer-transfer-[^/]+\/item$/);
    expect(await local(mac)).toContain('report.txt');
    expect((await local(mac)).filter((name) => !name.startsWith('.viewer-transfer-'))).toEqual([
      'report.txt',
    ]);
  });

  it('marks the file with the quarantine attribute this Mac reads back', async () => {
    const { server, operations, mac, ended } = await transferFixture(
      {},
      { transfers: { quarantine: undefined } },
    );
    server.file('/home/site/tool.sh', Buffer.from('#!/bin/sh\n'), 0o100755);
    const job = await ended(copy(operations, [at('/home/site/tool.sh')], mac));
    expect(job.status).toBe('completed');
    const mark = execFileSync('/usr/bin/xattr', [
      '-p',
      'com.apple.quarantine',
      path.join(mac, 'tool.sh'),
    ]).toString();
    expect(mark).toMatch(/^[0-9a-f]{4};[0-9a-f]+;Viewer;/);
  });

  it('keeps no copy it could not mark as downloaded', async () => {
    const { server, operations, mac, ended, local } = await transferFixture(
      {},
      {
        transfers: {
          quarantine: () => {
            throw new Error('Launch Services refused.');
          },
        },
      },
    );
    server.file('/home/site/report.txt', Buffer.from('report'));
    const job = await ended(copy(operations, [at('/home/site/report.txt')], mac));
    expect(job.status).toBe('failed');
    expect(job.errors[0]!.message).toBe(
      '“report.txt” could not be marked as downloaded, so its copy was not kept.',
    );
    expect(await local(mac).then((names) => names.includes('report.txt'))).toBe(false);
  });

  it('makes a link as a link, pointing where it points, also outside the folder', async () => {
    const { server, operations, mac, ended } = await transferFixture();
    server.link('/home/site/config', '/etc/site/config.yml');
    const job = await ended(copy(operations, [at('/home/site/config')], mac));
    expect(job.status).toBe('completed');
    const made = await lstat(path.join(mac, 'config'));
    expect(made.isSymbolicLink()).toBe(true);
    expect(
      execFileSync('/usr/bin/readlink', [path.join(mac, 'config')])
        .toString()
        .trim(),
    ).toBe('/etc/site/config.yml');
  });
});

describe('a name another item has where a copy goes', () => {
  it('asks on a server, and Replace puts the item that had the name in the Trash there, with one Undo', async () => {
    const { server, operations, mac, trash, asking, ended, names } = await transferFixture();
    server.file('/home/site/notes.txt', Buffer.from('theirs'));
    const file = path.join(mac, 'notes.txt');
    await writeFile(file, 'mine');
    const id = copy(operations, [file], at('/home/site'));
    const prompt = await asking(id);
    expect(prompt.collision).toEqual({ source: file, destination: at('/home/site/notes.txt') });
    operations.resolve(id, 'replace', false, prompt.revision);
    const job = await ended(id);

    expect(job).toMatchObject({ status: 'completed', undoable: true, errors: [] });
    expect(server.bytes('/home/site/notes.txt').toString()).toBe('mine');
    const { items } = await trash.list('server01');
    expect(items.map((item) => item.name)).toEqual(['notes.txt']);

    await operations.undo(id);
    expect(server.bytes('/home/site/notes.txt').toString()).toBe('theirs');
    expect(names('/home/site')).toEqual(['notes.txt']);
    // the copy is in the Trash, beside the name the item it replaced had there
    const after = await trash.list('server01');
    expect(after.items.map((item) => item.name)).toEqual(['notes.txt.2']);
  });

  it('gives the copy a free name beside it for Keep Both, and leaves both for Skip', async () => {
    const { server, operations, mac, answer, names } = await transferFixture();
    server.file('/home/site/notes.txt', Buffer.from('theirs'));
    await writeFile(path.join(mac, 'notes.txt'), 'mine');
    const both = await answer(
      copy(operations, [path.join(mac, 'notes.txt')], at('/home/site')),
      'keep-both',
    );
    expect(both.completed).toEqual([
      { source: path.join(mac, 'notes.txt'), destination: at('/home/site/notes copy.txt') },
    ]);
    const skipped = await answer(
      copy(operations, [path.join(mac, 'notes.txt')], at('/home/site')),
      'skip',
    );
    expect(skipped).toMatchObject({ status: 'completed', completed: [], undoable: false });
    expect(names('/home/site')).toEqual(['notes copy.txt', 'notes.txt']);
    expect(server.bytes('/home/site/notes.txt').toString()).toBe('theirs');
  });

  it('asks on this Mac, and Replace puts the file that had the name in this Mac’s Trash, with one Undo', async () => {
    const { server, operations, mac, asking, ended, local, macTrashed } = await transferFixture();
    server.file('/home/site/notes.txt', Buffer.from('theirs'));
    const file = path.join(mac, 'notes.txt');
    await writeFile(file, 'mine');
    const id = copy(operations, [at('/home/site/notes.txt')], mac);
    const prompt = await asking(id);
    expect(prompt.collision).toEqual({ source: at('/home/site/notes.txt'), destination: file });
    operations.resolve(id, 'replace', false, prompt.revision);
    const job = await ended(id);

    expect(job).toMatchObject({ status: 'completed', undoable: true });
    expect(await readFile(file, 'utf8')).toBe('theirs');
    expect(await macTrashed()).toEqual(['notes.txt']);

    await operations.undo(id);
    expect(await readFile(file, 'utf8')).toBe('mine');
    expect((await local(mac)).filter((name) => !name.startsWith('.'))).toEqual(['notes.txt']);
    // the copy went to the Trash, and the file it replaced came back from it
    expect(await macTrashed()).toEqual(['notes.txt']);
  });

  it('never offers Replace to an agent, which never reaches a server', async () => {
    const { operations, mac } = await transferFixture();
    await writeFile(path.join(mac, 'notes.txt'), 'mine');
    expect(() =>
      asAgent(() => copy(operations, [path.join(mac, 'notes.txt')], at('/home/site'))),
    ).toThrow('Server folders are available only to the person using Viewer.');
    expect(() =>
      operations.start({
        kind: 'copy',
        sources: [path.join(mac, 'notes.txt')],
        destination: at('/home/site'),
      }),
    ).toThrow('This location is on a server.');
    expect(() =>
      asAgent(() =>
        operations.start({ kind: 'copy', sources: [at('/home/site/notes.txt')], destination: mac }),
      ),
    ).toThrow('This location is on a server.');
    expect(operations.all()).toEqual([]);
  });
});

describe('undoing a copy between this Mac and a server', () => {
  it('moves a copy on a server to the Trash there, and leaves the original', async () => {
    const { operations, mac, trash, ended, names } = await transferFixture();
    const file = path.join(mac, 'notes.txt');
    await writeFile(file, 'mine');
    const id = copy(operations, [file], at('/home/site'));
    await ended(id);
    await operations.undo(id);
    expect(names('/home/site')).toEqual([]);
    expect((await trash.list('server01')).items.map((item) => item.name)).toEqual(['notes.txt']);
    expect(await readFile(file, 'utf8')).toBe('mine');
    expect(operations.all().find((job) => job.id === id)!.undoable).toBe(false);
  });

  it('moves a copy on this Mac to this Mac’s Trash, and leaves the original', async () => {
    const { server, operations, mac, ended, local, macTrashed } = await transferFixture();
    server.file('/home/site/notes.txt', Buffer.from('theirs'));
    const id = copy(operations, [at('/home/site/notes.txt')], mac);
    await ended(id);
    await operations.undo(id);
    expect((await local(mac)).filter((name) => !name.startsWith('.'))).toEqual([]);
    expect(await macTrashed()).toEqual(['notes.txt']);
    expect(server.bytes('/home/site/notes.txt').toString()).toBe('theirs');
  });

  it('leaves a copy that changed since it was made, and stays offered', async () => {
    const { server, operations, mac, ended } = await transferFixture();
    const file = path.join(mac, 'notes.txt');
    await writeFile(file, 'mine');
    const id = copy(operations, [file], at('/home/site'));
    await ended(id);
    server.file('/home/site/notes.txt', Buffer.from('edited there'));
    await expect(operations.undo(id)).rejects.toThrow(
      '“notes.txt” changed on the server after it was made, so it stays there.',
    );
    expect(operations.all().find((job) => job.id === id)!.undoable).toBe(true);
  });
});

describe('a copy between this Mac and a server that does not finish', () => {
  it('moves the part a server holds to the Trash there, and leaves no place to look at', async () => {
    const { operations, mac, trash, ended, names } = await transferFixture({ quotaBytes: 200_000 });
    const file = path.join(mac, 'notes.txt');
    await writeFile(file, pattern(400_000));
    const job = await ended(copy(operations, [file], at('/home/site')));

    expect(job.status).toBe('failed');
    expect(job.errors[0]!.message.endsWith(' ' + inServerTrash)).toBe(true);
    expect(job.recovery).toBeUndefined();
    expect(job.undoable).toBeFalsy();
    expect(names('/home/site')).toEqual([]);
    const { items } = await trash.list('server01');
    expect(items).toHaveLength(1);
    expect(items[0]!.name).toMatch(hidden);
  });

  it('puts the part away when the person cancels a copy to a server', async () => {
    const { operations, mac, performed, trash, ended, names } = await transferFixture();
    const file = path.join(mac, 'notes.txt');
    await writeFile(file, pattern(900_000));
    const perform = performed.perform;
    let id = '';
    performed.perform = (server, lane, request, signal, thumbnail, progress) =>
      perform(server, lane, request, signal, thumbnail, (bytes) => {
        progress?.(bytes);
        if (request.type === 'upload') operations.cancel(id);
      });
    id = copy(operations, [file], at('/home/site'));
    const job = await ended(id);

    expect(job).toMatchObject({ status: 'cancelled', errors: [], detail: inServerTrash });
    expect(job.recovery).toBeUndefined();
    expect(names('/home/site')).toEqual([]);
    expect((await trash.list('server01')).items).toHaveLength(1);
  });

  it('keeps the part this Mac holds in its private folder when the person cancels, and names it', async () => {
    const { server, operations, mac, performed, ended, local } = await transferFixture();
    server.file('/home/site/notes.txt', pattern(900_000));
    const perform = performed.perform;
    let id = '';
    performed.perform = (connection, lane, request, signal, thumbnail, progress) =>
      perform(connection, lane, request, signal, thumbnail, (bytes) => {
        progress?.(bytes);
        if (request.type === 'download') operations.cancel(id);
      });
    id = copy(operations, [at('/home/site/notes.txt')], mac);
    const job = await ended(id);

    expect(job.status).toBe('cancelled');
    expect((await local(mac)).includes('notes.txt')).toBe(false);
    // nothing of this Mac is deleted: the part is in its Trash, or kept and named
    const kept = job.errors.find((error) => error.path.startsWith(mac));
    if (kept) {
      expect(path.basename(kept.path)).toMatch(/^\.viewer-transfer-/);
      expect((await lstat(path.join(kept.path, 'item'))).size).toBeLessThan(900_000);
    }
    expect(job.recovery).toMatchObject({
      source: at('/home/site/notes.txt'),
      destination: path.join(mac, 'notes.txt'),
    });
  });

  it('comes back after Viewer starts again as a failed job naming its places', async () => {
    const { operations, mac, performed, again, ended, record } = await transferFixture();
    const file = path.join(mac, 'notes.txt');
    await writeFile(file, 'mine');
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let reached!: () => void;
    const sending = new Promise<void>((resolve) => (reached = resolve));
    performed.before = async (request) => {
      if (request.type !== 'upload') return;
      reached();
      await held;
    };
    const id = copy(operations, [file], at('/home/site'));
    await sending;
    const intent = (await record(id)).at(-1)!;
    const later = again();
    await later.load();
    const job = later.all().find((item) => item.id === id)!;

    expect(job.status).toBe('failed');
    expect(job.recovery).toEqual({
      source: file,
      destination: at('/home/site/notes.txt'),
      staging: expect.stringMatching(
        /^viewer-sftp:\/\/server01\/home\/site\/\.notes\.txt\.viewer-copy-/,
      ),
    });
    expect(intent.intent ?? intent.receipt?.intent).toEqual(job.recovery);
    expect(job.errors.at(-1)!.message).toContain('Interrupted operation.');
    release();
    await ended(id);
  });
});

describe('who may start a copy between this Mac and a server', () => {
  it('refuses items of two places at once, and a copy with no server in it', async () => {
    const { operations, mac } = await transferFixture();
    expect(() =>
      copy(operations, [path.join(mac, 'a.txt'), at('/home/site/b.txt')], at('/home/other')),
    ).toThrow('Choose items of one place at a time: they are on this Mac and on a server.');
    expect(() => copy(operations, [path.join(mac, 'a.txt')], mac)).toThrow(
      'Copy and move files on this Mac in their own folders: neither place is on a server.',
    );
    expect(operations.all()).toEqual([]);
  });
});

describe('the bytes a copy between this Mac and a server says it moved', () => {
  it('counts all of a file once it is copied, though the last report of its bytes never came', async () => {
    const { server, operations, mac, ended, performed } = await transferFixture();
    // as the worker reports a transfer: a few times a second at most, so seldom its last byte
    const perform = performed.perform;
    performed.perform = (id, lane, request, signal, thumbnail, progress) => {
      let reports = 0;
      const first = (bytes: number) => {
        if (reports++ === 0) progress?.(bytes);
      };
      return perform(id, lane, request, signal, thumbnail, progress && first);
    };
    const file = path.join(mac, 'notes.txt');
    await writeFile(file, pattern(300_000));
    server.file('/home/site/report.txt', pattern(250_000), 0o100644);

    const up = await ended(copy(operations, [file], at('/home/site')));
    expect(up).toMatchObject({ status: 'completed', bytesDone: 300_000, bytesTotal: 300_000 });
    const down = await ended(copy(operations, [at('/home/site/report.txt')], mac));
    expect(down).toMatchObject({ status: 'completed', bytesDone: 250_000, bytesTotal: 250_000 });
  });
});

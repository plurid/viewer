/**
 * Folders and links copied between this Mac and a server (ADR 0023, package 9): a folder is made
 * whole under a hidden or private name, each item inside it under its final name, its folders given
 * their permissions and dates once what they hold is there, and checked against its original before
 * it takes its own name. Links stay links. What one side cannot hold is refused before anything is
 * made, or said once the copy is there.
 */
import { execFileSync } from 'node:child_process';
import {
  chmod,
  lstat,
  mkdir,
  readFile,
  readlink,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Operations } from '../src/desktop/operations/operations';
import { lostOnServer } from '../src/domain/remote/transfer';
import { at, pattern, transferFixture } from './support/transfer-fixture';

const copy = (operations: Operations, sources: string[], destination: string) =>
  operations.startRemote({ type: 'copy', sources, destination });
const umask = process.umask();
const inServerTrash = 'The part already copied is in the Trash of your account on the server.';

/** A folder of this Mac with files, a folder in it, links in and out of it, and set dates. */
async function macFolder(mac: string): Promise<string> {
  const root = path.join(mac, 'site');
  await mkdir(path.join(root, 'assets', 'icons'), { recursive: true });
  await writeFile(path.join(root, 'index.html'), '<h1>site</h1>');
  await writeFile(path.join(root, 'café.txt'), 'menu');
  await writeFile(path.join(root, 'assets', 'logo.png'), pattern(70_000));
  await writeFile(path.join(root, 'assets', 'icons', 'run.sh'), '#!/bin/sh\n');
  await chmod(path.join(root, 'assets', 'icons', 'run.sh'), 0o755);
  await symlink('assets/logo.png', path.join(root, 'logo'));
  await symlink('/etc/hosts', path.join(root, 'hosts'));
  await chmod(path.join(root, 'assets'), 0o750);
  for (const folder of [path.join(root, 'assets', 'icons'), path.join(root, 'assets'), root])
    await utimes(folder, 1_640_000_000, 1_640_000_000);
  return root;
}

/** A folder of a server with files, a folder in it, and links in and out of it. */
function serverFolder(server: Awaited<ReturnType<typeof transferFixture>>['server']): void {
  server.directory('/home/site/www', 0o40750).attrs.mtime = 1_640_000_000;
  server.file('/home/site/www/index.html', Buffer.from('<h1>www</h1>'), 0o100644);
  server.file('/home/site/www/café.txt', Buffer.from('menu'), 0o100600);
  server.directory('/home/site/www/bin', 0o40755);
  server.file('/home/site/www/bin/deploy', Buffer.from('#!/bin/sh\n'), 0o106775);
  server.link('/home/site/www/current', 'bin/deploy');
  server.link('/home/site/www/shared', '/srv/shared/config.yml');
  server.nodes.get('/home/site/www/bin')!.attrs.mtime = 1_630_000_000;
}

describe('copying a folder of this Mac to a server', () => {
  it('makes it whole under a hidden name, with what it holds, links as links and its dates', async () => {
    const { server, operations, mac, ended, names } = await transferFixture();
    const root = await macFolder(mac);
    const job = await ended(copy(operations, [root], at('/home/site')));

    expect(job).toMatchObject({
      status: 'completed',
      undoable: true,
      errors: [],
      completed: [{ source: root, destination: at('/home/site/site') }],
    });
    expect(names('/home/site')).toEqual(['site']);
    expect(names('/home/site/site')).toEqual(['assets', 'café.txt', 'hosts', 'index.html', 'logo']);
    expect(server.bytes('/home/site/site/assets/logo.png').equals(pattern(70_000))).toBe(true);
    expect(server.nodes.get('/home/site/site/logo')).toMatchObject({
      kind: 'symlink',
      target: 'assets/logo.png',
    });
    // a link that points outside the folder is kept as it is, never followed
    expect(server.nodes.get('/home/site/site/hosts')).toMatchObject({
      kind: 'symlink',
      target: '/etc/hosts',
    });
    expect(server.nodes.get('/home/site/site/assets/icons/run.sh')!.attrs.permissions).toBe(
      0o100755,
    );
    expect(server.nodes.get('/home/site/site/assets')!.attrs).toMatchObject({
      permissions: 0o40750,
      mtime: 1_640_000_000,
    });
    expect(server.nodes.get('/home/site/site')!.attrs.mtime).toBe(1_640_000_000);
  });

  it('moves the copy to the Trash there on Undo, and leaves the original', async () => {
    const { operations, mac, trash, ended, names } = await transferFixture();
    const root = await macFolder(mac);
    const id = copy(operations, [root], at('/home/site'));
    await ended(id);
    await operations.undo(id);
    expect(names('/home/site')).toEqual([]);
    expect((await trash.list('server01')).items.map((item) => item.name)).toEqual(['site']);
    expect(await readFile(path.join(root, 'index.html'), 'utf8')).toBe('<h1>site</h1>');
  });

  it('ends the copy, and puts its part in the Trash there, when the original changes meanwhile', async () => {
    const { operations, mac, performed, trash, ended, names } = await transferFixture();
    const root = await macFolder(mac);
    let sent = 0;
    performed.before = async (request) => {
      // one file is on the server: the person edits it
      if (request.type === 'upload' && ++sent === 2)
        await writeFile(path.join(root, 'assets', 'logo.png'), 'edited');
    };
    const job = await ended(copy(operations, [root], at('/home/site')));
    expect(job.status).toBe('failed');
    expect(job.errors[0]!.message).toBe(
      `“site” changed while it was copied, so its copy was not kept. ${inServerTrash}`,
    );
    expect(names('/home/site')).toEqual([]);
    expect((await trash.list('server01')).items).toHaveLength(1);
  });

  it('says what of its items the server does not keep, once the copy is there', async () => {
    const { operations, mac, ended } = await transferFixture();
    const file = path.join(mac, 'notes.txt');
    await writeFile(file, 'notes');
    execFileSync('/usr/bin/xattr', ['-wx', 'com.apple.ResourceFork', '00010203', file]);
    const job = await ended(copy(operations, [file], at('/home/site')));
    expect(job.status).toBe('completed');
    expect(job.errors).toEqual([
      {
        path: at('/home/site/notes.txt'),
        message:
          '“notes.txt” has a resource fork, which the server does not keep. Its copy there has its contents, permissions and date.',
      },
    ]);
  });

  it('says it of one item in a folder as of one, and of several as of several', () => {
    expect(lostOnServer('linked', { items: 1, tags: true, forks: false }, true)).toBe(
      '1 item in “linked” has Finder tags, which the server does not keep. Its copy there has its contents, permissions and date.',
    );
    expect(lostOnServer('linked', { items: 3, tags: true, forks: true }, true)).toBe(
      '3 items in “linked” have Finder tags or resource forks, which the server does not keep. Their copies there have their contents, permissions and dates.',
    );
  });

  it('refuses a name inside it longer than the server takes, before anything is made', async () => {
    const { operations, mac, ended, names } = await transferFixture();
    const root = path.join(mac, 'site');
    await mkdir(root);
    const name = 'é'.repeat(130);
    await writeFile(path.join(root, name), 'long');
    const job = await ended(copy(operations, [root], at('/home/site')));
    expect(job.errors[0]!.message).toBe(
      `“site” was not copied. It holds “${name}”, whose name is longer than the server takes.`,
    );
    expect(names('/home/site')).toEqual([]);
  });
});

describe('copying a folder of a server to this Mac', () => {
  it('makes it whole in a private folder, marks every file as downloaded, and keeps links as links', async () => {
    const { server, operations, mac, marked, ended } = await transferFixture();
    serverFolder(server);
    const job = await ended(copy(operations, [at('/home/site/www')], mac));

    expect(job).toMatchObject({ status: 'completed', undoable: true, errors: [] });
    const root = path.join(mac, 'www');
    expect(await readFile(path.join(root, 'index.html'), 'utf8')).toBe('<h1>www</h1>');
    expect(await readlink(path.join(root, 'current'))).toBe('bin/deploy');
    // pointing outside the folder, and kept as it is
    expect(await readlink(path.join(root, 'shared'))).toBe('/srv/shared/config.yml');
    // every regular file, and nothing else
    const relative = marked.map((file) => file.slice(file.indexOf('/item/') + '/item/'.length));
    expect(relative.sort()).toEqual(['bin/deploy', 'café.txt', 'index.html']);
    // never setuid or setgid, never more than this Mac gives
    expect((await lstat(path.join(root, 'bin', 'deploy'))).mode & 0o7777).toBe(0o775 & ~umask);
    expect((await lstat(path.join(root, 'café.txt'))).mode & 0o777).toBe(0o600);
    expect((await lstat(root)).mode & 0o777).toBe(0o750 & ~umask);
    expect((await lstat(root)).mtimeMs).toBe(1_640_000_000_000);
    expect((await lstat(path.join(root, 'bin'))).mtimeMs).toBe(1_630_000_000_000);
  });

  it('refuses two names this Mac’s disk would give one item, before anything is made', async () => {
    const { server, operations, mac, ended, local } = await transferFixture();
    server.directory('/home/site/docs');
    server.file('/home/site/docs/README', Buffer.from('one'));
    server.file('/home/site/docs/Readme', Buffer.from('two'));
    server.directory('/home/site/menu');
    server.file('/home/site/menu/caf\u00e9', Buffer.from('composed'));
    server.file('/home/site/menu/cafe\u0301', Buffer.from('decomposed'));
    const job = await ended(copy(operations, [at('/home/site/docs'), at('/home/site/menu')], mac));

    expect(job.status).toBe('failed');
    expect(job.errors.map((error) => error.message)).toEqual([
      '“docs” was not copied. It holds “README” and “Readme”, whose names this Mac’s disk does not tell apart.',
      '“menu” was not copied. It holds “cafe\u0301” and “caf\u00e9”, whose names this Mac’s disk does not tell apart.',
    ]);
    expect(job.recovery).toBeUndefined();
    expect(await local(mac)).toEqual([]);
  });

  it('refuses a name longer than this Mac’s disk takes, before anything is made', async () => {
    const { server, operations, mac, ended, local } = await transferFixture();
    const name = 'a'.repeat(300);
    server.file(`/home/site/${name}`, Buffer.from('long'));
    const job = await ended(copy(operations, [at(`/home/site/${name}`)], mac));
    expect(job.errors[0]!.message).toBe(
      `“${name}” was not copied. Its name is longer than a disk of this Mac takes (255 characters).`,
    );
    expect(await local(mac)).toEqual([]);
  });

  it('keeps no copy when the folder changes on the server while it is copied', async () => {
    const { server, operations, mac, performed, ended, local } = await transferFixture();
    serverFolder(server);
    let read = 0;
    performed.before = (request) => {
      if (request.type === 'download' && ++read === 2)
        server.file('/home/site/www/new.txt', Buffer.from('new'));
    };
    const job = await ended(copy(operations, [at('/home/site/www')], mac));
    expect(job.status).toBe('failed');
    expect(job.errors[0]!.message).toBe(
      '“www” changed while it was copied, so its copy was not kept.',
    );
    expect((await local(mac)).includes('www')).toBe(false);
  });

  it('moves the copy to this Mac’s Trash on Undo, and leaves the original', async () => {
    const { server, operations, mac, ended, local, macTrashed, names } = await transferFixture();
    serverFolder(server);
    const id = copy(operations, [at('/home/site/www')], mac);
    await ended(id);
    await operations.undo(id);
    expect((await local(mac)).filter((name) => !name.startsWith('.'))).toEqual([]);
    expect(await macTrashed()).toEqual(['www']);
    expect(names('/home/site/www')).toEqual(['bin', 'café.txt', 'current', 'index.html', 'shared']);
  });
});

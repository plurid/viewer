/**
 * Copies and moves between this Mac and OpenSSH's own `sftp-server` over pipes (ADR 0023, package
 * 9): a 20 MB file each way with its bytes compared, a folder with links, a move each way and
 * their Undo. The server refuses removal, renaming over an item, hard links and `lsetstat`, so a
 * request Viewer must never send fails here as it would on a hardened server. It runs only with
 * `VIEWER_TEST_SFTP_SERVER=1`.
 */
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import {
  chmod,
  lstat,
  mkdir,
  readFile,
  readdir,
  readlink,
  rename,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { OperationJob } from '../src/domain/contracts';
import { Operations } from '../src/desktop/operations/operations';
import { RemoteExecutor } from '../src/desktop/operations/remote-executor';
import { ServerTrash } from '../src/desktop/remote/server-trash';
import { temporaryRoot } from '../tools/temporary';
import { sftpInterop } from './support/sftp-interop';
import type { SFTPInterop } from './support/sftp-interop';
import { performOnServers } from './support/sftp-perform';

const pattern = (length: number) =>
  Buffer.from(Array.from({ length }, (_, index) => (index * 7 + (index >> 12)) % 251));

/** A folder's names, without the empty staging folder a test run keeps, as it removes nothing. */
const visible = async (folder: string) =>
  (await readdir(folder)).filter((name) => !name.startsWith('.viewer-transfer-'));

const real = process.env.VIEWER_TEST_SFTP_SERVER === '1' && existsSync('/usr/libexec/sftp-server');
describe.runIf(real)('copies and moves with OpenSSH sftp-server', () => {
  const sessions: SFTPInterop[] = [];
  const services: Operations[] = [];
  afterEach(async () => {
    for (const service of services.splice(0)) await service.close();
    for (const session of sessions.splice(0)) await session.stop();
  });

  async function connected() {
    const session = await sftpInterop();
    sessions.push(session);
    await session.client.connect();
    const { root } = session;
    const local = await temporaryRoot('viewer-remote-transfer-interop-');
    const mac = path.join(local, 'mac');
    const macTrash = path.join(local, 'Trash');
    for (const folder of [mac, macTrash, path.join(root, 'site')]) await mkdir(folder);
    const marked: string[] = [];
    const operations = new Operations(
      async (file) => {
        const directory = (await lstat(file)).isDirectory();
        const to = path.join(macTrash, `${randomUUID()} ${path.basename(file)}`);
        await rename(file, to);
        return { path: to, directory };
      },
      () => {},
      undefined,
      undefined,
      undefined,
      path.join(local, 'data'),
    );
    services.push(operations);
    const performed = performOnServers(
      new Map([['server01', { client: session.client, home: root }]]),
    );
    operations.useRemote(
      new RemoteExecutor({
        remote: performed,
        trash: new ServerTrash({ remote: performed }),
        changed: () => {},
      }),
      { quarantine: (file) => marked.push(file) },
    );
    const run = async (request: Parameters<Operations['startRemote']>[0]) => {
      const id = operations.startRemote(request);
      await operations.drained();
      const job = operations.all().find((item) => item.id === id)!;
      return { id, job };
    };
    const place = (file: string) => `viewer-sftp://server01${path.join(root, file)}`;
    const macTrashed = async () =>
      (await readdir(macTrash)).map((name) => name.slice(name.indexOf(' ') + 1)).sort();
    const serverTrashed = async () =>
      (await readdir(path.join(root, '.viewer-trash', 'files')).catch(() => [])).sort();
    return { session, root, mac, operations, marked, run, place, macTrashed, serverTrashed };
  }
  const completed = (job: OperationJob) =>
    expect(job.status, job.errors[0]?.message).toBe('completed');
  /** No request removed, replaced or truncated anything on the server. */
  const nothingRemoved = (session: SFTPInterop) => {
    const kinds = new Set<string>(session.requests.map((request) => request.kind));
    for (const kind of ['remove', 'rmdir', 'posix-rename', 'hardlink', 'lsetstat'])
      expect(kinds.has(kind), kind).toBe(false);
  };

  it('uploads and downloads 20 MB, byte for byte, and undoes each copy', async () => {
    const { session, root, mac, operations, marked, run, place, macTrashed, serverTrashed } =
      await connected();
    const bytes = pattern(20 * 1024 * 1024);
    const original = path.join(mac, 'archive.bin');
    await writeFile(original, bytes);
    await chmod(original, 0o640);
    await utimes(original, 1_650_000_000, 1_650_000_000);

    const up = await run({ type: 'copy', sources: [original], destination: place('site') });
    completed(up.job);
    expect(up.job.bytesDone).toBe(bytes.length);
    const sent = path.join(root, 'site', 'archive.bin');
    expect((await readFile(sent)).equals(bytes)).toBe(true);
    expect((await lstat(sent)).mode & 0o7777).toBe(0o640);
    expect(Math.floor((await lstat(sent)).mtimeMs / 1000)).toBe(1_650_000_000);

    const downloads = path.join(mac, 'Downloads');
    await mkdir(downloads);
    const down = await run({
      type: 'copy',
      sources: [place('site/archive.bin')],
      destination: downloads,
    });
    completed(down.job);
    const received = path.join(downloads, 'archive.bin');
    expect((await readFile(received)).equals(bytes)).toBe(true);
    // marked before it took its name
    expect(marked).toHaveLength(1);
    expect(Math.floor((await lstat(received)).mtimeMs / 1000)).toBe(1_650_000_000);

    await operations.undo(down.id);
    expect(await visible(downloads)).toEqual([]);
    expect(await macTrashed()).toEqual(['archive.bin']);
    await operations.undo(up.id);
    expect(await readdir(path.join(root, 'site'))).toEqual([]);
    expect(await serverTrashed()).toEqual(['archive.bin']);
    expect((await readFile(original)).equals(bytes)).toBe(true);
    nothingRemoved(session);
  }, 120_000);

  it('copies a folder with links each way, links kept as links', async () => {
    const { session, root, mac, marked, run, place } = await connected();
    const www = path.join(mac, 'www');
    await mkdir(path.join(www, 'assets'), { recursive: true });
    await writeFile(path.join(www, 'index.html'), '<h1>www</h1>');
    await writeFile(path.join(www, 'assets', 'site.css'), pattern(70_000));
    await symlink('index.html', path.join(www, 'current'));
    await chmod(path.join(www, 'assets'), 0o750);

    const up = await run({ type: 'copy', sources: [www], destination: place('site') });
    completed(up.job);
    const sent = path.join(root, 'site', 'www');
    expect((await readdir(sent)).sort()).toEqual(['assets', 'current', 'index.html']);
    expect(await readlink(path.join(sent, 'current'))).toBe('index.html');
    expect((await lstat(path.join(sent, 'assets'))).mode & 0o777).toBe(0o750);

    const back = path.join(mac, 'back');
    await mkdir(back);
    const down = await run({ type: 'copy', sources: [place('site/www')], destination: back });
    completed(down.job);
    const received = path.join(back, 'www');
    expect(await readlink(path.join(received, 'current'))).toBe('index.html');
    expect(
      (await readFile(path.join(received, 'assets', 'site.css'))).equals(pattern(70_000)),
    ).toBe(true);
    // every file is marked as downloaded; a link is not a file
    expect(marked.map((file) => path.basename(file)).sort()).toEqual(['index.html', 'site.css']);
    nothingRemoved(session);
  }, 60_000);

  it('moves each way: the original goes to its own side’s Trash, and Undo puts it back', async () => {
    const { session, root, mac, operations, run, place, macTrashed, serverTrashed } =
      await connected();
    const notes = path.join(mac, 'notes.txt');
    await writeFile(notes, 'mine');

    const up = await run({ type: 'move', sources: [notes], destination: place('site') });
    completed(up.job);
    expect(await readFile(path.join(root, 'site', 'notes.txt'), 'utf8')).toBe('mine');
    expect(existsSync(notes)).toBe(false);
    expect(await macTrashed()).toEqual(['notes.txt']);

    const elsewhere = path.join(mac, 'elsewhere');
    await mkdir(elsewhere);
    const down = await run({
      type: 'move',
      sources: [place('site/notes.txt')],
      destination: elsewhere,
    });
    completed(down.job);
    expect(await readFile(path.join(elsewhere, 'notes.txt'), 'utf8')).toBe('mine');
    expect(await readdir(path.join(root, 'site'))).toEqual([]);
    expect(await serverTrashed()).toEqual(['notes.txt']);

    await operations.undo(down.id);
    expect(await readFile(path.join(root, 'site', 'notes.txt'), 'utf8')).toBe('mine');
    expect(await visible(elsewhere)).toEqual([]);
    await operations.undo(up.id);
    expect(await readFile(notes, 'utf8')).toBe('mine');
    expect(await readdir(path.join(root, 'site'))).toEqual([]);
    nothingRemoved(session);
  }, 60_000);
});

/**
 * The readers that read a server file from its copy on this Mac (ADR 0023, package 6), reader by
 * reader: archives, SQLite, larger text, Office, the rendered pictures, PostScript and the video
 * compatibility copy open from the cache; pictures, fonts and pages over 64 MB, and printing, stay
 * refused. No window is told where a copy is.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createResourceHandlers } from '../src/desktop/ipc/resource-handlers';
import type { DerivedPreviews } from '../src/desktop/previews/derived';
import { Resources } from '../src/desktop/previews/resources';
import { RemoteCache, cacheFolderName } from '../src/desktop/remote/cache';
import type { RemoteCaller } from '../src/desktop/remote/connections';
import { RemoteFiles } from '../src/desktop/remote/files';
import type { FakeSFTPServer } from './support/fake-sftp-server';
import { epsiSample, postscriptSample } from './support/postscript';
import { sftpFixture } from './support/sftp-fixture';
import { performOn } from './support/sftp-perform';
import { temporaryRoot } from '../tools/temporary';

vi.mock('electron', () => ({ utilityProcess: { fork: vi.fn() }, shell: {} }));

const server = 'viewer-sftp://server01';
const owner = 10;
const servers: FakeSFTPServer[] = [];
afterEach(() => {
  // stopping also checks that no removal, replacement or truncation packet was ever sent
  for (const fake of servers.splice(0)) fake.stop();
});

/** A tar entry of `name` holding `text`. */
function tarEntry(name: string, text: string): Buffer {
  const data = Buffer.from(text);
  const header = Buffer.alloc(512);
  header.write(name, 0);
  header.write('0000644\0', 100);
  header.write('0000000\0', 108);
  header.write('0000000\0', 116);
  header.write(data.length.toString(8).padStart(11, '0') + '\0', 124);
  header.write('00000000000\0', 136);
  header.write('        ', 148);
  header.write('0', 156);
  header.write('ustar\0' + '00', 257);
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  return Buffer.concat([header, data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
}

/** A server holding `files`, a cache, and `RemoteFiles` that copies into it. */
async function setup(
  files: Record<string, Buffer | number>,
  options: { limitBytes?: number; resources?: (cache: RemoteCache) => Resources } = {},
) {
  const { client, server: fake } = sftpFixture();
  servers.push(fake);
  await client.connect();
  fake.directory('/srv');
  for (const [name, content] of Object.entries(files)) {
    if (typeof content !== 'number') {
      fake.file(name, content);
      continue;
    }
    // a large file costs the test nothing: only its size is set
    fake.file(name).size = content;
  }
  const performed = performOn(client);
  const data = await temporaryRoot('viewer-remote-cache-readers-');
  const folder = path.join(data, cacheFolderName);
  const cache = new RemoteCache({
    folder,
    remote: { perform: performed.perform },
    quarantine: vi.fn(),
    freeBytes: async () => 1e12,
  });
  const copy = vi.spyOn(cache, 'copy');
  const files_ = new RemoteFiles({
    remote: { perform: performed.perform },
    cache,
    ...(options.limitBytes ? { limitBytes: options.limitBytes } : {}),
  });
  const resources = options.resources?.(cache) ?? new Resources();
  const open = (file: string) =>
    resources.grantRemote((signal) => files_.open(server + file, signal), undefined, owner);
  return { fake, performed, cache, copy, files: files_, resources, open, folder };
}

/** A decoder of Viewer's that says which file and format it was given. */
function decoder(kind: string) {
  const read = vi.fn(async (..._args: unknown[]) => ({
    value: { data: Buffer.from('decoded'), extension: 'png', kind, decoder: 'test' },
    release: vi.fn(),
  }));
  return {
    read,
    decoder: {
      read,
      invalidate: vi.fn(),
      close: vi.fn(async () => {}),
    } as unknown as DerivedPreviews,
  };
}

describe('readers that open from the cache', () => {
  it('archives: a ZIP and a compressed TAR are listed and read from their copies', async () => {
    const zip = Buffer.from(zipSync({ 'notes.txt': strToU8('from the zip') }));
    const tar = gzipSync(
      Buffer.concat([tarEntry('inside.txt', 'from the tar'), Buffer.alloc(1024)]),
    );
    const { open, resources, folder, copy } = await setup({
      '/srv/backup.zip': zip,
      '/srv/backup.tar.gz': tar,
    });
    const zipped = await open('/srv/backup.zip');
    expect(zipped.entry.path).toBe(server + '/srv/backup.zip');
    expect(zipped.url).toMatch(/\/asset\/backup\.zip$/);
    expect((await resources.archive(zipped.id, owner)).entries.map((entry) => entry.name)).toEqual([
      'notes.txt',
    ]);
    const entry = await resources.archiveEntry(zipped.id, 'notes.txt', owner);
    // a child names the server file it came from, never the copy
    expect(entry.entry.path).toBe(server + '/srv/backup.zip → notes.txt');
    expect(JSON.stringify(entry)).not.toContain(folder);
    expect(JSON.stringify(zipped)).not.toContain(folder);
    const tarred = await open('/srv/backup.tar.gz');
    expect((await resources.archive(tarred.id, owner)).entries.map((item) => item.name)).toEqual([
      'inside.txt',
    ]);
    expect(copy).toHaveBeenCalledTimes(2);
    expect(copy.mock.calls[1]![0]).toMatchObject({ extension: 'tar.gz' });
  });

  it('SQLite: the database is read from its copy, read-only', async () => {
    const local = await temporaryRoot('viewer-remote-cache-sqlite-');
    const file = path.join(local, 'made.sqlite');
    const database = new DatabaseSync(file);
    database.exec("CREATE TABLE plants (name TEXT); INSERT INTO plants VALUES ('fern');");
    database.close();
    const { open, resources, cache } = await setup({ '/srv/garden.sqlite': await readFile(file) });
    const granted = await open('/srv/garden.sqlite');
    const reply = await resources.sqlite(granted.id, { kind: 'tables' }, owner);
    expect(JSON.stringify(reply)).toContain('plants');
    expect(cache.names).toHaveLength(1);
  });

  it('text: a file over the memory bound is read from a copy, its beginning shown', async () => {
    const text = Buffer.from('line\n'.repeat(400));
    const { open, resources, copy } = await setup({ '/srv/app.log': text }, { limitBytes: 1000 });
    const granted = await open('/srv/app.log');
    expect(copy).toHaveBeenCalledTimes(1);
    expect((await resources.read(granted.id, undefined, owner)).text).toBe(text.toString());
    // a smaller one is read whole, as before
    const small = await setup({ '/srv/short.log': Buffer.from('short') }, { limitBytes: 1000 });
    await small.open('/srv/short.log');
    expect(small.copy).not.toHaveBeenCalled();
  });

  it('Office: copied for its readers up to their own 64 MB, and refused above it unread', async () => {
    const office = decoder('office');
    const { open, resources, copy, folder, performed } = await setup(
      { '/srv/plan.docx': Buffer.from('PK document'), '/srv/huge.docx': 64_000_001 },
      {
        resources: () =>
          new Resources(async () => {}, undefined, 12000, undefined, undefined, office.decoder),
      },
    );
    const granted = await open('/srv/plan.docx');
    await resources.officeLayout(granted.id, { requestID: 'layout-1' }, owner);
    const [file, mode, , , , format] = office.read.mock.calls[0]! as string[];
    expect(path.dirname(file!)).toBe(path.join(await realParent(folder), cacheFolderName));
    expect(path.basename(file!)).toMatch(/^[0-9a-f]{32}$/);
    expect([mode, format]).toEqual(['office', 'docx']);
    performed.requests.length = 0;
    await expect(open('/srv/huge.docx')).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_TOO_LARGE',
      message: 'Viewer previews Office documents up to 64 MB. This one is 64 MB.',
    });
    expect(copy).toHaveBeenCalledTimes(1);
    expect(performed.requests.some((sent) => sent.type === 'read')).toBe(false);
  });

  it('HEIC, RAW and TIFF: decoded from the copy, told the format', async () => {
    const images = decoder('image');
    const derived = decoder('camera');
    const { open, resources } = await setup(
      { '/srv/shot.heic': Buffer.from('heic bytes'), '/srv/shot.dng': Buffer.from('raw bytes') },
      {
        resources: () =>
          new Resources(async () => {}, undefined, 12000, derived.decoder, images.decoder),
      },
    );
    const heic = await open('/srv/shot.heic');
    const rendered = await resources.rendition(heic.id, undefined, owner);
    expect(rendered.entry.path).toBe(server + '/srv/shot.heic');
    expect(images.read.mock.calls[0]![0]).toMatch(/[0-9a-f]{32}$/);
    expect(images.read.mock.calls[0]![5]).toBe('heic');
    const raw = await open('/srv/shot.dng');
    await resources.rendition(raw.id, { requestID: 'r2', mode: 'camera' }, owner);
    expect(derived.read.mock.calls[0]![1]).toBe('camera');
  });

  it('PostScript: inspected from the copy, its preview picture named by the server file', async () => {
    const { open, resources, folder } = await setup({
      '/srv/figure.ps': Buffer.from(postscriptSample),
      '/srv/figure.epsi': Buffer.from(epsiSample),
    });
    const granted = await open('/srv/figure.ps');
    const inspected = await resources.inspectPostscript(granted.id, 'inspect-1', owner);
    expect(inspected).toMatchObject({ kind: 'PostScript document' });
    expect(JSON.stringify(inspected)).not.toContain(folder);
    const pictured = await open('/srv/figure.epsi');
    const withPicture = await resources.inspectPostscript(pictured.id, 'inspect-2', owner);
    expect(withPicture.preview?.entry.path).toBe(server + '/srv/figure.epsi');
    expect(JSON.stringify(withPicture)).not.toContain(folder);
  });

  it('the video compatibility copy: copied when the reader asks, with progress, and stops', async () => {
    const derived = decoder('video');
    const film = Buffer.alloc(3000, 7);
    const { files, folder, performed } = await setup({ '/srv/clip.avi': film });
    const resources = new Resources(async () => {}, undefined, 12000, derived.decoder);
    const progress = vi.fn();
    const handlers = createResourceHandlers({
      resources,
      remote: { service: files, caller: () => person },
      remoteProgress: progress,
      thumbnails: { get: vi.fn() },
      webPreviews: { releaseResource: vi.fn(async () => {}) },
      files: { extract: vi.fn() },
      fileAccess: { require: vi.fn(async () => {}) },
      forgetGitResource: vi.fn(),
      warmOffice: vi.fn(),
    } as unknown as Parameters<typeof createResourceHandlers>[0]);
    const granted = await handlers.resource([server + '/srv/clip.avi', 'request-1'], owner);
    // read whole, as before: nothing is copied until the reader asks
    expect(performed.requests.filter((sent) => sent.type === 'read')).toHaveLength(1);
    expect(progress).not.toHaveBeenCalled();
    await handlers.videoRendition([granted.id, 'video-1'], owner);
    expect(derived.read.mock.calls[0]![0]).toMatch(/[0-9a-f]{32}$/);
    expect(derived.read.mock.calls[0]![1]).toBe('video');
    expect(progress).toHaveBeenCalledWith(owner, {
      resource: granted.id,
      cancel: expect.any(String),
      done: 3000,
      total: 3000,
    });
    expect(JSON.stringify(progress.mock.calls)).not.toContain(folder);
    // asked again, the same copy serves
    await handlers.videoRendition([granted.id, 'video-2'], owner);
    expect(performed.requests.filter((sent) => sent.type === 'read')).toHaveLength(2);
  });

  it('the video compatibility copy stops when the person cancels it, and the preview stays', async () => {
    const derived = decoder('video');
    const { files, performed } = await setup({ '/srv/clip.avi': Buffer.alloc(3000, 7) });
    const resources = new Resources(async () => {}, undefined, 12000, derived.decoder);
    let cancel: string | undefined;
    const handlers = createResourceHandlers({
      resources,
      remote: { service: files, caller: () => person },
      remoteProgress: (_owner: number, report: { cancel: string }) => (cancel = report.cancel),
      thumbnails: { get: vi.fn() },
      webPreviews: { releaseResource: vi.fn(async () => {}) },
      files: { extract: vi.fn() },
      fileAccess: { require: vi.fn(async () => {}) },
      forgetGitResource: vi.fn(),
      warmOffice: vi.fn(),
    } as unknown as Parameters<typeof createResourceHandlers>[0]);
    const granted = await handlers.resource([server + '/srv/clip.avi', 'request-1'], owner);
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    let stopID: string | undefined;
    performed.before = async (sent) => {
      if (sent.type !== 'read') return;
      // the copy's first read: the person cancels while it waits
      stopID = resources['copyStops'].keys().next().value;
      await gate;
    };
    const rendition = handlers.videoRendition([granted.id, 'video-1'], owner);
    await vi.waitFor(() => expect(stopID).toBeDefined());
    await handlers.release([stopID!], owner);
    open();
    await expect(rendition).rejects.toThrow('The copy was stopped.');
    expect(derived.read).not.toHaveBeenCalled();
    expect(cancel ?? stopID).toBe(stopID);
    // the preview itself is still there
    expect((await resources.read(granted.id, undefined, owner)).binary).toBe(true);
  });
});

const person: RemoteCaller = { owner, role: 'viewer', agentDriven: false };

/** The data folder's real path: the cache names its folder by it. */
async function realParent(folder: string) {
  const { realpath } = await import('node:fs/promises');
  return realpath(path.dirname(folder));
}

describe('readers that stay refused', () => {
  it('pictures, fonts and pages over 64 MB are not copied: their readers take less', async () => {
    const { open, copy } = await setup({
      '/srv/poster.png': 70_000_000,
      '/srv/display.ttf': 70_000_000,
      '/srv/site.html': 70_000_000,
    });
    for (const file of ['/srv/poster.png', '/srv/display.ttf', '/srv/site.html'])
      await expect(open(file), file).rejects.toMatchObject({
        code: 'VIEWER_REMOTE_TOO_LARGE',
        message: 'Viewer previews files up to 64 MB from a server. This one is 70 MB.',
      });
    expect(copy).not.toHaveBeenCalled();
  });

  it('a file over the copy limit says the limit', async () => {
    const { open, performed } = await setup({ '/srv/huge.zip': 300 * 1024 * 1024 });
    await expect(open('/srv/huge.zip')).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_TOO_LARGE',
      message: 'Viewer previews files up to 268.4 MB from a server. This one is 314.6 MB.',
    });
    expect(performed.requests.some((sent) => sent.type === 'read')).toBe(false);
  });

  it('a copy is not printed, edited, or rendered as a page beside other files', async () => {
    const { open, resources } = await setup({ '/srv/backup.zip': Buffer.from(zipSync({})) });
    const granted = await open('/srv/backup.zip');
    await expect(resources.printableFile(granted.id, owner)).rejects.toThrow();
    expect(() => resources.editableFile(granted.id, owner)).toThrow(
      'A file on a server is not edited from its preview.',
    );
    expect(() => resources.pageFile(granted.id, owner)).toThrow(
      'This HTML has no local page to render.',
    );
  });

  it('a PDF on a server is not printed: no copy is made for it', async () => {
    const { open, resources, copy } = await setup({ '/srv/paper.pdf': Buffer.from('%PDF-1.7') });
    const granted = await open('/srv/paper.pdf');
    await expect(resources.printableFile(granted.id, owner)).rejects.toThrow(
      'Only PDF files on disk can be printed.',
    );
    expect(copy).not.toHaveBeenCalled();
  });
});

describe('what a window is told', () => {
  it('serves a copy under the server file’s name only', async () => {
    const { open, resources } = await setup({ '/srv/backup.zip': Buffer.from(zipSync({})) });
    const granted = await open('/srv/backup.zip');
    const response = await resources.response(new Request(granted.url));
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(Buffer.from(zipSync({})));
    const named = await resources.response(
      new Request(`viewer-resource://${granted.id}/asset/${'0'.repeat(32)}`),
    );
    expect(named.status).toBe(404);
  });

  it('names the server file, never the copy, in what a document read gives back', async () => {
    const { files, folder } = await setup({ '/srv/plan.docx': Buffer.from('PK document') });
    const resources = new Resources();
    const extract = vi.fn(async (file: string) => ({
      path: file,
      metadata: {},
      evidence: [],
      text: 'read',
      truncated: false,
    }));
    const handlers = createResourceHandlers({
      resources,
      remote: { service: files, caller: () => person },
      thumbnails: { get: vi.fn() },
      webPreviews: { releaseResource: vi.fn(async () => {}) },
      files: { extract },
      fileAccess: { require: vi.fn(async () => {}) },
      forgetGitResource: vi.fn(),
      warmOffice: vi.fn(),
    } as unknown as Parameters<typeof createResourceHandlers>[0]);
    const granted = await handlers.resource([server + '/srv/plan.docx', 'request-1'], owner);
    const document = await handlers.document([granted.id, undefined], owner);
    expect(extract.mock.calls[0]![0]).toContain(cacheFolderName);
    expect(document.path).toBe(server + '/srv/plan.docx');
    expect(JSON.stringify(document)).not.toContain(folder);
  });

  it('copies nothing for an agent, or a window an agent drives', async () => {
    const { files, copy } = await setup({ '/srv/backup.zip': Buffer.from(zipSync({})) });
    for (const caller of [
      { ...person, agentDriven: true },
      { owner, role: 'agent', agentDriven: false },
      undefined,
    ] as (RemoteCaller | undefined)[]) {
      const handlers = createResourceHandlers({
        resources: new Resources(),
        remote: { service: files, caller: () => caller },
        thumbnails: { get: vi.fn() },
        webPreviews: { releaseResource: vi.fn(async () => {}) },
        files: { extract: vi.fn() },
        fileAccess: { require: vi.fn(async () => {}) },
        forgetGitResource: vi.fn(),
        warmOffice: vi.fn(),
      } as unknown as Parameters<typeof createResourceHandlers>[0]);
      await expect(handlers.resource([server + '/srv/backup.zip', 'r'], owner)).rejects.toThrow();
    }
    expect(copy).not.toHaveBeenCalled();
  });

  it('tells the asking window how far the copy came, with no path', async () => {
    const zip = Buffer.from(zipSync({ 'a.txt': strToU8('a'.repeat(1000)) }));
    const { files, folder } = await setup({ '/srv/backup.zip': zip });
    const progress = vi.fn();
    const handlers = createResourceHandlers({
      resources: new Resources(),
      remote: { service: files, caller: () => person },
      remoteProgress: progress,
      thumbnails: { get: vi.fn() },
      webPreviews: { releaseResource: vi.fn(async () => {}) },
      files: { extract: vi.fn() },
      fileAccess: { require: vi.fn(async () => {}) },
      forgetGitResource: vi.fn(),
      warmOffice: vi.fn(),
    } as unknown as Parameters<typeof createResourceHandlers>[0]);
    await handlers.resource([server + '/srv/backup.zip', 'request-9'], owner);
    expect(progress).toHaveBeenLastCalledWith(owner, {
      resource: 'request-9',
      cancel: 'request-9',
      done: zip.length,
      total: zip.length,
    });
    expect(JSON.stringify(progress.mock.calls)).not.toContain(folder);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, realpath, rename, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { Resources } from '../src/desktop/previews/resources';
import { temporaryRoot, trashTemporary } from '../tools/temporary';
import { readerBookFixture } from './fixtures/reader-book';
import { extractDocument } from '../src/desktop/previews/formats';
let root: string, resources: Resources;
beforeEach(async () => {
  root = await temporaryRoot('viewer-resources-');
  resources = new Resources();
});
afterEach(async () => {
  await resources.quiesce();
  await trashTemporary(root);
});
describe('scoped preview resources', () => {
  it('only extends an explicit bibliography read past the ordinary preview limit', async () => {
    const bytes = Buffer.alloc(4_000_100, 65);
    const bib = await resources.grantBytes(root, 'example.bib', bytes, 1);
    const other = await resources.grantBytes(root, 'example.txt', bytes, 1);
    expect((await resources.read(bib.id, undefined, 1)).truncated).toBe(true);
    expect((await resources.read(other.id, 16_000_000, 1)).truncated).toBe(true);
    expect((await resources.read(bib.id, 16_000_000, 1)).text).toHaveLength(bytes.length);
  });
  it('keeps archived HTML readable and refuses a local page for that entry', async () => {
    const archive = path.join(root, 'pages.zip');
    await writeFile(archive, zipSync({ 'page.html': strToU8('<p>Page</p>') }));
    const parent = await resources.grant(archive, undefined, 1);
    const page = await resources.archiveEntry(parent.id, 'page.html', 1);
    expect(() => resources.pageFile(page.id, 1)).toThrow(
      'Archived HTML has no local page to render.',
    );
    expect(() => resources.pageFile(page.id, 2)).toThrow('expired');
    expect(await resources.read(page.id, undefined, 1)).toMatchObject({ text: '<p>Page</p>' });
  });

  it.each([
    ['ENOENT', 404],
    ['EACCES', 403],
    ['EPERM', 403],
    ['ELOOP', 403],
    ['ENOTDIR', 404],
    ['EIO', 500],
  ] as const)('classifies %s and can read the same grant on retry', async (code, status) => {
    const access = vi.fn(async () => {});
    const diagnose = vi.fn();
    resources = new Resources(
      access,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      diagnose,
    );
    const grant = await resources.grantBytes(root, 'read.dxf', Buffer.from('drawing'), 1);
    const failure = Object.assign(new Error('read failed at private path'), { code });
    access.mockRejectedValueOnce(failure);
    const response = await resources.response(new Request(grant.url));
    expect(response.status).toBe(status);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.text()).not.toContain(failure.message);
    if (status === 500) expect(diagnose).toHaveBeenCalledWith(failure);
    const retry = await resources.response(new Request(grant.url));
    expect(retry.status).toBe(200);
    expect(await retry.text()).toBe('drawing');
  });

  it('conceals a withdrawn private grant for cached bytes', async () => {
    const access = vi.fn(async () => {});
    resources = new Resources(access);
    const grant = await resources.grantBytes(root, 'private.txt', Buffer.from('private'));
    access.mockRejectedValueOnce(new Error('revoked'));
    const response = await resources.response(new Request(grant.url));
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain('private');
  });

  it('reports a saturated resource queue and serves the same grant once a slot opens', async () => {
    let resume!: () => void;
    const waiting = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const access = vi.fn(async () => {});
    resources = new Resources(access);
    const grant = await resources.grantBytes(root, 'queue.txt', Buffer.from('ok'));
    access.mockImplementation(() => waiting);
    const reads = Array.from({ length: 512 }, () =>
      resources.response(new Request(grant.url, { method: 'HEAD' })),
    );
    try {
      const full = await resources.response(new Request(grant.url));
      expect(full.status).toBe(429);
    } finally {
      resume();
      await Promise.all(reads);
    }
    expect(await (await resources.response(new Request(grant.url))).text()).toBe('ok');
    await resources.close();
    expect((await resources.response(new Request(grant.url))).status).toBe(404);
  });

  it('returns a permission refusal when file access is lost before a resource fetch', async () => {
    const access = vi.fn(async () => {});
    resources = new Resources(access);
    const resource = await resources.grantBytes(root, 'page.html', Buffer.from('page'), 1);
    access.mockRejectedValueOnce(Object.assign(new Error('private path'), { code: 'EACCES' }));
    const response = await resources.response(new Request(resource.url));
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain('private path');
  });

  it('retains EPUB chapter identity, authorizes local illustrations and rejects oversized images', async () => {
    const file = path.join(root, 'Book.epub');
    await writeFile(file, readerBookFixture());
    const data = await extractDocument(file);
    expect(data.chapters?.map((chapter) => chapter.path)).toEqual([
      'Book/first.xhtml',
      'Book/notes.xhtml',
    ]);
    expect(data.epub?.images).toEqual([
      expect.objectContaining({ path: 'Book/images/illustration.png' }),
    ]);
    const book = await resources.grant(file);
    const image = await resources.archiveEntry(book.id, 'Book/images/illustration.png');
    expect(image.dimensions).toEqual({ width: 64, height: 64 });
    resources.release(book.id);
    expect(() => resources.documentSource(image.id)).toThrow('expired');
    const header = Buffer.alloc(24);
    Buffer.from('89504e470d0a1a0a', 'hex').copy(header);
    header.writeUInt32BE(20000, 16);
    header.writeUInt32BE(20000, 20);
    const invalid = path.join(root, 'Invalid.epub');
    await writeFile(
      invalid,
      zipSync({ 'huge.png': header, 'large.png': Buffer.alloc(8 * 1024 * 1024 + 1) }),
    );
    const source = await resources.grant(invalid);
    await expect(resources.archiveEntry(source.id, 'huge.png')).rejects.toThrow('dimensions');
    await expect(resources.archiveEntry(source.id, 'large.png')).rejects.toThrow('preview limit');
  });
  it('reads BOM-marked UTF-16 XML as text without treating its zero bytes as a binary file', async () => {
    const text = '<Invoice currency="RON">Neamț</Invoice>';
    const little = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
    for (const [name, bytes] of [
      ['little.xml', little],
      ['big.xml', Buffer.from(little).swap16()],
    ] as const) {
      const file = path.join(root, name);
      await writeFile(file, bytes);
      const resource = await resources.grant(file);
      expect(await resources.read(resource.id)).toMatchObject({
        binary: false,
        text,
        truncated: false,
      });
    }
  });
  it('refuses an oversized model companion bitmap before starting its response stream', async () => {
    const model = path.join(root, 'scene.gltf');
    const texture = path.join(root, 'huge.png');
    const header = Buffer.alloc(24);
    Buffer.from('89504e470d0a1a0a', 'hex').copy(header);
    header.writeUInt32BE(20000, 16);
    header.writeUInt32BE(20000, 20);
    await writeFile(model, '{}');
    await writeFile(texture, header);
    const source = await resources.grant(model);
    const response = await resources.response(new Request(new URL('huge.png', source.url)));
    expect(response.status).toBe(413);
    expect(response.body).toBe(null);
    // The refusal does not revoke the independent source or authorize a wider path.
    expect((await resources.read(source.id)).text).toBe('{}');
  });
  it('cancels only the matching preview page and keeps independent resources usable', async () => {
    const file = path.join(root, 'Workbook.xlsx');
    await writeFile(file, 'source');
    const first = await resources.grant(file),
      second = await resources.grant(file);
    let active!: AbortSignal;
    const pending = resources.documentRead(first.id, 'page', async (_file, signal) => {
      active = signal;
      return new Promise<void>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
      );
    });
    const cancelled = expect(pending).rejects.toThrow();
    resources.cancelDocument(second.id, 'page');
    expect(active.aborted).toBe(false);
    resources.cancelDocument(first.id, 'page');
    await cancelled;
    expect(await resources.documentRead(second.id, 'independent', async () => 'usable')).toBe(
      'usable',
    );
    expect(resources.documentSource(first.id)).toBeTruthy();
  });
  it('rejects late document bytes after the source resource is released', async () => {
    const file = path.join(root, 'Workbook.xlsx');
    await writeFile(file, 'source');
    const grant = await resources.grant(file);
    let finish!: (value: string) => void;
    const pending = resources.documentRead(
      grant.id,
      'late-page',
      async () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    );
    const rejected = expect(pending).rejects.toThrow();
    expect(() => resources.documentRead(grant.id, 'late-page', async () => 'duplicate')).toThrow(
      'already running',
    );
    resources.release(grant.id);
    finish('late source bytes');
    await rejected;
    expect(() => resources.documentRead(grant.id, 'new-page', async () => 'expired')).toThrow(
      'expired',
    );
  });
  it('aborts document pages during shutdown and drains their tracked work', async () => {
    const file = path.join(root, 'Workbook.xlsx');
    await writeFile(file, 'source');
    const grant = await resources.grant(file);
    const pending = resources.documentRead(
      grant.id,
      'closing-page',
      async (_file, signal) =>
        new Promise<void>((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        ),
    );
    const rejected = expect(pending).rejects.toThrow();
    await resources.close();
    await rejected;
  });
  it('cancels an unfinished native acquisition without resurrecting a closed preview', async () => {
    const file = path.join(root, 'cancelled.txt');
    await writeFile(file, 'retained source');
    let resume!: () => void;
    resources = new Resources(
      async () =>
        await new Promise<void>((resolve) => {
          resume = resolve;
        }),
    );
    const request = crypto.randomUUID();
    const work = resources.grant(file, request);
    resources.release(request);
    resume();
    await expect(work).rejects.toThrow('expired');
  });
  it('revokes only the chosen root while independent text and media previews stay usable', async () => {
    const first = path.join(root, 'first'),
      second = path.join(root, 'second');
    await Promise.all([mkdir(first), mkdir(second)]);
    await writeFile(path.join(first, 'notes.txt'), 'independent');
    await writeFile(path.join(first, 'media.wav'), Buffer.alloc(1024 * 1024, 1));
    await writeFile(path.join(second, 'media.wav'), Buffer.alloc(1024 * 1024, 2));
    const text = await resources.grant(path.join(first, 'notes.txt'));
    const independent = await resources.grant(path.join(first, 'media.wav'));
    const revoked = await resources.grant(path.join(second, 'media.wav'));
    const playing = await resources.response(new Request(independent.url));
    const stopped = await resources.response(new Request(revoked.url));
    await resources.quiesce(second);
    expect((await resources.read(text.id)).text).toBe('independent');
    expect((await playing.arrayBuffer()).byteLength).toBe(1024 * 1024);
    await expect(stopped.arrayBuffer()).rejects.toThrow();
    expect((await resources.response(new Request(revoked.url))).status).toBe(404);
  });
  it('invalidates pending canonical aliases without cancelling an independent request', async () => {
    const first = path.join(root, 'first'),
      second = path.join(root, 'second');
    await Promise.all([mkdir(first), mkdir(second)]);
    await writeFile(path.join(first, 'notes.txt'), 'independent');
    await writeFile(path.join(second, 'notes.txt'), 'revoked');
    const alias = path.join(root, 'alias');
    await symlink(second, alias);
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    resources = new Resources(async () => {
      await gate;
    });
    const independent = resources.grant(path.join(first, 'notes.txt'));
    const denied = resources.grant(path.join(alias, 'notes.txt'));
    const rejected = expect(denied).rejects.toThrow('expired');
    const drained = resources.quiesce(second);
    resume();
    expect((await independent).entry.path).toBe(path.join(first, 'notes.txt'));
    await rejected;
    await drained;
    expect(
      (await resources.read((await resources.grant(path.join(first, 'notes.txt'))).id)).text,
    ).toBe('independent');
  });
  it('cannot resurrect a preview that was still acquiring access when resources were cleared', async () => {
    const file = path.join(root, 'private.txt');
    await writeFile(file, 'private');
    let resume!: () => void,
      calls = 0;
    resources = new Resources(async () => {
      if (calls++ === 0)
        await new Promise<void>((resolve) => {
          resume = resolve;
        });
    });
    const pending = resources.grant(file);
    resources.clear();
    resume();
    await expect(pending).rejects.toThrow('expired');
  });
  it('cancels unconsumed media streams and drains their descriptors when previews close', async () => {
    const file = path.join(root, 'large.wav');
    await writeFile(file, Buffer.alloc(8 * 1024 * 1024));
    const grant = await resources.grant(file);
    const response = await resources.response(new Request(grant.url));
    expect(response.status).toBe(200);
    await resources.quiesce();
    expect((await resources.response(new Request(grant.url))).status).toBe(404);
    await expect(response.arrayBuffer()).rejects.toThrow();
  });
  it('rechecks private access before reading cached archive bytes', async () => {
    let denied = false;
    resources = new Resources(async () => {
      if (denied) throw new Error('revoked');
    });
    const file = path.join(root, 'fixture.zip');
    await writeFile(file, zipSync({ 'hello.txt': strToU8('private') }));
    const grant = await resources.grant(file);
    const child = await resources.archiveEntry(grant.id, 'hello.txt');
    denied = true;
    await expect(resources.read(child.id)).rejects.toThrow('revoked');
    expect((await resources.response(new Request(child.url))).status).toBe(404);
  });
  it('purges decoded archive children reached through a canonical alias', async () => {
    const folder = path.join(root, 'private'),
      alias = path.join(root, 'alias');
    await mkdir(folder);
    await symlink(folder, alias);
    await writeFile(
      path.join(folder, 'fixture.zip'),
      zipSync({ 'private.txt': strToU8('private bytes') }),
    );
    const grant = await resources.grant(path.join(alias, 'fixture.zip'));
    const child = await resources.archiveEntry(grant.id, 'private.txt');
    const affected = await resources.affected(folder);
    expect(affected).toContain(grant.id);
    expect(affected).toContain(child.id);
    await resources.quiesce(folder);
    await expect(resources.read(child.id)).rejects.toThrow('expired');
  });
  it('streams explicit and suffix ranges for media seeking', async () => {
    const file = path.join(root, 'sound.wav');
    await writeFile(file, '0123456789');
    const grant = await resources.grant(file);
    const response = await resources.response(
      new Request(grant.url, { headers: { range: 'bytes=2-5' } }),
    );
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 2-5/10');
    expect(await response.text()).toBe('2345');
    expect(
      await (
        await resources.response(new Request(grant.url, { headers: { range: 'bytes=-3' } }))
      ).text(),
    ).toBe('789');
    expect(
      (await resources.response(new Request(grant.url, { headers: { range: 'bytes=20-' } })))
        .status,
    ).toBe(416);
  });
  it('bounds text reads and detects binary data', async () => {
    const text = path.join(root, 'large.txt');
    await writeFile(text, 'x'.repeat(100));
    const grant = await resources.grant(text);
    expect(await resources.read(grant.id, 10)).toMatchObject({
      text: 'xxxxxxxxxx',
      truncated: true,
      binary: false,
    });
    const binary = path.join(root, 'binary');
    await writeFile(binary, Buffer.from([0, 1, 2, 3]));
    expect((await resources.read((await resources.grant(binary)).id)).binary).toBe(true);
  });
  it('reads UTF-16 text by its byte-order mark, which other tools write', async () => {
    const strings = path.join(root, 'Localizable.strings'),
      big = path.join(root, 'notes.txt');
    await writeFile(
      strings,
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('"Hello" = "Salut";', 'utf16le')]),
    );
    await writeFile(
      big,
      Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from('Héllo', 'utf16le').swap16()]),
    );
    expect(await resources.read((await resources.grant(strings)).id)).toMatchObject({
      text: '"Hello" = "Salut";',
      binary: false,
    });
    expect((await resources.read((await resources.grant(big)).id)).text).toBe('Héllo');
  });
  it('uses the target size and format for extensionless symbolic file links', async () => {
    const file = path.join(root, 'model.gltf'),
      link = path.join(root, 'linked-model');
    await writeFile(file, 'x'.repeat(1024));
    await symlink(file, link);
    const grant = await resources.grant(link);
    expect(grant.entry).toMatchObject({ size: 1024, extension: 'gltf', kind: 'symlink' });
    expect((await resources.read(grant.id, 10)).truncated).toBe(true);
  });
  it('rejects a file replaced with a symbolic link after its grant was issued', async () => {
    const folder = path.join(root, 'scope');
    await mkdir(folder);
    const file = path.join(folder, 'notes.txt'),
      outside = path.join(root, 'outside');
    await writeFile(file, 'local');
    await writeFile(outside, 'private');
    const grant = await resources.grant(file);
    await rename(file, path.join(folder, 'Retained original.txt'));
    await symlink(outside, file);
    await expect(resources.read(grant.id)).rejects.toThrow();
    expect((await resources.response(new Request(grant.url))).status).toBe(403);
  });
  it('limits a non-model preview to its own file', async () => {
    const folder = path.join(root, 'documents');
    await mkdir(folder);
    await writeFile(path.join(folder, 'report.txt'), 'shown');
    await writeFile(path.join(folder, 'private.txt'), 'not shown');
    const grant = await resources.grant(path.join(folder, 'report.txt'));
    expect((await resources.response(new Request(grant.url))).status).toBe(200);
    const sibling = grant.url.replace(/report\.txt$/, 'private.txt');
    expect((await resources.response(new Request(sibling))).status).toBe(404);
  });
  it('allows local companion assets and rejects scope escape and symlink escape', async () => {
    const folder = path.join(root, 'model');
    await mkdir(folder);
    await writeFile(path.join(folder, 'model.gltf'), '{}');
    await writeFile(path.join(folder, 'texture.png'), 'texture');
    await writeFile(path.join(root, 'outside'), 'private');
    await symlink(path.join(root, 'outside'), path.join(folder, 'link'));
    const grant = await resources.grant(path.join(folder, 'model.gltf'));
    expect(
      await (await resources.response(new Request(new URL('texture.png', grant.url)))).text(),
    ).toBe('texture');
    expect(
      (
        await resources.response(
          new Request(`viewer-resource://${grant.id}/asset/%2e%2e%2foutside`),
        )
      ).status,
    ).toBe(403);
    expect((await resources.response(new Request(new URL('link', grant.url)))).status).toBe(403);
    resources.release(grant.id);
    expect((await resources.response(new Request(grant.url))).status).toBe(404);
  });
  it('previews ZIP entries without extracting archive paths and revokes children', async () => {
    const file = path.join(root, 'files.zip');
    await writeFile(
      file,
      zipSync({ 'notes.md': strToU8('# Hello'), '../escape.txt': strToU8('unsafe') }),
    );
    const grant = await resources.grant(file);
    expect((await resources.archive(grant.id)).entries.map((item) => item.name)).toEqual([
      'notes.md',
    ]);
    const child = await resources.archiveEntry(grant.id, 'notes.md');
    expect((await resources.read(child.id)).text).toBe('# Hello');
    resources.release(grant.id);
    await expect(resources.read(child.id)).rejects.toThrow('expired');
  });
  it('reports malformed archives as errors', async () => {
    const file = path.join(root, 'bad.zip');
    await writeFile(file, Buffer.from('PK\x03\x04truncated'));
    const grant = await resources.grant(file);
    await expect(resources.archive(grant.id)).rejects.toThrow();
  });
});
describe('preview work cancellation', () => {
  it('aborts a preview’s background work when it releases its resource', async () => {
    const file = path.join(root, 'report.txt');
    await writeFile(file, 'report');
    resources = new Resources();
    const resource = await resources.grant(file);
    const signal = resources.signal(resource.id);
    expect(resources.signal(resource.id)).toBe(signal);
    expect(signal.aborted).toBe(false);
    resources.release(resource.id);
    expect(signal.aborted).toBe(true);
    expect(() => resources.signal(resource.id)).toThrow();
  });
});
describe('rendered image previews', () => {
  it('bounds a system renderer that never answers and lets shutdown drain', async () => {
    const file = path.join(root, 'Scan.tiff');
    await writeFile(file, 'generated RAW fixture');
    resources = new Resources(
      async () => {},
      () => new Promise(() => {}),
      25,
    );
    const resource = await resources.grant(file);
    await expect(resources.rendition(resource.id)).rejects.toThrow('timed out');
    await resources.quiesce();
  });
  it('cancels an unanswered rendition when its source preview closes and ignores late bytes', async () => {
    const file = path.join(root, 'Scan.tiff');
    await writeFile(file, 'generated RAW fixture');
    let resolve!: (value: { data: Buffer; extension: string }) => void, started!: () => void;
    const begun = new Promise<void>((done) => {
      started = done;
    });
    resources = new Resources(
      async () => {},
      () =>
        new Promise((done) => {
          resolve = done;
          started();
        }),
    );
    const resource = await resources.grant(file),
      pending = resources.rendition(resource.id);
    await begun;
    resources.release(resource.id);
    await expect(pending).rejects.toThrow();
    await resources.quiesce();
    resolve({ data: Buffer.from('late bytes'), extension: 'png' });
    expect((await resources.response(new Request(resource.url))).status).toBe(404);
  });
  it('serves a system rendering as a child resource released with its file', async () => {
    const file = path.join(root, 'Scan.tiff');
    await writeFile(file, 'tiff bytes the renderer cannot decode');
    const rendered = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const render = vi.fn(async () => ({ data: rendered, extension: 'jpg' }));
    resources = new Resources(async () => {}, render);
    const resource = await resources.grant(file);
    const rendition = await resources.rendition(resource.id);
    expect(render).toHaveBeenCalledWith(await realpath(file), expect.any(AbortSignal));
    expect(rendition.entry.name).toBe('Scan.tiff.jpg');
    const response = await resources.response(new Request(rendition.url));
    expect(response.headers.get('Content-Type')).toBe('image/jpeg');
    expect(Buffer.from(await response.arrayBuffer())).toEqual(rendered);
    // Closing the preview releases the rendering too.
    resources.release(resource.id);
    expect((await resources.response(new Request(rendition.url))).status).toBe(404);
  });
  it('reports rendering as unavailable without a renderer', async () => {
    const file = path.join(root, 'Photo.heic');
    await writeFile(file, 'heic');
    resources = new Resources();
    await expect(resources.rendition((await resources.grant(file)).id)).rejects.toThrow(
      'can’t render this preview',
    );
  });
  it('serves a symlink whose name differs from its target over viewer-resource://', async () => {
    const png = Buffer.from(
      '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8ffff3f0005fe02fea7d646420000000049454e44ae426082',
      'hex',
    );
    const target = path.join(root, '2026-11-20.png');
    const link = path.join(root, 'latest.png');
    await writeFile(target, png);
    await symlink(target, link);
    const grant = await resources.grant(link);
    const response = await resources.response(new Request(grant.url));
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
  });
  it('serves officeLayout derived PDFs for filenames containing backslashes over viewer-resource://', async () => {
    const { DerivedPreviews } = await import('../src/desktop/previews/derived');
    const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');
    const office = new DerivedPreviews(
      async () => {},
      async () => ({
        data: pdf,
        extension: 'pdf',
        kind: 'office',
        decoder: 'test-office',
      }),
    );
    resources = new Resources(async () => {}, undefined, 12000, undefined, undefined, office);
    const file = path.join(root, 'Q1\\Q2 Report.docx');
    await writeFile(file, 'docx-placeholder');
    const grant = await resources.grant(file);
    const derived = await resources.officeLayout(grant.id, { requestID: 'backslash-layout' });
    const response = await resources.response(new Request(derived.url));
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(pdf);
  });
});
describe('printing previewed PDFs', () => {
  it('prints only PDF files on disk', async () => {
    const pdfFile = path.join(root, 'Report.pdf');
    const textFile = path.join(root, 'Notes.txt');
    await writeFile(pdfFile, '%PDF-1.4');
    await writeFile(textFile, 'notes');
    resources = new Resources();
    expect(await resources.printableFile((await resources.grant(pdfFile)).id)).toBe(
      await realpath(pdfFile),
    );
    await expect(resources.printableFile((await resources.grant(textFile)).id)).rejects.toThrow(
      'Only PDF files',
    );
  });
});
describe('editing a previewed file (2026-10-23)', () => {
  it('names the file a preview shows, through a link its target, and refuses an archive entry', async () => {
    const file = path.join(root, 'notes.txt'),
      link = path.join(root, 'link.txt');
    await writeFile(file, 'text');
    await symlink(file, link);
    expect(resources.editableFile((await resources.grant(file)).id)).toBe(await realpath(file));
    expect(resources.editableFile((await resources.grant(link)).id)).toBe(await realpath(file));
    const archive = path.join(root, 'notes.zip');
    await writeFile(archive, zipSync({ 'inside.txt': strToU8('inside') }));
    const grant = await resources.grant(archive);
    const child = await resources.archiveEntry(grant.id, 'inside.txt');
    expect(() => resources.editableFile(child.id)).toThrow('archive');
  });
});
describe('window-owned preview resource leases', () => {
  it('binds leases to their requesting window, rejects cross-window use and releases all leases on stopOwner', async () => {
    const file = path.join(root, 'Report.pdf');
    await writeFile(file, '%PDF-1.4\nhello');
    const archive = path.join(root, 'bundle.zip');
    await writeFile(archive, zipSync({ 'inside.txt': strToU8('inside') }));

    const first = await resources.grant(file, undefined, 1);
    const firstBytes = await resources.grantBytes(root, 'diff.txt', Buffer.from('a'), 1);
    const firstArchive = await resources.grant(archive, undefined, 1);
    const firstChild = await resources.archiveEntry(firstArchive.id, 'inside.txt', 1);
    const second = await resources.grant(file, undefined, 2);

    // Window 2 cannot read, print, edit or release Window 1's leases or archive children.
    await expect(resources.read(first.id, undefined, 2)).rejects.toThrow('expired');
    await expect(resources.read(firstChild.id, undefined, 2)).rejects.toThrow('expired');
    await expect(resources.printableFile(first.id, 2)).rejects.toThrow('expired');
    expect(() => resources.editableFile(first.id, 2)).toThrow('expired');
    expect(resources.release(first.id, 2)).toBe(false);
    expect((await resources.read(first.id, undefined, 1)).text).toContain('%PDF-1.4');

    // Releasing Window 1 frees all of Window 1's leases (and pending grants) while keeping Window 2's alive.
    for (let index = 0; index < 251; index++) {
      await resources.grantBytes(root, `fill-${index}.txt`, Buffer.from('x'), 1);
    }
    const released = resources.stopOwner(1);
    expect(released).toContain(first.id);
    expect(released).toContain(firstBytes.id);
    await expect(resources.read(first.id, undefined, 1)).rejects.toThrow('expired');
    await expect(resources.read(firstChild.id, undefined, 1)).rejects.toThrow('expired');
    expect((await resources.read(second.id, undefined, 2)).text).toContain('%PDF-1.4');
    await expect(
      resources.grantBytes(root, 'fresh.txt', Buffer.from('ok'), 2),
    ).resolves.toMatchObject({ entry: { name: 'fresh.txt' } });
  });
});

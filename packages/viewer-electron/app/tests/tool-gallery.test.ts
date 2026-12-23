import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Canvases } from '@/desktop/canvases/service';
import { canvasStateSchema } from '@/domain/canvases/document';
import { galleryTitle, galleryToolIDs, galleryTools } from '@/domain/canvases/gallery';
import { galleryPage, galleryPageEnglish } from '@/domain/canvases/gallery-texts';
import { setCatalog } from '@/domain/language/text';
import { toolManifestSchema } from '@/domain/canvases/tool-format';
import { temporaryRoot, trashTemporary } from '@tools/temporary';

const gallery = path.resolve('assets/gallery');
let root: string;
let folder: string;
let service: Canvases;

beforeEach(async () => {
  root = await temporaryRoot('viewer-tool-gallery-');
  folder = path.join(root, 'My tool');
  await mkdir(folder);
  service = new Canvases(path.join(root, 'private'), { changed() {} });
});
afterEach(async () => {
  await service.flush();
  await trashTemporary(root);
});

const write = async (manifest: unknown, html = '<main>Hello</main>') => {
  await writeFile(path.join(folder, 'tool.json'), JSON.stringify(manifest));
  await writeFile(path.join(folder, 'index.html'), html);
};
const open = () => service.import(1, path.join(folder, 'canvas.viewer.json'), randomUUID());

describe('the tools that ship with Viewer', () => {
  it('has a folder for each tool in the list, and none besides', async () => {
    const folders = (await readdir(gallery)).filter((name) => !name.startsWith('.'));
    expect(folders.sort()).toEqual([...galleryToolIDs].sort());
  });

  it.each(galleryTools())('$id says in its folder what the gallery says of it', async (tool) => {
    const manifest = toolManifestSchema.parse(
      JSON.parse(await readFile(path.join(gallery, tool.id, 'tool.json'), 'utf8')),
    );
    expect(manifest.title).toBe(tool.title);
    expect(manifest.description).toBe(tool.detail);
    expect(manifest.author).toBe(tool.author ?? 'Viewer');
  });

  it.each(galleryToolIDs)(
    '%s opens as a canvas and asks for nothing outside itself',
    async (id) => {
      const project = path.join(root, 'Project');
      const canvas = await service.importTool(1, path.join(gallery, id), randomUUID(), { project });
      expect(canvas.path).toBe(project);
      expect(canvas.assets).toEqual([]);
      expect(canvas.html).not.toMatch(/https?:\/\/(?!www\.w3\.org\/2000\/svg)/);
      expect(canvas.html).not.toMatch(/\beval\(|new Function|innerHTML|document\.write/);
      expect(canvas.html).not.toContain('\u2014');
    },
  );
});

/** What a page says: the words of its body, those of its labels, and each text it asks `tr` for. */
function said(html: string): Set<string> {
  const [, body, script] = /<main>([^]*)<\/main>[^]*<script type="module">([^]*)<\/script>/.exec(
    html,
  )!;
  const units = new Set(['mm', 'cm', 'in']);
  const words = body!.split(/<[^>]*>/).map((text) => text.trim().replace(/\s+/g, ' '));
  const labels = [...body!.matchAll(/(?:alt|aria-label)="([^"]+)"/g)].map(([, text]) => text!);
  const calls = [...script!.matchAll(/\btr\(\s*'([^']+)'/g)].map(([, text]) => text!);
  return new Set([...words, ...labels, ...calls].filter((text) => text && !units.has(text)));
}

describe('a tool added in another language', () => {
  afterEach(() => setCatalog());

  it.each(galleryToolIDs)(
    '%s says only texts that Viewer translates, and all of them',
    async (id) => {
      const html = await readFile(path.join(gallery, id, 'index.html'), 'utf8');
      expect([...said(html)].sort()).toEqual([...new Set(galleryPageEnglish(id))].sort());
      expect(html.match(/\btr\(/g)).toHaveLength(html.match(/\btr\(\s*'|\btr\(node\./g)!.length);
      expect(galleryPage(id, html)).toBe(html);
    },
  );

  it('is handed its texts, and no text can end the block they are in', async () => {
    const texts = { Checklist: '</script><b>', Add: 'Adaugă $& $1' };
    setCatalog({ language: 'ro', texts, counted: {} });
    const canvas = await service.importTool(1, path.join(gallery, 'checklist'), randomUUID(), {
      prepare: (html) => galleryPage('checklist', html),
    });
    const [, block] = /<script id="texts"[^>]*>([^]*?)<\/script>/.exec(canvas.html)!;
    expect(JSON.parse(block!)).toMatchObject({ language: 'ro', texts });
    expect(canvas.html).toContain('<h1>Checklist</h1>');
  });

  it('keeps the name the gallery shows it by', async () => {
    setCatalog({ language: 'ro', texts: { 'Make a Box': 'Fă o cutie' }, counted: {} });
    const name = galleryTitle('box-maker');
    const from = path.join(gallery, 'box-maker');
    const canvas = await service.importTool(1, from, randomUUID(), { name });
    expect(canvas).toMatchObject({ title: 'Fă o cutie', path: from });
  });
});

describe('a tool written by hand', () => {
  it('opens with its inputs and its files', async () => {
    await write({
      format: 1,
      title: 'Prices',
      state: { quantity: 20 },
      files: ['rates.csv'],
    });
    await writeFile(path.join(folder, 'rates.csv'), 'a,b\n1,2\n');
    const canvas = await open();
    expect(canvas).toMatchObject({ title: 'Prices', html: '<main>Hello</main>' });
    expect(canvasStateSchema.parse(canvas.state)).toEqual({ quantity: 20 });
    expect(canvas.history).toEqual([]);
    expect(canvas.assets.map(({ name }) => name)).toEqual(['rates.csv']);
    expect(await service.assetBytes(canvas.assets[0]!)).toEqual(Buffer.from('a,b\n1,2\n'));
  });

  it('says what is wrong with its folder', async () => {
    await expect(open()).rejects.toThrow('no canvas.viewer.json and no tool.json');
    await write({ format: 1, title: '' });
    await expect(open()).rejects.toThrow('“title”');
    await write({ format: 1, title: 'Prices', network: true });
    await expect(open()).rejects.toThrow('tool.json is not valid');
  });

  it.each(['../secret.txt', '/etc/hosts', 'a/b.txt', '.env'])(
    'takes no file named %s',
    async (name) => {
      await write({ format: 1, title: 'Prices', files: [name] });
      await expect(open()).rejects.toThrow('tool.json is not valid');
    },
  );

  it('follows no link out of its folder', async () => {
    await writeFile(path.join(root, 'secret.txt'), 'secret');
    await symlink(path.join(root, 'secret.txt'), path.join(folder, 'data.txt'));
    await write({ format: 1, title: 'Prices', files: ['data.txt'] });
    await expect(open()).rejects.toThrow();
    expect((await service.library(1)).entries).toEqual([]);
  });
});

import { expect, it } from 'vitest';
import { writeFile, readdir } from 'node:fs/promises';
import { zstdCompressSync } from 'node:zlib';
import path from 'node:path';
import type { FileEntry } from '../src/domain/contracts';
import { chooseFilePreview, filePreviewModules } from '../src/domain/previews/formats';
import { Archives } from '../src/desktop/previews/archives';
import { temporaryRoot } from '../tools/temporary';
import { packedSamples } from '../tools/playground/samples/packed';

const samples = packedSamples();
it.each(samples.map(({ path: file, bytes }) => [path.basename(file), bytes] as const))(
  'lists and reads %s in memory, without extracting anything',
  async (name, bytes) => {
    const directory = await temporaryRoot('viewer-packed-');
    const file = path.join(directory, name);
    await writeFile(file, bytes);
    const archives = new Archives();
    const listed = await archives.list(file);
    expect(listed.entries).toContainEqual({
      name: 'Field.txt',
      size: 33,
      directory: false,
      previewable: true,
    });
    expect((await archives.read(file, 'Field.txt')).toString('utf8')).toBe(
      'Field notes\nA walk by the river.\n',
    );
    await expect(archives.read(file, '../Field.txt')).rejects.toThrow();
    await expect(archives.extractionEntries(file)).rejects.toThrow(/preview/i);
    expect(await readdir(directory)).toEqual([name]);
    const entry = {
      name: name.toUpperCase(),
      extension: path.extname(name).slice(1),
      mime: 'application/octet-stream',
    } as FileEntry;
    expect(chooseFilePreview(entry, filePreviewModules).id).toBe(
      name.startsWith('Field.txt.') ? 'compressed' : 'archive',
    );
  },
);
it('blocks unsupported, corrupt, excessive and unsafe entries', async () => {
  const directory = await temporaryRoot('viewer-packed-');
  const archives = new Archives();
  for (const [name, data] of [
    ['Huge.txt.zst', zstdCompressSync(Buffer.alloc(8_000_001))],
    ['Truncated.txt.xz', Buffer.from('fd377a585a0000', 'hex')],
    ['Broken.rar', Buffer.alloc(40)],
    ['Corrupt.tar.zst', zstdCompressSync('Not TAR data')],
  ] as const) {
    const file = path.join(directory, name);
    await writeFile(file, data);
    await expect(archives.list(file)).rejects.toThrow();
  }
  const unsafe = path.join(directory, 'unsafe.7z');
  await writeFile(
    unsafe,
    Buffer.from(
      'N3q8ryccAAO0Bm4TLAAAAAAAAABMAAAAAAAAAO2sl/sAIxpIpu2Ba23IcLvPZyWnnd8xjH+EKpqWPMBn0Ee1jAiGR8sU63//+s2AAAEEBgABCSwABwsBAAEjAwEBBV0AAIAADCEACAoBv/E8qgAABQERGwAuAC4ALwBGAGkAZQBsAGQALgB0AHgAdAAAABUGAQAggKSBAAA=',
      'base64',
    ),
  );
  expect((await archives.list(unsafe)).entries).toEqual([]);
  await expect(archives.read(unsafe, '../Field.txt')).rejects.toThrow();
});

it.each([
  ['pkg', 'Distribution', 'Field notes'],
  ['deb', 'debian-binary', '2.0'],
  ['cab', 'Field.txt', 'Field notes'],
  ['cbr', 'Page 1.png', 'PNG'],
  ['cb7', 'Page 1.png', 'PNG'],
])('opens the selected entry from a %s as inert bytes', async (format, member, text) => {
  const { containerSamples } = await import('../tools/playground/samples/packed');
  const source = containerSamples().find((item) => item.formats.includes(format))!;
  const dir = await temporaryRoot('viewer-package-preview-'),
    name = path.basename(source.path),
    file = path.join(dir, name);
  await writeFile(file, source.bytes);
  const archives = new Archives();
  expect(
    chooseFilePreview({ name, extension: format, mime: '' } as FileEntry, filePreviewModules).id,
  ).toBe('archive');
  expect((await archives.read(file, member)).toString()).toContain(text);
  await expect(archives.extractionEntries(file)).rejects.toThrow(/preview/i);
  expect(await readdir(dir)).toEqual([name]);
});

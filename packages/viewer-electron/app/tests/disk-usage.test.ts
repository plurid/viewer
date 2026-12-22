/**
 * What the Sizes view measures: one pass over a folder answers for every folder under it, hard
 * links count once, links are not followed, other disks and items only in iCloud are left out and
 * said, and a measurement nobody watches ends. It reads folders and changes nothing.
 */
import { link, mkdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DiskUsages, folderUsageReader, readFolderUsage } from '@/desktop/files/disk-usage';
import type { FolderUsage, FolderUsageReader } from '@/desktop/files/disk-usage';
import type { DiskUsage } from '@/domain/files/disk-usage';
import { temporaryRoot, trashTemporary } from '@tools/temporary';
import { deferred } from './support/deferred';

const roots: string[] = [];
const opened: DiskUsages[] = [];
afterEach(async () => {
  for (const usages of opened.splice(0)) usages.close();
  for (const root of roots.splice(0)) await trashTemporary(root);
});
const service = (reader?: FolderUsageReader, now?: () => number) => {
  const usages = new DiskUsages(reader, now);
  opened.push(usages);
  return usages;
};
async function finished(usages: DiskUsages, folder: string): Promise<DiskUsage> {
  return vi.waitFor(async () => {
    const usage = await usages.read(folder);
    expect(usage.running).toBe(false);
    return usage;
  });
}
const sizes = (usage: DiskUsage) =>
  Object.fromEntries(usage.items.map((item) => [item.name, item.bytes]));

/** A disk in memory: each folder's own files, folders in it and what is special about them. */
type Disk = Record<string, Partial<FolderUsage>>;
const reading =
  (disk: Disk): FolderUsageReader =>
  async (folder) => {
    const own = disk[folder];
    if (!own) throw Object.assign(new Error('Could not read the folder.'), { code: 'EACCES' });
    return {
      device: '1',
      bytes: 0,
      files: 0,
      unread: 0,
      notDownloaded: 0,
      folders: [],
      links: [],
      items: [],
      ...own,
    };
  };

describe('a folder on this disk', () => {
  async function sample() {
    const root = await temporaryRoot('viewer-disk-usage-');
    roots.push(root);
    await mkdir(path.join(root, 'big', 'inner'), { recursive: true });
    await mkdir(path.join(root, 'empty'));
    await writeFile(path.join(root, 'big', 'inner', 'film.bin'), Buffer.alloc(300_000, 1));
    await writeFile(path.join(root, 'big', 'note.txt'), Buffer.alloc(20_000, 1));
    await writeFile(path.join(root, 'loose.bin'), Buffer.alloc(50_000, 1));
    await link(path.join(root, 'loose.bin'), path.join(root, 'big', 'same.bin'));
    await symlink(path.join(root, 'big'), path.join(root, 'link'));
    return root;
  }

  for (const [name, reader] of [
    ['the native helper', folderUsageReader],
    ['Node', readFolderUsage],
  ] as const)
    it(`adds up what ${name} reads, a hard link once and a link not followed`, async () => {
      const root = await sample();
      const usages = service(reader);
      await usages.measure(root);
      const whole = await finished(usages, root);
      expect(whole).toMatchObject({ partial: false, files: 5, unread: 0, otherDisks: 0 });
      // blocks of 4096: the film 303,104, the note 20,480 and the file with two names 53,248
      expect(whole.bytes).toBe(303_104 + 20_480 + 53_248);
      const inside = await usages.read(path.join(root, 'big', 'inner'));
      expect(inside).toMatchObject({ bytes: 303_104, files: 1, measuredAt: whole.measuredAt });
      expect(sizes(inside)).toEqual({ 'film.bin': 303_104 });
      expect(Object.keys(sizes(whole)).sort()).toEqual(['big', 'empty', 'link', 'loose.bin']);
      expect(sizes(whole).link).toBe(0);
    });
});

describe('a measurement', () => {
  const disk = (): Disk => ({
    '/d': {
      bytes: 10,
      files: 1,
      folders: [
        ['a', 0],
        ['cloud', 1],
        ['mounted', 2],
        ['closed', 0],
      ],
    },
    '/d/a': { bytes: 100, files: 2, folders: [['b', 0]] },
    '/d/a/b': { bytes: 1000, files: 3 },
  });

  it('goes into neither another disk nor what is only in iCloud, and says what it left out', async () => {
    const reader = vi.fn(reading(disk()));
    const usages = service(reader);
    await usages.measure('/d');
    const usage = await finished(usages, '/d');
    expect(usage).toMatchObject({ bytes: 1110, files: 6, notDownloaded: 1, otherDisks: 1 });
    expect(usage.unread).toBe(1);
    expect(usage.items.find((item) => item.name === 'cloud')?.state).toBe('not-downloaded');
    expect(usage.items.find((item) => item.name === 'mounted')?.state).toBe('other-disk');
    const read = reader.mock.calls.map(([folder]) => folder);
    expect(read).not.toContain('/d/cloud');
    expect(read).not.toContain('/d/mounted');
  });

  it('answers for a folder under it without measuring again', async () => {
    const reader = vi.fn(reading(disk()));
    const usages = service(reader);
    await usages.measure('/d');
    await finished(usages, '/d');
    reader.mockClear();
    expect(await usages.measure('/d/a')).toMatchObject({ running: false, bytes: 1100 });
    // the folder's own files are listed, and nothing under it is read
    expect(reader.mock.calls).toEqual([['/d/a', true]]);
  });

  it('puts a folder measured again in the place of what was known, with its own time', async () => {
    const files = disk();
    let time = 1000;
    const usages = service(reading(files), () => time);
    await usages.measure('/d');
    await finished(usages, '/d');
    files['/d/a/b'] = { bytes: 5, files: 1 };
    time = 2000;
    await usages.measure('/d/a', true);
    const again = await finished(usages, '/d/a');
    expect(again).toMatchObject({ bytes: 105, files: 3, measuredAt: 2000 });
    expect(await usages.read('/d/a/b')).toMatchObject({ bytes: 5, measuredAt: 2000 });
    expect(await usages.read('/d')).toMatchObject({ bytes: 115, files: 4, measuredAt: 1000 });
  });

  it('shows a folder made after the last measurement as it is measured', async () => {
    const files = disk();
    const usages = service(reading(files));
    await usages.measure('/d');
    await finished(usages, '/d');
    files['/d/new'] = { bytes: 7, files: 1 };
    expect((await usages.read('/d/new')).measuredAt).toBeUndefined();
    await usages.measure('/d/new');
    expect(await finished(usages, '/d/new')).toMatchObject({ bytes: 7, files: 1 });
    expect((await usages.read('/d')).bytes).toBe(1117);
  });

  it('keeps what it found when stopped, and says it is partial', async () => {
    const held = deferred<void>();
    const inner = reading(disk());
    const usages = service(async (folder, detailed) => {
      if (folder === '/d/a/b') await held.promise;
      return inner(folder, detailed);
    });
    await usages.measure('/d');
    await vi.waitFor(async () => expect((await usages.read('/d')).bytes).toBe(110));
    expect(await usages.read('/d')).toMatchObject({ running: true, partial: true });
    await usages.stop('/d');
    held.resolve();
    expect(await finished(usages, '/d')).toMatchObject({ partial: true, bytes: 110 });
  });

  it('ends when no view asks about it any more', async () => {
    let time = 0;
    const held = deferred<void>();
    const inner = reading(disk());
    const reader = vi.fn<FolderUsageReader>(async (folder, detailed) => {
      if (folder === '/d/a') await held.promise;
      return inner(folder, detailed);
    });
    const usages = service(reader, () => time);
    await usages.measure('/d');
    time = 100_000;
    held.resolve();
    // asking would be watching: the measurement ends first
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await usages.read('/d')).running).toBe(false);
    expect((await usages.read('/d')).partial).toBe(true);
    expect(reader.mock.calls.map(([folder]) => folder)).not.toContain('/d/a/b');
  });

  it('says why a folder cannot be measured', async () => {
    const usages = service(reading({}));
    expect(await usages.measure('/closed')).toMatchObject({
      running: false,
      error: 'Could not read the folder.',
    });
  });
});

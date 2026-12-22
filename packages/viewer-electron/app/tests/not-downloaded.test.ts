import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultSettings } from '@/domain/services';
import { Downloads } from '@/desktop/files/downloads';
import { fileVisibility, noItemFlags } from '@/desktop/files/visibility';
import { fileCoordination } from '@/desktop/files/file-coordination';
import { Resources } from '@/desktop/previews/resources';
import { Thumbnails } from '@/desktop/previews/thumbnails';
import { FileIndex } from '@/desktop/search/index-core';
import { temporaryRoot, trashTemporary } from '@tools/temporary';

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) await trashTemporary(root);
});
/** A folder with one file still in iCloud and one on this Mac. */
async function fixture() {
  const root = await temporaryRoot('viewer-not-downloaded-');
  roots.push(root);
  const folder = path.join(root, 'Folder');
  await mkdir(folder);
  const cloud = path.join(folder, 'cloud.txt');
  const local = path.join(folder, 'local.txt');
  for (const file of [cloud, local]) await writeFile(file, 'needle');
  const absent = new Set([cloud]);
  vi.spyOn(fileVisibility, 'folderFlags').mockImplementation(async (asked) => ({
    hidden: [],
    notDownloaded: asked === folder ? [...absent].map((file) => path.basename(file)) : [],
  }));
  vi.spyOn(fileVisibility, 'fileFlags').mockImplementation(async (file) => ({
    hidden: false,
    notDownloaded: [...absent].some((item) => path.basename(item) === path.basename(file)),
  }));
  return { folder, cloud, local, absent };
}

describe('browsing never downloads a file', () => {
  it('refuses a preview before the coordinated read that would fetch it', async () => {
    const { cloud, local } = await fixture();
    const coordinated = vi.spyOn(fileCoordination, 'run');
    const resources = new Resources();
    await expect(resources.grant(cloud)).rejects.toMatchObject({ code: 'FILE_NOT_DOWNLOADED' });
    expect(coordinated).not.toHaveBeenCalled();
    const granted = await resources.grant(local);
    expect(granted.entry.name).toBe('local.txt');
    resources.release(granted.id);
  });

  it('makes no thumbnail of it', async () => {
    const { cloud } = await fixture();
    const read = vi.fn();
    expect(await new Thumbnails(undefined, { read }).get(cloud, 64)).toBe('');
    expect(read).not.toHaveBeenCalled();
  });

  it.each([0, 100])(
    'finds it by name only until it is here, and keeps text read before it left (limit %i MB)',
    async (indexLimitMB) => {
      const { folder, cloud, absent } = await fixture();
      const extract = vi.fn(async () => 'needle');
      const index = new FileIndex(':memory:', () => {}, extract);
      const names = () =>
        index
          .query({ root: folder, query: 'needle', content: true } as never)
          .entries.map((item) => item.name)
          .sort();
      try {
        const search = { ...defaultSettings(folder).search, contentRoots: [folder], indexLimitMB };
        index.configure(search);
        await index.settled();
        expect(extract.mock.calls).toEqual([[path.join(folder, 'local.txt')]]);
        expect(names()).toEqual(['local.txt']);
        absent.delete(cloud);
        await index.update(cloud);
        expect(names()).toEqual(['cloud.txt', 'local.txt']);
        extract.mockClear();
        absent.add(cloud);
        await index.update(cloud);
        expect(extract).not.toHaveBeenCalled();
        expect(names()).toEqual(['cloud.txt', 'local.txt']);
      } finally {
        await index.close();
      }
    },
  );
});

describe('Download Now', () => {
  const coordination = (run: (file: string, signal?: AbortSignal) => Promise<void>) => ({
    run: vi.fn(async (intents: { path: string }[], work: () => Promise<unknown>, signal) => {
      await run(intents[0]!.path, signal as AbortSignal);
      return work();
    }) as never,
    close: vi.fn(async () => {}),
  });

  it('asks for each file’s contents and is done when all are here', async () => {
    const absent = new Set(['/cloud/a', '/cloud/b']);
    const downloads = new Downloads(
      async () => {},
      coordination(async (file) => void absent.delete(file)),
      {
        ...fileVisibility,
        fileFlags: async (file) => ({ hidden: false, notDownloaded: absent.has(file) }),
      },
    );
    await downloads.download(1, 'x', ['/cloud/a', '/cloud/b']);
    expect(absent.size).toBe(0);
  });

  it('says so when a file is still not here, after the others were fetched', async () => {
    const fetched: string[] = [];
    const downloads = new Downloads(
      async () => {},
      coordination(async (file) => void fetched.push(file)),
      {
        ...fileVisibility,
        fileFlags: async (file) => ({ ...noItemFlags, notDownloaded: file === '/cloud/a' }),
      },
    );
    await expect(downloads.download(1, 'x', ['/cloud/a', '/cloud/b'])).rejects.toThrow(
      '“a” was not downloaded.',
    );
    expect(fetched).toEqual(['/cloud/a', '/cloud/b']);
  });

  it('stops waiting on Cancel, for its own window only', async () => {
    const downloads = new Downloads(
      async () => {},
      coordination(
        (_file, signal) =>
          new Promise((_resolve, reject) => {
            signal!.addEventListener('abort', () => reject(signal!.reason as Error));
          }),
      ),
    );
    const work = downloads.download(1, 'x', ['/cloud/a']);
    const settled = vi.fn();
    void work.catch(settled);
    downloads.cancel(2, 'x');
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();
    downloads.cancel(1, 'x');
    await expect(work).rejects.toThrow('Viewer stopped waiting for the download.');
  });
});

import { expect, it, vi } from 'vitest';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { FileEntry, SearchBatch } from '@/domain/contracts';
import type { CompletionSources } from '@/renderer/command-line/complete';
import { defaultSettings } from '@/domain/services';
import { fileVisibility, noFolderFlags } from '@/desktop/files/visibility';
import { Search } from '@/desktop/search/search';
import { FileIndex } from '@/desktop/search/index-core';
import { HiddenPaths } from '@/desktop/files/hidden-paths';
import { lineCompletions } from '@/renderer/command-line/complete';
import { temporaryRoot } from '@tools/temporary';

it('shares folder flags across an index event batch and reads them anew for the next batch', async () => {
  const root = await temporaryRoot('viewer-hidden-index-batch-');
  const files = Array.from({ length: 8 }, (_, index) => path.join(root, `File ${index}.txt`));
  for (const file of files) await writeFile(file, 'fixture', { flag: 'wx' });
  const flags = vi.spyOn(fileVisibility, 'folderFlags').mockResolvedValue({
    hidden: ['File 0.txt'],
    notDownloaded: [],
  });
  const single = vi.spyOn(fileVisibility, 'fileFlags').mockResolvedValue({
    hidden: true,
    notDownloaded: false,
  });
  const index = new FileIndex(':memory:');
  try {
    index.configure(defaultSettings(root).search);
    await index.settled();
    flags.mockClear();
    const visibility = new HiddenPaths();
    for (const file of files) await index.update(file, false, visibility);
    expect(flags).toHaveBeenCalledExactlyOnceWith(root);
    expect(index.query({ root, query: 'File', showHidden: false }).entries).toHaveLength(7);
    await index.update(files[0]!);
    expect(flags).toHaveBeenCalledTimes(1);
    expect(single).toHaveBeenCalledExactlyOnceWith(files[0]);
    expect(index.query({ root, query: 'File', showHidden: false }).entries).toHaveLength(7);
  } finally {
    await index.close();
    flags.mockRestore();
    single.mockRestore();
  }
});

it('uses the same hidden ancestry in walks, Spotlight hits and the index', async () => {
  const root = await temporaryRoot('viewer-hidden-search-');
  const names = [
    'Visible/needle.txt',
    'Flagged/Child/needle.txt',
    '.Dot/needle.txt',
    'needle flagged.txt',
  ];
  const files = names.map((name) => path.join(root, name));
  for (const file of files) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, 'fixture', { flag: 'wx' });
  }
  const flags = vi
    .spyOn(fileVisibility, 'folderFlags')
    .mockImplementation(async (folder) =>
      folder === root
        ? { hidden: ['Flagged', 'needle flagged.txt'], notDownloaded: [] }
        : noFolderFlags,
    );
  const single = vi.spyOn(fileVisibility, 'fileFlags');
  const index = new FileIndex(':memory:');
  const searches: Search[] = [];
  try {
    index.configure(defaultSettings(root).search);
    await index.settled();
    for (const showHidden of [false, true]) {
      for (const query of ['needle', 'needle is:hidden']) {
        const expected = files
          .filter(
            (file, position) =>
              (showHidden || position === 0) && (!query.includes('is:hidden') || position !== 0),
          )
          .sort();
        const indexed = index.query({ root, query, showHidden }).entries;
        expect(indexed.map((item) => item.path).sort()).toEqual(expected);
        for (const spotlight of [null, async () => files]) {
          const batches: SearchBatch[] = [];
          const search = new Search((batch) => batches.push(batch), spotlight);
          searches.push(search);
          search.start({ id: 'visibility', root, query, showHidden });
          await vi.waitFor(() => expect(batches.at(-1)?.done).toBe(true));
          const entries = batches.flatMap((batch) => batch.entries);
          expect(entries.map((item) => item.path).sort()).toEqual(expected);
          expect(
            entries.filter((item) => item.path !== files[0]).every((item) => item.hidden),
          ).toBe(true);
        }
      }
    }
    for (const searchRoot of [path.join(root, 'Flagged'), path.join(root, 'Flagged', 'Child')]) {
      expect(
        index
          .query({ root: searchRoot, query: 'needle', showHidden: false })
          .entries.map((item) => item.path),
      ).toEqual([files[1]]);
      const batches: SearchBatch[] = [];
      const search = new Search(
        (batch) => batches.push(batch),
        async () => files,
      );
      searches.push(search);
      search.start({ id: 'inside', root: searchRoot, query: 'needle', showHidden: false });
      await vi.waitFor(() => expect(batches.at(-1)?.done).toBe(true));
      expect(batches.flatMap((batch) => batch.entries.map((item) => item.path))).toEqual([
        files[1],
      ]);
    }
    expect(single).not.toHaveBeenCalled();
  } finally {
    for (const search of searches) await search.close();
    await index.close();
    flags.mockRestore();
    single.mockRestore();
  }
});

it('completes flag-hidden system folders while keeping the existing dot-name rule', () => {
  const folder = (name: string, parent: string): FileEntry => ({
    name,
    parent,
    path: path.join(parent, name),
    directory: true,
    hidden: true,
    kind: 'directory',
    identity: '1:' + name,
    extension: '',
    mime: 'application/octet-stream',
    size: 0,
    created: 0,
    modified: 0,
  });
  const sources: CompletionSources = {
    commands: [],
    family: () => [],
    workspaces: [],
    value: () => undefined,
    places: { home: '/fixtures/Home', folder: '/' },
    listing: {
      directory: '/',
      entries: ['usr', 'tmp', 'Volumes', '.hidden'].map((name) => folder(name, '/')),
    },
  };
  for (const [text, expected] of [
    [':cd /u', ':cd /usr/'],
    [':cd /t', ':cd /tmp/'],
    [':cd /V', ':cd /Volumes/'],
  ])
    expect(lineCompletions(text!, sources).completions.map((item) => item.insert)).toContain(
      expected,
    );
  expect(lineCompletions(':cd /', sources).completions.map((item) => item.label)).not.toContain(
    '.hidden/',
  );
  sources.listing = { directory: '/fixtures/Home', entries: [folder('Library', '/fixtures/Home')] };
  expect(lineCompletions(':cd ~/Li', sources).completions.map((item) => item.insert)).toEqual([
    ':cd ~/Library/',
  ]);
});

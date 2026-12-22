/**
 * Finder tags in folder views: how a stored tag is read, what an item's dots say, and what a
 * color in the file menu does to an item's tags. The tags stay Finder's own.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { symlink, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import {
  allTagged,
  colorTagID,
  colorTags,
  finderTag,
  finderTags,
  shownTagLimit,
  tagColors,
  tagsLabel,
  tagsWith,
} from '@/domain/files/information';
import type { FileTag } from '@/domain/files/information';
import type { SearchBatch } from '@/domain/contracts';
import type { FolderTags } from '@/desktop/files/folder-tags';
import { Search } from '@/desktop/search/search';
import { FileInformationService } from '@/desktop/files/file-information';
import { list } from '@/desktop/files/filesystem';
import { createFolderTags, itemTagger } from '@/desktop/files/folder-tags';
import { temporaryRoot, trashTemporary } from '@tools/temporary';

const red: FileTag = { name: 'Red', color: 6 };
const blue: FileTag = { name: 'Blue', color: 4 };
const plain: FileTag = { name: 'Field work', color: 0 };

describe('a tag as Finder stores it', () => {
  it('is a name, or a name and a color number on a second line', () => {
    expect(finderTag('Red\n6')).toEqual(red);
    expect(finderTag('Field work')).toEqual(plain);
    expect(finderTag('Field work\n0')).toEqual(plain);
    expect(finderTag('Gray\n1')).toEqual({ name: 'Gray', color: 1 });
    expect(finderTag('Orange\n7')).toEqual({ name: 'Orange', color: 7 });
  });

  it('keeps a second line that is no color as part of the name', () => {
    expect(finderTag('2026\n8')).toEqual({ name: '2026\n8', color: 0 });
    expect(finderTag('Notes\n12')).toEqual({ name: 'Notes\n12', color: 0 });
    expect(finderTag('Notes\nred')).toEqual({ name: 'Notes\nred', color: 0 });
    // the last line break is the one before the color
    expect(finderTag('Two\nlines\n3')).toEqual({ name: 'Two\nlines', color: 3 });
  });

  it('is nothing for text that names no tag', () => {
    expect(finderTag('')).toBeUndefined();
    expect(finderTag('   ')).toBeUndefined();
    expect(finderTag('\n6')).toBeUndefined();
    expect(finderTag('x'.repeat(513))).toBeUndefined();
    expect(finderTag('x'.repeat(512))?.name).toHaveLength(512);
  });

  it('reads an item’s tags in order, once a name, 64 at most', () => {
    expect(finderTags(['Red\n6', 'Field work', '', 'Red\n2', 'Blue\n4'])).toEqual([
      red,
      plain,
      blue,
    ]);
    expect(finderTags([])).toEqual([]);
    const many = Array.from({ length: 80 }, (_, index) => `Tag ${index}`);
    expect(finderTags(many)).toHaveLength(64);
  });
});

describe('what an item’s dots say', () => {
  it('names every tag, however many dots show', () => {
    expect(tagsLabel([red])).toBe('Tag: Red');
    expect(tagsLabel([red, plain, blue, { name: 'Later', color: 5 }])).toBe(
      'Tags: Red, Field work, Blue, Later',
    );
    expect(shownTagLimit).toBe(3);
  });
});

describe('a color in the file menu', () => {
  it('is one of Finder’s seven, in its menu’s order, each with a command', () => {
    expect(colorTags.map((tag) => tag.name)).toEqual([
      'Red',
      'Orange',
      'Yellow',
      'Green',
      'Blue',
      'Purple',
      'Gray',
    ]);
    for (const tag of colorTags) expect(tagColors[tag.color]).toBe(tag.name);
    expect(colorTags.map(colorTagID)).toEqual([
      'tag-red',
      'tag-orange',
      'tag-yellow',
      'tag-green',
      'tag-blue',
      'tag-purple',
      'tag-gray',
    ]);
  });

  it('is on when every selected item carries its tag, whatever the tag’s color there', () => {
    expect(allTagged([{ tags: [red] }, { tags: [blue, red] }], red)).toBe(true);
    expect(allTagged([{ tags: [red] }, { tags: [blue] }], red)).toBe(false);
    expect(allTagged([{ tags: [red] }, {}], red)).toBe(false);
    expect(allTagged([], red)).toBe(false);
    // a tag named Red that someone gave another color is still that tag
    expect(allTagged([{ tags: [{ name: 'Red', color: 2 }] }], red)).toBe(true);
    // the same name in another Unicode form
    expect(
      allTagged([{ tags: [{ name: 'Cafe\u0301', color: 0 }] }], { name: 'Café', color: 0 }),
    ).toBe(true);
  });

  it('adds its tag last and leaves the others in order', () => {
    expect(tagsWith([blue, plain], red, true)).toEqual([blue, plain, red]);
    expect(tagsWith([], red, true)).toEqual([red]);
  });

  it('keeps a tag already there in its place, with the color asked for', () => {
    expect(tagsWith([red, blue], red, true)).toEqual([red, blue]);
    expect(tagsWith([{ name: 'Red', color: 2 }, blue], red, true)).toEqual([red, blue]);
  });

  it('removes its tag and nothing else', () => {
    expect(tagsWith([blue, red, plain], red, false)).toEqual([blue, plain]);
    expect(tagsWith([blue], red, false)).toEqual([blue]);
    const tags = [blue, red];
    tagsWith(tags, red, false);
    expect(tags).toEqual([blue, red]);
  });
});

describe('the tags of a folder’s items', () => {
  it('are read by item name from what the helper returns', async () => {
    const tags = createFolderTags(() => ({
      folderTags: async (folder) =>
        folder === '/folder'
          ? [
              ['a.txt', 'Red\n6', 'Field work'],
              ['b.txt', 'Blue\n4'],
              // nothing to show: no name, no tags, or tags that name nothing
              ['c.txt'],
              ['', 'Red\n6'],
              ['d.txt', '', '\n3'],
            ]
          : [],
    }));
    const read = await tags.read('/folder');
    expect([...read]).toEqual([
      ['a.txt', [red, plain]],
      ['b.txt', [blue]],
    ]);
    expect((await tags.read('/elsewhere')).size).toBe(0);
  });

  it('are none, not a failure, when the helper fails or was built before it read tags', async () => {
    const failing = createFolderTags(() => ({
      folderTags: async () => {
        throw new Error('The folder went away.');
      },
    }));
    expect((await failing.read('/folder')).size).toBe(0);
    expect((await createFolderTags(() => ({})).read('/folder')).size).toBe(0);
    const missing = createFolderTags(() => {
      throw new Error('This file service requires macOS.');
    });
    expect((await missing.read('/folder')).size).toBe(0);
  });
});

describe('items found in many folders', () => {
  const tags = {
    read: vi.fn(async (folder: string) => new Map(folder === '/a' ? [['one.txt', [red]]] : [])),
  };

  it('get their own folder’s tags, reading each folder once', async () => {
    const tagger = itemTagger(tags);
    const items: { name: string; parent: string; tags?: FileTag[] }[] = [
      { name: 'one.txt', parent: '/a' },
      { name: 'two.txt', parent: '/a' },
      { name: 'one.txt', parent: '/b' },
    ];
    await Promise.all(items.map(tagger));
    expect(items.map((item) => item.tags)).toEqual([[red], undefined, undefined]);
    expect(tags.read.mock.calls).toEqual([['/a'], ['/b']]);
  });

  it('show them in a search a person makes, and in none that asks for no tags', async () => {
    const root = await temporaryRoot('viewer-tags-search-');
    await mkdir(path.join(root, 'inner'));
    await writeFile(path.join(root, 'inner', 'match.txt'), '');
    const found = async (reader: FolderTags | null) => {
      const batches: SearchBatch[] = [];
      const search = new Search(
        (batch) => batches.push(batch),
        null,
        undefined,
        undefined,
        undefined,
        undefined,
        reader,
      );
      search.start({ id: 'tags', root, query: 'match', showHidden: false });
      await vi.waitFor(() => expect(batches.at(-1)?.done).toBe(true));
      await search.close();
      return batches.flatMap((batch) => batch.entries).map((item) => item.tags);
    };
    expect(await found({ read: async () => new Map([['match.txt', [blue]]]) })).toEqual([[blue]]);
    expect(await found(null)).toEqual([undefined]);
  });
});

describe.skipIf(process.platform !== 'darwin')('a folder listing on this Mac', () => {
  const roots: string[] = [];
  afterEach(async () => {
    for (const root of roots.splice(0)) await trashTemporary(root);
  });

  it('carries the tags Finder would show, and none where there are none', async () => {
    const root = await temporaryRoot('viewer-tags-');
    roots.push(root);
    const service = new FileInformationService(
      async () => {},
      () => {},
    );
    const tag = async (name: string, tags: FileTag[]) => {
      const file = path.join(root, name);
      const information = await service.get(file);
      await service.update(file, information.revision, { tags });
    };
    await writeFile(path.join(root, 'plain.txt'), 'plain');
    await writeFile(path.join(root, 'red.txt'), 'red');
    await writeFile(path.join(root, 'several ș 日本語.txt'), 'several');
    await mkdir(path.join(root, 'Folder'));
    await tag('red.txt', [red]);
    await tag('several ș 日本語.txt', [blue, plain, { name: 'Orange', color: 7 }]);
    await tag('Folder', [{ name: 'Green', color: 2 }]);
    // a link shows its own tags, which it has none of, not its target's
    await symlink(path.join(root, 'red.txt'), path.join(root, 'link to red.txt'));

    const listing = await list(root);
    const tags = Object.fromEntries(listing.entries.map((entry) => [entry.name, entry.tags]));
    expect(tags).toEqual({
      'plain.txt': undefined,
      'red.txt': [red],
      'several ș 日本語.txt': [blue, plain, { name: 'Orange', color: 7 }],
      Folder: [{ name: 'Green', color: 2 }],
      'link to red.txt': undefined,
    });
    expect('tags' in listing.entries.find((entry) => entry.name === 'plain.txt')!).toBe(false);

    // removed in Finder's own storage: the next listing shows none
    await tag('red.txt', []);
    const after = await list(root);
    expect(after.entries.find((entry) => entry.name === 'red.txt')?.tags).toBeUndefined();
    await service.close();
  });

  it('lists a folder as before when its tags cannot be read', async () => {
    const root = await temporaryRoot('viewer-tags-');
    roots.push(root);
    await writeFile(path.join(root, 'a.txt'), 'a');
    const listing = await list(root, undefined, {
      read: async () => new Map([['missing.txt', [red]]]),
    });
    expect(listing.entries.map((entry) => [entry.name, entry.tags])).toEqual([
      ['a.txt', undefined],
    ]);
  });
});

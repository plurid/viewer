import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileEntry, SearchBatch } from '@/domain/contracts';
import { defaultSettings } from '@/domain/services';
import { GitIgnores } from '@/desktop/search/git-ignores';
import { FileIndex } from '@/desktop/search/index-core';
import { Search } from '@/desktop/search/search';
import { temporaryRoot, trashTemporary } from '@tools/temporary';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await trashTemporary(root);
});

const files: Record<string, string> = {
  '.gitignore': '# built\ndist/\n*.log\n!keep.log\n/only-top.txt\n',
  'needle.txt': '',
  'needle.log': '',
  'keep.log': 'needle',
  'only-top.txt': '',
  'dist/needle.js': '',
  'dist/deep/needle.map': '',
  'src/needle.ts': '',
  'src/only-top.txt': '',
  'src/.gitignore': 'generated\n!needle.log\n',
  'src/needle.log': '',
  'src/generated/needle.ts': '',
  'private/needle.md': '',
};
/** A real repository, so that Git itself can say what it ignores. */
async function repository() {
  const root = await temporaryRoot('viewer-git-ignores-');
  roots.push(root);
  const folder = path.join(root, 'Project');
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(folder, name)), { recursive: true });
    await writeFile(path.join(folder, name), text);
  }
  execFileSync('/usr/bin/git', ['init', '--quiet', folder]);
  await writeFile(path.join(folder, '.git', 'info', 'exclude'), 'private\n');
  return { root, folder };
}
/** Git's own answer for each file. */
function gitIgnored(folder: string, names: readonly string[]): string[] {
  try {
    return execFileSync('/usr/bin/git', ['-C', folder, 'check-ignore', '--stdin'], {
      input: names.join('\n'),
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
    })
      .split('\n')
      .filter(Boolean)
      .sort();
  } catch {
    return [];
  }
}

describe('what Git ignores', () => {
  it('is what Git says, for every file of a repository', async () => {
    const { folder } = await repository();
    const ignores = new GitIgnores('/nowhere');
    const names = Object.keys(files);
    const found: string[] = [];
    for (const name of names)
      if (await ignores.ignoredRoot(path.join(folder, name), false)) found.push(name);
    expect(found.sort()).toEqual(gitIgnored(folder, names));
    expect(found).toHaveLength(6);
    // the folder that is ignored, not the file asked about
    expect(await ignores.ignoredRoot(path.join(folder, 'dist/deep/needle.map'), false)).toBe(
      path.join(folder, 'dist'),
    );
  });

  it('is nothing outside a repository, and nothing by a repository at the home folder', async () => {
    const { root, folder } = await repository();
    await writeFile(path.join(root, '.gitignore'), '*\n');
    const file = path.join(folder, 'needle.log');
    expect(await new GitIgnores(folder).ignoredRoot(file, false)).toBeUndefined();
    expect(await new GitIgnores('/nowhere').ignoredRoot(path.join(root, 'x'), false)).toBe(
      undefined,
    );
  });

  it('reads a repository inside another by its own rules', async () => {
    const { folder } = await repository();
    const inner = path.join(folder, 'dist', 'inner');
    await mkdir(inner);
    execFileSync('/usr/bin/git', ['init', '--quiet', inner]);
    await writeFile(path.join(inner, 'needle.log'), '');
    const ignores = new GitIgnores('/nowhere');
    expect(await ignores.ignoredRoot(path.join(inner, 'needle.log'), false)).toBeUndefined();
  });
});

const expected = ['needle.txt', 'src/needle.log', 'src/needle.ts'];
const inDist = ['dist/deep/needle.map', 'dist/needle.js'];

describe('a search', () => {
  const walk = async (root: string, folder: string, includeIgnored: boolean) => {
    const found: FileEntry[] = [];
    await new Promise<void>((resolve) => {
      const search = new Search(
        (batch: SearchBatch) => {
          found.push(...batch.entries);
          if (batch.done) resolve();
        },
        null,
        undefined,
        undefined,
        () => ['.git'],
        () => includeIgnored,
      );
      search.start({ id: 'x', root, query: 'needle', showHidden: true });
    });
    return found.map((item) => path.relative(folder, item.path)).sort();
  };

  it('leaves ignored files out, unless asked for or started inside their folder', async () => {
    const { folder } = await repository();
    expect(await walk(folder, folder, false)).toEqual(expected);
    expect(await walk(path.join(folder, 'dist'), folder, false)).toEqual(inDist);
    expect(await walk(folder, folder, true)).toHaveLength(8);
  });

  it('by the index agrees, keeps no text of them, and follows a changed .gitignore', async () => {
    const { folder } = await repository();
    const extract = vi.fn(async (_file: string) => 'words');
    const index = new FileIndex(':memory:', () => {}, extract);
    const names = (root: string) =>
      index
        .query({ root, query: 'needle', showHidden: true })
        .entries.map((item) => path.relative(folder, item.path))
        .sort();
    const search = {
      ...defaultSettings('/nowhere').search,
      roots: [folder],
      contentRoots: [folder],
      exclusions: ['.git'],
    };
    try {
      index.configure(search);
      await index.settled();
      expect(names(folder)).toEqual(expected);
      expect(names(path.join(folder, 'dist'))).toEqual(inDist);
      expect(names(path.join(folder, 'dist', 'deep'))).toEqual(['dist/deep/needle.map']);
      expect(extract.mock.calls.some(([file]) => file.includes('/dist/'))).toBe(false);
      // what a result carries stays what it was
      expect(index.query({ root: folder, query: 'needle.txt' }).entries[0]).not.toHaveProperty(
        'ignoredRoot',
      );
      await writeFile(path.join(folder, '.gitignore'), 'needle.txt\n');
      await index.update(path.join(folder, '.gitignore'));
      expect(names(folder)).toEqual(
        ['dist/deep/needle.map', 'dist/needle.js', 'needle.log', 'src/needle.log'].concat(
          'src/needle.ts',
        ),
      );
      index.configure({ ...search, includeIgnored: true });
      await index.settled();
      expect(names(folder)).toHaveLength(8);
    } finally {
      await index.close();
    }
  });
});

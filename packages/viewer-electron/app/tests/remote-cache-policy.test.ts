/**
 * The cache of server file copies removes files in one way only (AGENTS.md, 2026-12-21):
 * `unlinkCopy` in `src/desktop/remote/cache.ts` calls `unlinkCacheCopy` in the removal module, and
 * nothing else does. No file of the server code, desktop or renderer, unlinks or removes anything
 * itself, and `unlinkCacheCopy` keeps every check it makes before its one unlink.
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const app = path.resolve(__dirname, '..');
const folders = ['src/desktop/remote', 'src/renderer/remote'];
const cache = 'src/desktop/remote/cache.ts';
const removal = 'src/desktop/operations/removal.ts';

/** Calls and commands that remove a file or folder, in any form the code could take. */
const removals = [
  /\bunlink(?:Sync)?\s*\(/,
  /\brm(?:Sync)?\s*\(/,
  /\brmdir(?:Sync)?\s*\(/,
  /\brimraf\b/,
  /\btrashItem\b/,
  /['"`](?:\/bin\/)?rm['"`]/,
  /\/bin\/rm\b/,
  /\brecursive\s*:\s*true/,
  /\bforce\s*:\s*true/,
  /\bfs\.(?:promises\.)?(?:unlink|rm|rmdir)\b/,
  /\bunlink\b\s*[,}]/,
  // the removal module's own functions, other than the cache's
  /\b(?:removePrivateFile|removePrivateData|removeEmptyDirectory|removeSocketDirectory|unlinkVerified|discardOwnTemporaryFile)\b/,
];

async function sources(folder: string): Promise<string[]> {
  const found: string[] = [];
  for (const item of await readdir(path.join(app, folder), { withFileTypes: true })) {
    const relative = path.join(folder, item.name);
    if (item.isDirectory()) found.push(...(await sources(relative)));
    else if (/\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/.test(item.name)) found.push(relative);
  }
  return found;
}

/** The text of the exported function `name` in `text`, from its signature to its closing brace. */
function functionText(text: string, name: string): string {
  const start = text.indexOf(`export async function ${name}(`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  const end = text.indexOf('\n}\n', start);
  return text.slice(start, end + 2);
}

describe('removal in the server code', () => {
  it('happens nowhere in it but through the cache’s one call', async () => {
    const files = (await Promise.all(folders.map(sources))).flat();
    expect(files).toContain(cache);
    const offending: string[] = [];
    for (const file of files) {
      let text = await readFile(path.join(app, file), 'utf8');
      // the one removal that was there before the cache: a connection's empty socket folder,
      // through the removal module (`removeSocketDirectory`, which refuses a folder with anything in it)
      if (file === 'src/desktop/remote/socket-folder.ts') {
        expect(text.match(/\bremoveSocketDirectory\b/g)).toHaveLength(2);
        text = text.replace(/\bremoveSocketDirectory\b/g, '');
      }
      // a search of a folder's subfolders is `recursive: true` as well: the request's own word
      if (file === 'src/renderer/remote/ServerFolder.tsx') {
        expect(text.match(/\brecursive\s*:\s*true/g)).toHaveLength(1);
        expect(text).toContain('request={{ query, root: address, showHidden, recursive: true }}');
        text = text.replace('showHidden, recursive: true', 'showHidden');
      }
      for (const pattern of removals)
        if (pattern.test(text)) offending.push(`${file}: ${pattern.source}`);
    }
    expect(offending).toEqual([]);
  });

  it('calls `unlinkCacheCopy` once, in `unlinkCopy`, and from nowhere else in the app', async () => {
    const text = await readFile(path.join(app, cache), 'utf8');
    const own = functionText(text, 'unlinkCopy');
    expect(own.match(/\bunlinkCacheCopy\(/g)).toEqual(['unlinkCacheCopy(']);
    expect(text.replace(own, '').match(/\bunlinkCacheCopy\(/g)).toBeNull();
    // no shell and no child process in the cache
    expect(text).not.toMatch(/child_process|\bexec(?:File)?(?:Sync)?\s*\(|\bspawn\s*\(/);
    const callers: string[] = [];
    for (const file of await sources('src')) {
      if (file === cache || file === removal) continue;
      if (/\bunlinkCacheCopy\b/.test(await readFile(path.join(app, file), 'utf8')))
        callers.push(file);
    }
    expect(callers).toEqual([]);
  });

  it('keeps every check before its one unlink', async () => {
    const own = functionText(await readFile(path.join(app, removal), 'utf8'), 'unlinkCacheCopy');
    expect(own.match(/\bunlink\s*\(/g)).toEqual(['unlink(']);
    expect(own).not.toMatch(/\brm\s*\(|\brmdir\s*\(|recursive|force/);
    const before = own.slice(0, own.indexOf('await unlink('));
    for (const check of [
      // a copy's own name, and nothing that leaves the folder
      'path.basename(name) !== name',
      '!isCopyName(name)',
      // the folder is the cache's: a real folder of this account's, open to no one else
      'await itemStat(folder, { bigint: true })',
      'directory.isSymbolicLink()',
      '!directory.isDirectory()',
      'directory.uid !== uid',
      '(directory.mode & 0o777n) !== 0o700n',
      'path.dirname(file) !== folder',
      // looked at again, without following a link
      'await itemStat(file, { bigint: true })',
      'info.isSymbolicLink()',
      '!info.isFile()',
      // this account's
      'info.uid !== uid',
      // the very file the cache created, for a copy of this session
      'itemIdentity(info) !== recorded',
      // the removal guard: no agent, and nothing under a test that preserves its files
      'assertDirectRemovalAllowed(file)',
    ])
      expect(before, check).toContain(check);
    // `itemStat` is `lstat`: it never follows a link
    expect(await readFile(path.join(app, removal), 'utf8')).toMatch(
      /import \{ lstat as itemStat, [^}]*\} from 'node:fs\/promises';/,
    );
  });
});

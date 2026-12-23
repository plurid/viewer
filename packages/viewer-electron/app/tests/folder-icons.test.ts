import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { list } from '@/desktop/files/filesystem';
import { createFileVisibility } from '@/desktop/files/visibility';
import { macFiles } from '@/desktop/native/macos-files';
import { temporaryRoot, trashTemporary } from '@tools/temporary';

const run = promisify(execFile);
/** Finder information whose flags, at byte 8, are `flags`. */
const finder = (flags: number) =>
  '0'.repeat(16) + flags.toString(16).padStart(4, '0') + '0'.repeat(44);

let root: string;
beforeEach(async () => {
  root = await temporaryRoot('viewer-folder-icons-');
});
afterEach(() => trashTemporary(root));

const mark = (name: string, flags: number) =>
  run('/usr/bin/xattr', ['-wx', 'com.apple.FinderInfo', finder(flags), path.join(root, name)]);

describe.runIf(process.platform === 'darwin')('a folder given an icon in Finder', () => {
  it('is marked in its parent’s listing, and nothing else is', async () => {
    for (const name of ['Trips', 'Plain', 'Labeled']) await mkdir(path.join(root, name));
    await writeFile(path.join(root, 'note.txt'), 'note');
    await mark('Trips', 0x0400);
    await mark('Labeled', 0x000c);
    await mark('note.txt', 0x0400);
    const { entries } = await list(root);
    expect(entries.filter((entry) => entry.customIcon).map(({ name }) => name)).toEqual(['Trips']);
  });

  it('keeps the hidden mark beside it, and shows without it from an older helper', async () => {
    await mkdir(path.join(root, 'Trips'));
    await mark('Trips', 0x0400);
    await run('/usr/bin/chflags', ['hidden', path.join(root, 'Trips')]);
    const [marked] = (await list(root)).entries;
    expect(marked).toMatchObject({ hidden: true, customIcon: true });
    const older = createFileVisibility(() => ({
      folderFlags: async (folder) => {
        const { hidden, notDownloaded } = await macFiles().folderFlags!(folder);
        return { hidden, notDownloaded };
      },
    }));
    expect((await list(root, older)).entries[0]).not.toHaveProperty('customIcon');
  });
});

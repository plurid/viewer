import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { appendFile, chmod, mkdir, readFile, rename, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { temporaryRoot } from '@tools/temporary';
import {
  finishTestRun,
  keptDays,
  recordFolder,
  removeExpired,
  startTestRun,
} from '@tools/test-cleanup';

/** The system's temporary folder of these tests: a folder of the run's own. */
let parent: string;
const said: string[] = [];
beforeEach(async () => {
  parent = realpathSync.native(await temporaryRoot('viewer-cleanup-parent-'));
  vi.stubEnv('TMPDIR', parent);
  vi.stubEnv('VIEWER_TEST_RUN', undefined);
  vi.stubEnv('VIEWER_TEST_KEEP', undefined);
  said.length = 0;
  vi.spyOn(console, 'log').mockImplementation((text: string) => void said.push(text));
  vi.spyOn(console, 'warn').mockImplementation((text: string) => void said.push(text));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const ledger = () => path.join(parent, 'viewer-test-folders.jsonl');
let count = 0;
/** A folder as a run makes it, with a file in it. */
async function made(name = 'viewer-sample'): Promise<string> {
  const folder = path.join(parent, `${name}-${String(++count).padStart(6, 'a')}`);
  await mkdir(folder);
  await writeFile(path.join(folder, 'Notes.txt'), 'generated');
  return folder;
}

describe('the folders of a test run', () => {
  it('go when it passed, with everything in them', async () => {
    const run = startTestRun();
    const folder = await made();
    await mkdir(path.join(folder, 'closed', 'deeper'), { recursive: true });
    await chmod(path.join(folder, 'closed'), 0);
    expect(recordFolder(folder)).toBe(true);
    await finishTestRun(run, true);
    expect(existsSync(folder)).toBe(false);
    expect(said).toEqual(['Removed 1 temporary test folder.']);
  });

  it('stay when it failed, until they are old enough', async () => {
    const run = startTestRun();
    const folder = await made();
    recordFolder(folder);
    await finishTestRun(run, false);
    expect(existsSync(folder)).toBe(true);
    expect(said.join()).toContain(folder);
    const day = 24 * 60 * 60 * 1000;
    await removeExpired(Date.now() + (keptDays - 1) * day);
    expect(existsSync(folder)).toBe(true);
    await removeExpired(Date.now() + (keptDays + 1) * day);
    expect(existsSync(folder)).toBe(false);
  });

  it('stay when the run asks to keep them, and are no other run’s to remove', async () => {
    vi.stubEnv('VIEWER_TEST_KEEP', '1');
    const kept = startTestRun();
    const asked = await made();
    expect(recordFolder(asked)).toBe(false);
    await finishTestRun(kept, true);
    vi.stubEnv('VIEWER_TEST_KEEP', undefined);
    startTestRun();
    const other = await made();
    recordFolder(other);
    await finishTestRun(startTestRun(), true);
    expect([asked, other].every(existsSync)).toBe(true);
  });
});

describe('what a passed run leaves alone', () => {
  it('a folder nothing recorded, whatever its name', async () => {
    const run = startTestRun();
    const folder = await made();
    await finishTestRun(run, true);
    expect(existsSync(folder)).toBe(true);
  });

  it('what a link in the folder points to', async () => {
    const run = startTestRun();
    const outside = path.join(parent, 'Documents');
    await mkdir(outside);
    await writeFile(path.join(outside, 'Thesis.txt'), 'mine');
    const folder = await made();
    await symlink(outside, path.join(folder, 'linked folder'));
    await symlink(path.join(outside, 'Thesis.txt'), path.join(folder, 'linked file'));
    recordFolder(folder);
    await finishTestRun(run, true);
    expect(existsSync(folder)).toBe(false);
    expect(await readFile(path.join(outside, 'Thesis.txt'), 'utf8')).toBe('mine');
  });

  it('another folder, or a link, that took the place of the one it made', async () => {
    const run = startTestRun();
    const replaced = await made();
    const linked = await made();
    recordFolder(replaced);
    recordFolder(linked);
    await rename(replaced, path.join(parent, 'moved'));
    await mkdir(replaced);
    await writeFile(path.join(replaced, 'Mine.txt'), 'mine');
    await rename(linked, path.join(parent, 'moved too'));
    await symlink(path.join(parent, 'moved too'), linked);
    await finishTestRun(run, true);
    expect(existsSync(path.join(replaced, 'Mine.txt'))).toBe(true);
    expect(existsSync(path.join(parent, 'moved too', 'Notes.txt'))).toBe(true);
    expect(said.join()).toContain('not the folder the run made');
  });

  it('a folder somewhere else, or with another name, even when the record names it', async () => {
    const run = startTestRun();
    const folder = await made();
    recordFolder(folder);
    const line = (await readFile(ledger(), 'utf8')).trim();
    const elsewhere = path.join(parent, 'Documents', 'viewer-mine-abcdef');
    const named = path.join(parent, 'Pictures');
    await mkdir(elsewhere, { recursive: true });
    await mkdir(named);
    for (const target of [elsewhere, named, parent, '/', folder + '/../Pictures'])
      await appendFile(ledger(), JSON.stringify({ ...JSON.parse(line), path: target }) + '\n');
    await finishTestRun(run, true);
    expect([elsewhere, named, parent].every(existsSync)).toBe(true);
  });

  it('everything, when others can write to the record', async () => {
    const run = startTestRun();
    const folder = await made();
    recordFolder(folder);
    await chmod(ledger(), 0o666);
    await finishTestRun(run, true);
    expect(existsSync(folder)).toBe(true);
  });

  it('a folder a running program was started with', async () => {
    const run = startTestRun();
    const folder = await made('viewer-in-use');
    recordFolder(folder);
    const program = spawn('/bin/sh', ['-c', 'read line', folder]);
    try {
      await finishTestRun(run, true);
      expect(existsSync(folder)).toBe(true);
      expect(said.join()).toContain('a running program uses it');
    } finally {
      program.kill();
    }
  });
});

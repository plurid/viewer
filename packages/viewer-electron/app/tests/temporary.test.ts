import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  keptManifest,
  adoptRetainedNativeFixture,
  assertOwnedFixtureDirectory,
  ownedDirectory,
  temporaryRoot,
  trashFixtureEntry,
  trashTemporary,
} from '@tools/temporary';
import { recordFolder } from '@tools/test-cleanup';
import { removalBlocked } from './support/preservation';

describe('owned test folders', () => {
  it('removes scenario entries inside an owned directory that temporaryRoot did not create', async () => {
    // Like an app container profile, this folder is created by the run but not by temporaryRoot.
    const directory = await ownedDirectory(
      path.join(os.tmpdir(), 'viewer-owned-' + crypto.randomUUID().slice(0, 6)),
    );
    const entry = path.join(directory, 'entry');
    await mkdir(entry);
    await writeFile(path.join(entry, 'generated.txt'), 'Generated fixture.');
    if (removalBlocked('owned fixture-entry Trash', [entry])) {
      await expect(trashFixtureEntry(entry)).rejects.toMatchObject({
        code: 'TEST_REMOVAL_BLOCKED',
      });
      expect(readFileSync(path.join(entry, 'generated.txt'), 'utf8')).toBe('Generated fixture.');
    } else {
      await trashFixtureEntry(entry);
      expect(existsSync(entry)).toBe(false);
    }
    // Ownership is only ever taken by creating the folder.
    await expect(ownedDirectory(directory)).rejects.toMatchObject({ code: 'EEXIST' });
    await trashTemporary(directory);
  });
  it('refuses entries outside the folders this run owns', async () => {
    await expect(trashFixtureEntry(os.tmpdir())).rejects.toThrow(
      process.env.VIEWER_TEST_NO_REMOVAL === '1' ? 'removal is blocked' : 'Refusing to remove',
    );
    expect(existsSync(os.tmpdir())).toBe(true);
  });
});
describe('temporary test folders', () => {
  it('records generated folders for review even without preservation flags', async () => {
    vi.stubEnv('VIEWER_TEST_PRESERVE', undefined);
    vi.stubEnv('VIEWER_TEST_NO_REMOVAL', undefined);
    try {
      const root = await temporaryRoot('viewer-default-fixture-', os.tmpdir());
      expect(readFileSync(keptManifest, 'utf8').includes('\t' + root + '\t')).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it('reopens a private retained native root without gaining cleanup ownership', async () => {
    const root = realpathSync.native(
      await mkdtemp(path.join(os.tmpdir(), 'viewer-retained-native-')),
    );
    // recorded for the run's cleanup, which gives this process no hold on it
    recordFolder(root);
    const profile = path.join(root, 'Profile');
    await mkdir(profile);
    expect(() => assertOwnedFixtureDirectory(profile)).toThrow('generated fixture');
    adoptRetainedNativeFixture(root);
    expect(assertOwnedFixtureDirectory(profile)).toBe(profile);
    await trashTemporary(root);
    expect(existsSync(profile)).toBe(true);
    expect(readFileSync(keptManifest, 'utf8')).toContain(
      root + '\tnot created by temporaryRoot in this process',
    );
    expect(() => adoptRetainedNativeFixture(profile)).toThrow('private retained fixture');
  });
  it('lists a folder kept by VIEWER_TEST_PRESERVE=1 once, whether or not its test cleans it up', async () => {
    // A folder a test made and never handed to `trashTemporary` (an extra root) was kept unlisted:
    // 657 of them in one session's runs.
    const previous = process.env.VIEWER_TEST_PRESERVE;
    process.env.VIEWER_TEST_PRESERVE = '1';
    try {
      // a native tool's folder, outside a test run's folder
      const forgotten = await temporaryRoot('viewer-temporary-', os.tmpdir());
      const cleaned = await temporaryRoot('viewer-temporary-', os.tmpdir());
      await trashTemporary(cleaned);
      const lines = readFileSync(keptManifest, 'utf8').split('\n');
      expect(lines.filter((line) => line.includes('\t' + forgotten + '\t'))).toHaveLength(1);
      expect(lines.filter((line) => line.includes('\t' + cleaned + '\t'))).toHaveLength(1);
    } finally {
      if (previous === undefined) delete process.env.VIEWER_TEST_PRESERVE;
      else process.env.VIEWER_TEST_PRESERVE = previous;
    }
  });

  it('makes a test run’s folders inside the run’s folder, which is listed once for them all', async () => {
    const run = process.env.VIEWER_TEST_RUN_ROOT;
    expect(run && path.basename(run)).toMatch(/^viewer-run-/);
    const folder = await temporaryRoot('viewer-temporary-');
    expect(path.dirname(folder)).toBe(realpathSync.native(run!));
    const lines = readFileSync(keptManifest, 'utf8').split('\n');
    expect(lines.some((line) => line.includes('\t' + folder + '\t'))).toBe(false);
    if (process.env.VIEWER_TEST_PRESERVE === '1')
      expect(lines.filter((line) => line.includes('\t' + run + '\t'))).toHaveLength(1);
    // cleanup treats the run's folder as a temporary parent: kept or moved, never refused
    await trashTemporary(folder);
    expect(
      readFileSync(keptManifest, 'utf8').includes(folder + '\toutside the system temporary folder'),
    ).toBe(false);
  });
});

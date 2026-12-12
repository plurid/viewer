import { lstat, mkdir, readFile, realpath, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { cameraRawSamples } from '../tools/playground/camera-raw';
import { temporaryRoot, trashTemporary } from '../tools/temporary';
import { holds, pinned } from './support/real-corpus';
import { testPtyPath } from './support/real-pty';

async function fixture() {
  const root = await realpath(await temporaryRoot('viewer-test-support-'));
  const dependency = path.join(root, 'installed');
  const installed = path.join(dependency, 'lib/index.js');
  const binaries = path.join(dependency, 'prebuilds/darwin-arm64');
  const helper = path.join(binaries, 'spawn-helper');
  await mkdir(path.dirname(installed), { recursive: true });
  await mkdir(binaries, { recursive: true });
  await writeFile(installed, '// module');
  await writeFile(path.join(binaries, 'pty.node'), 'native');
  return { root, installed, helper };
}

it('prepares an executable helper only on a private copy and never replaces an existing copy', async ({
  onTestFinished,
}) => {
  const { root, installed, helper } = await fixture();
  onTestFinished(() => trashTemporary(root));
  await writeFile(helper, 'helper', { mode: 0o644 });
  const before = await lstat(helper);
  const entry = await testPtyPath(installed, root, 'darwin-arm64');
  expect(await readFile(entry, 'utf8')).toBe('// module');
  const binary = path.resolve(entry, '../../prebuilds/darwin-arm64/spawn-helper');
  expect(await readFile(binary, 'utf8')).toBe('helper');
  expect((await lstat(binary)).mode & 0o777).toBe(0o700);
  expect((await lstat(binary)).ino).not.toBe(before.ino);
  expect((await lstat(helper)).mode).toBe(before.mode);
  await expect(testPtyPath(installed, root, 'darwin-arm64')).rejects.toMatchObject({
    code: 'EEXIST',
  });
});

it('does not make a linked helper executable', async ({ onTestFinished }) => {
  const { root, installed, helper } = await fixture();
  onTestFinished(() => trashTemporary(root));
  await symlink(installed, helper);
  expect(await testPtyPath(installed, root, 'darwin-arm64')).toBe(installed);
  expect((await lstat(helper)).isSymbolicLink()).toBe(true);
});

it('honors an explicit corpus even when a sample is absent or has changed', async ({
  onTestFinished,
}) => {
  const root = await temporaryRoot('viewer-explicit-corpus-');
  onTestFinished(() => trashTemporary(root));
  vi.stubEnv('VIEWER_TEST_REAL_CORPUS', root);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const sample = cameraRawSamples[0]!;
  expect(holds(sample)).toBe(false);
  const file = path.join(root, sample.path);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, 'changed');
  await expect(pinned(sample)).rejects.toThrow('not the pinned sample');
  expect(await readFile(file, 'utf8')).toBe('changed');
});

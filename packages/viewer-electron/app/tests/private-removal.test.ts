import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { removePrivateData, removePrivateFile } from '@/desktop/operations/removal';
import { temporaryRoot } from '@tools/temporary';

const refused = 'Only private application data';
let data: string;
let outside: string;
beforeEach(async () => {
  // the run's block on every removal would answer before the checks these tests are about
  vi.stubEnv('VIEWER_TEST_NO_REMOVAL', '0');
  const root = await temporaryRoot('viewer-private-data-');
  data = path.join(root, 'Viewer');
  outside = path.join(root, 'Documents');
  await mkdir(data);
  await mkdir(outside);
  await writeFile(path.join(outside, 'Thesis.txt'), 'mine');
});
afterEach(() => void vi.unstubAllEnvs());

it('never reaches a person’s files through a linked folder', async () => {
  await symlink(outside, path.join(data, 'linked'));
  const file = path.join(data, 'linked', 'Thesis.txt');
  await expect(removePrivateData(data, file)).rejects.toThrow(refused);
  await expect(removePrivateFile(data, file)).rejects.toThrow(refused);
  expect(await readFile(path.join(outside, 'Thesis.txt'), 'utf8')).toBe('mine');
});

it('refuses the data folder itself and anything beside it', async () => {
  for (const entry of [data, outside, path.join(data, '..', 'Documents')])
    await expect(removePrivateData(data, entry)).rejects.toThrow(refused);
  expect(existsSync(data) && existsSync(outside)).toBe(true);
});

it('is content with an entry that is already gone', async () => {
  await expect(removePrivateData(data, path.join(data, 'gone', 'log'))).resolves.toBeUndefined();
});

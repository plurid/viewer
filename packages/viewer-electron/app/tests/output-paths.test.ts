import { expect, it } from 'vitest';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  aliasName,
  keepBothName,
  numberedName,
  previousName,
} from '../src/desktop/operations/file-transfer';
import { temporaryRoot } from '../tools/temporary';

it('fits collision suffixes into one component, preserving extensions and whole characters', async () => {
  const folder = await temporaryRoot('viewer-names-');
  const unit = process.platform === 'win32' ? 'a' : 'e\u0301';
  const measure = (value: string) =>
    process.platform === 'win32' ? value.length : Buffer.byteLength(value);
  const stem = unit.repeat(Math.floor(251 / measure(unit)));
  const target = path.join(folder, stem + '.txt');
  for (const [choose, suffix] of [
    [keepBothName, ' copy.txt'],
    [numberedName, ' 2.txt'],
    [previousName, ' (previous).txt'],
    [aliasName, ' alias'],
  ] as const) {
    const first = await choose(target);
    expect(path.dirname(first)).toBe(folder);
    const name = path.basename(first);
    expect(measure(name)).toBeLessThanOrEqual(255);
    expect(name.endsWith(unit + suffix)).toBe(true);
    await writeFile(first, 'original', { flag: 'wx' });
    const next = await choose(target);
    expect(next).not.toEqual(first);
    expect(measure(path.basename(next))).toBeLessThanOrEqual(255);
  }
});

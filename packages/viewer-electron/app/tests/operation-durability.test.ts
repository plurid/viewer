/**
 * Copying 2,000 small files took 41 seconds: each file paid four disk syncs, and with one it still
 * took 17. An intent is synced before the change it covers, except that small copies, which keep
 * their originals and replace nothing, share a sync every half second. A record of what is done is
 * written without waiting, as recovery reads it as an interrupted item and changes nothing.
 */
import { mkdir, rename, truncate, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { OperationLog } from '@/desktop/operations/operation-journal';
import { Operations } from '@/desktop/operations/operations';
import { temporaryRoot, trashTemporary } from '@tools/temporary';

let root = '';
afterEach(async () => {
  vi.restoreAllMocks();
  await trashTemporary(root);
});

interface Append {
  events: string[];
  staged: boolean;
  durable: boolean;
}
/** Runs `request` over new files of these sizes and returns each write to the job's log. */
async function appendsOf(kind: 'copy' | 'move', sizes: readonly number[]): Promise<Append[]> {
  root = await temporaryRoot('viewer-durability-');
  const sources = path.join(root, 'sources');
  const destination = path.join(root, 'destination');
  const trash = path.join(root, 'trash');
  for (const folder of [sources, destination, trash]) await mkdir(folder);
  const files = sizes.map((_, index) => path.join(sources, `${index}.txt`));
  for (const [index, file] of files.entries()) {
    await writeFile(file, 'text');
    await truncate(file, sizes[index]!);
  }
  const appends: Append[] = [];
  // `append` is the one place log bytes reach disk; the spy records whether each was synced
  type Appending = { append(file: string, text: string, durable?: boolean): Promise<void> };
  const log = OperationLog.prototype as unknown as Appending;
  const append = log.append;
  vi.spyOn(log, 'append').mockImplementation(function (
    this: Appending,
    file: string,
    text: string,
    durable = true,
  ) {
    const events = text
      .trim()
      .split('\n')
      .map((line) => (JSON.parse(line) as { t: string }).t);
    appends.push({ events, staged: text.includes('"staging"'), durable });
    return append.call(this, file, text, durable);
  });
  // the interval between syncs never passes on its own here
  vi.spyOn(performance, 'now').mockReturnValue(1000);
  const operations = new Operations(
    async (file) => rename(file, path.join(trash, path.basename(file))),
    () => {},
    undefined,
    undefined,
    undefined,
    path.join(root, 'data'),
  );
  const id = operations.start({ kind, sources: files, destination });
  await vi.waitFor(() =>
    expect(operations.all().find((job) => job.id === id)?.status).toBe('completed'),
  );
  await operations.close();
  return appends;
}

it('syncs the first copy, then shares a sync between small ones', async () => {
  const appends = await appendsOf('copy', [4, 4, 4]);
  const staged = appends.filter((item) => item.staged);
  expect(staged.map((item) => item.durable)).toEqual([true, false, false]);
  // an item's completion also clears its intent
  const completions = appends.filter((item) => item.events.includes('completed') && !item.staged);
  expect(completions.length).toBeGreaterThan(0);
  expect(completions.every((item) => !item.durable)).toBe(true);
});

it('always syncs the intent of a large copy', async () => {
  const appends = await appendsOf('copy', [4, 16 * 1024 * 1024, 4]);
  const staged = appends.filter((item) => item.staged);
  expect(staged.map((item) => item.durable)).toEqual([true, true, false]);
});

it('syncs the intent of every move', async () => {
  const appends = await appendsOf('move', [4, 4, 4]);
  const intents = appends.filter((item) => item.events.includes('intent') && item.durable);
  // the first item's intent is in the job's opening record
  expect(intents).toHaveLength(2);
});

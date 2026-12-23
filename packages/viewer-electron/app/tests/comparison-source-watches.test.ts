import { mkdir, rename, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ComparisonSourceWatches } from '@/desktop/comparison/source-watches';
import { createComparisonHandlers } from '@/desktop/ipc/comparison-handlers';
import { SourceCondition, type ComparisonSourcesReport } from '@/domain/comparison/sources';
import { temporaryRoot, trashTemporary } from '@tools/temporary';

const window = 7;
let root: string;
let left: string;
let right: string;
let reports: ComparisonSourcesReport[];
let watches: ComparisonSourceWatches;

beforeEach(async () => {
  root = await temporaryRoot('viewer-compare-watch-');
  left = path.join(root, 'Left');
  right = path.join(root, 'Right');
  await mkdir(path.join(left, 'Nested'), { recursive: true });
  await mkdir(right);
  await writeFile(path.join(left, 'Nested', 'File.txt'), 'one');
  reports = [];
  watches = new ComparisonSourceWatches(
    async () => {},
    (report) => reports.push(report),
  );
});
afterEach(async () => {
  watches.close();
  await trashTemporary(root);
});
const pause = (time: number) => new Promise((done) => setTimeout(done, time));
/** Until the system delivers a folder's events; a write before that is not told apart from it. */
const started = () => pause(300);

it('names the side where a file inside a subfolder changed', async () => {
  await watches.watch(window, 'one', left, right);
  await started();
  await writeFile(path.join(left, 'Nested', 'File.txt'), 'two');
  await vi.waitFor(() => expect(reports).toHaveLength(1), 5000);
  expect(reports[0]).toEqual({
    id: 'one',
    sides: { left: SourceCondition.Changed, right: SourceCondition.Current },
  });
});

it('does not take what was there before it started for a change', async () => {
  await writeFile(path.join(left, 'Before.txt'), 'one');
  await pause(20);
  await watches.watch(window, 'one', left, right);
  await pause(1200);
  expect(reports).toEqual([]);
});

it('says that a folder moved away', async () => {
  await watches.watch(window, 'one', left, right);
  await started();
  await rename(right, path.join(root, 'Elsewhere'));
  await vi.waitFor(() => expect(reports.at(-1)?.sides.right).toBe(SourceCondition.Missing), 5000);
});

it('says nothing after its window let it go', async () => {
  const handlers = createComparisonHandlers({
    comparisons: { run: vi.fn(), cancel: vi.fn() },
    duplicates: { run: vi.fn(), cancel: vi.fn() },
    sourceWatches: watches,
  });
  await handlers.compare([{ kind: 'watch', id: 'one', left, right }], window);
  await handlers.compare([{ kind: 'release', id: 'one' }], window + 1);
  await handlers.compare([{ kind: 'release', id: 'one' }], window);
  await writeFile(path.join(left, 'Later.txt'), 'two');
  await pause(1000);
  expect(reports).toEqual([]);
});

it('bounds the watches one window can hold', async () => {
  for (const id of ['1', '2', '3', '4']) await watches.watch(window, id, left, right);
  await expect(watches.watch(window, '5', left, right)).rejects.toThrow('Close another comparison');
  watches.stopOwner(window);
  await expect(watches.watch(window, '5', left, right)).resolves.toBeUndefined();
});

it('takes no news from fixtures made in the moment before it started', async () => {
  // many at once, so that the system delivers their events after the watch has begun
  for (let round = 0; round < 12; round++) {
    const folder = path.join(root, `Fresh ${round}`);
    await mkdir(folder);
    await writeFile(path.join(folder, 'File.txt'), 'one');
    await watches.watch(round, 'one', folder, folder);
  }
  await pause(1200);
  expect(reports).toEqual([]);
});

it('notices a file removed right after it started', async () => {
  await watches.watch(window, 'one', left, right);
  await pause(20);
  await rename(path.join(left, 'Nested', 'File.txt'), path.join(root, 'File.txt'));
  await vi.waitFor(() => expect(reports.at(-1)?.sides.left).toBe(SourceCondition.Changed), 5000);
});

it('lets go of the revoked side alone, says so, and follows the other', async () => {
  await watches.watch(window, 'one', left, right);
  await started();
  await watches.revoke(right);
  const [report] = await vi.waitFor(() => {
    expect(reports).toHaveLength(1);
    return reports;
  }, 5000);
  expect(report!.sides).toEqual({
    left: SourceCondition.Current,
    right: SourceCondition.Unfollowed,
  });
  await writeFile(path.join(right, 'Later.txt'), 'two');
  await writeFile(path.join(left, 'Later.txt'), 'two');
  await vi.waitFor(() => expect(reports).toHaveLength(2), 5000);
  expect(reports[1]!.sides).toEqual({
    left: SourceCondition.Changed,
    right: SourceCondition.Unfollowed,
  });
});

it('lets go of a folder reached by a link, by either path, and not of its neighbour', async () => {
  const link = path.join(root, 'Link');
  await symlink(right, link);
  await mkdir(path.join(root, 'Right side'));
  await watches.watch(1, 'by-link', left, link);
  await watches.watch(2, 'neighbour', left, path.join(root, 'Right side'));
  await watches.revoke(right);
  await vi.waitFor(() => expect(reports).toHaveLength(1), 5000);
  expect(reports[0]).toMatchObject({ id: 'by-link', sides: { right: SourceCondition.Unfollowed } });
  await watches.watch(3, 'by-path', left, right);
  await watches.revoke(link);
  await vi.waitFor(() => expect(reports).toHaveLength(2), 5000);
  expect(reports[1]).toMatchObject({ id: 'by-path', sides: { right: SourceCondition.Unfollowed } });
});

it('closes its watches on an ejected disk before the eject goes on, and leaves the disk alone', async () => {
  await watches.watch(window, 'one', left, right);
  await watches.revoke(root);
  // as after an unmount: nothing is there, and nothing looks
  await rename(left, path.join(root, 'Gone left'));
  await rename(right, path.join(root, 'Gone right'));
  await vi.waitFor(() => expect(reports).toHaveLength(1), 5000);
  await pause(600);
  expect(reports).toEqual([
    {
      id: 'one',
      sides: { left: SourceCondition.Unfollowed, right: SourceCondition.Unfollowed },
    },
  ]);
});

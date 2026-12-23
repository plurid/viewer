import { expect, it } from 'vitest';
import type { FileEntry } from '@/domain/contracts';
import type { ComparisonResult, ComparisonRow } from '@/domain/comparison/folders';
import { carryChoices, copyIntents, suggestedChoices } from '@/domain/comparison/copy-choices';

const file = (side: string, name: string, modified = 1): FileEntry =>
  ({
    path: `/${side}/${name}`,
    name: name.split('/').at(-1),
    kind: 'file',
    identity: '1:1',
    size: 5,
    modified,
    created: 1,
  }) as FileEntry;
const folder = (side: string, name: string, modified = 1): FileEntry => ({
  ...file(side, name, modified),
  kind: 'directory',
  directory: true,
});
const row = (
  path: string,
  status: ComparisonRow['status'],
  left?: FileEntry,
  right?: FileEntry,
): ComparisonRow => ({ path, status, left, right });
const result = (...rows: ComparisonRow[]): ComparisonResult => ({
  id: 'run',
  left: '/left',
  right: '/right',
  rows,
  coverage: 'complete',
  hashes: false,
  errors: [],
  created: 1,
});
const choices = (...paths: string[]) => ({ chosen: new Set(paths), outdated: new Set<string>() });

it('keeps ticks over a refresh, names what changed, and ticks nothing new', () => {
  const before = result(
    row('a.txt', 'left-only', file('left', 'a.txt')),
    row('b.txt', 'left-only', file('left', 'b.txt')),
  );
  const now = result(
    row('a.txt', 'left-only', file('left', 'a.txt')),
    row('b.txt', 'left-only', file('left', 'b.txt', 2)),
    row('c.txt', 'left-only', file('left', 'c.txt')),
  );
  const carried = carryChoices(before, choices('a.txt', 'b.txt'), now);
  expect([...carried.chosen]).toEqual(['a.txt', 'b.txt']);
  expect([...carried.outdated]).toEqual(['b.txt', 'c.txt']);
  expect(carried.dropped).toBe(0);
  // a second refresh does not lose what is still to be checked
  expect([...carryChoices(now, carried, now).outdated]).toEqual(['b.txt', 'c.txt']);
});

it('counts the ticks that have nothing left to copy', () => {
  const a = file('left', 'a.txt');
  const before = result(
    row('a.txt', 'left-only', a),
    row('b.txt', 'left-only', file('left', 'b.txt')),
  );
  const now = result(row('a.txt', 'same', a, file('right', 'a.txt')));
  expect(carryChoices(before, choices('a.txt', 'b.txt'), now)).toMatchObject({
    chosen: new Set(),
    dropped: 2,
  });
});

it('does not name a folder whose date alone changed: its items have rows of their own', () => {
  const before = result(row('Sub', 'left-only', folder('left', 'Sub')));
  const now = result(row('Sub', 'left-only', folder('left', 'Sub', 2)));
  expect(carryChoices(before, choices('Sub'), now).outdated.size).toBe(0);
});

it('copies a ticked folder once, with the versions of everything in it', () => {
  const compared = result(
    row('Sub', 'left-only', folder('left', 'Sub')),
    row('Sub/a.txt', 'left-only', file('left', 'Sub/a.txt')),
  );
  const intents = copyIntents(compared, suggestedChoices(compared));
  expect(intents).toHaveLength(1);
  expect(intents[0]).toMatchObject({
    kind: 'copy',
    sources: ['/left/Sub'],
    destination: '/right/',
  });
  expect(intents[0]).toHaveProperty('expectedSources.length', 2);
});

it('refuses to copy a folder that holds something it could not compare', () => {
  const compared = result(
    row('Sub', 'left-only', folder('left', 'Sub')),
    row('Sub/link', 'unknown', file('left', 'Sub/link')),
  );
  expect(() => copyIntents(compared, new Set(['Sub']))).toThrow('unknown files');
});

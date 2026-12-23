import type { OperationIntent } from '@/domain/operations/operation-plan';
import { sameSourceVersion, sourceVersion } from '@/domain/files/inspection';
import type { FileEntry } from '@/domain/contracts';
import { tr } from '@/domain/language/text';
import type { ComparisonResult, ComparisonRow } from './folders';

/** Whether a row can be ticked to be copied from left to right. */
export const canCopy = (row: ComparisonRow): boolean =>
  !!row.left && row.status !== 'unknown' && row.status !== 'same';

/** What a first comparison ticks: the items the right side does not have. */
export const suggestedChoices = (result: ComparisonResult): Set<string> =>
  new Set(
    result.rows.filter((row) => row.left && row.status === 'left-only').map((row) => row.path),
  );

export interface CarriedChoices {
  /** The person's ticks that still name something to copy. */
  chosen: Set<string>;
  /** Rows that are not what the person last looked at. */
  outdated: Set<string>;
  /** Ticks with nothing left to copy: the item is gone, or both sides are now the same. */
  dropped: number;
}

function sameItem(before: FileEntry | undefined, now: FileEntry | undefined): boolean {
  if (!before || !now) return before === now;
  // a folder's own date changes with every item inside it, and those items have their own rows
  if (before.kind === 'directory' && now.kind === 'directory') return true;
  return sameSourceVersion(sourceVersion(before), sourceVersion(now));
}

const sameRow = (before: ComparisonRow, now: ComparisonRow): boolean =>
  before.status === now.status &&
  sameItem(before.left, now.left) &&
  sameItem(before.right, now.right);

/**
 * The person's ticks over a newer comparison of the same locations. None is added, and none that
 * still names something to copy is taken away: rows that changed are named, for the person to
 * check. `outdated` holds the rows named before and not checked since.
 */
export function carryChoices(
  previous: ComparisonResult,
  choices: Pick<CarriedChoices, 'chosen' | 'outdated'>,
  next: ComparisonResult,
): CarriedChoices {
  const before = new Map(previous.rows.map((row) => [row.path, row]));
  const chosen = new Set<string>();
  const outdated = new Set<string>();
  for (const row of next.rows) {
    if (choices.chosen.has(row.path) && canCopy(row)) chosen.add(row.path);
    const earlier = before.get(row.path);
    if (choices.outdated.has(row.path) || !earlier || !sameRow(earlier, row))
      outdated.add(row.path);
  }
  return { chosen, outdated, dropped: choices.chosen.size - chosen.size };
}

const isInside = (row: ComparisonRow, folder: ComparisonRow): boolean =>
  row.path.startsWith(folder.path + '/');

/** The copies that bring the ticked rows from left to right, each folder copied once and whole. */
export function copyIntents(
  result: ComparisonResult,
  chosenPaths: ReadonlySet<string>,
): OperationIntent[] {
  const chosen = result.rows.filter((row) => chosenPaths.has(row.path) && canCopy(row));
  const roots = chosen.filter(
    (row) => !chosen.some((parent) => parent.left?.kind === 'directory' && isInside(row, parent)),
  );
  const holdsUnknown = roots.some((root) =>
    result.rows.some((row) => isInside(row, root) && row.status === 'unknown'),
  );
  if (holdsUnknown)
    throw new Error(
      tr('A selected folder contains unknown files. Resolve them before copying the folder.'),
    );
  return roots.map((root) => ({
    kind: 'copy',
    sources: [root.left!.path],
    expectedSources: result.rows
      .filter((row) => row.left && (row === root || isInside(row, root)))
      .map((row) => ({ path: row.left!.path, version: sourceVersion(row.left!) })),
    // two files compared as themselves have one row, named "."
    ...(root.path === '.' ? { name: root.right!.name } : {}),
    destination:
      root.path === '.'
        ? result.right.substring(0, result.right.lastIndexOf('/'))
        : result.right + '/' + root.path.split('/').slice(0, -1).join('/'),
  }));
}

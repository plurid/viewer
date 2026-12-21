import { splitName } from '../../domain/files/copy-name';
import { suffixedName } from '../../domain/files/name-length';
import type { RemoteUndoStep } from './operation-journal';

/**
 * What a person chose for a name another item has on a server, as File Operations asks a job of
 * this Mac: leave the item as it is, give it a free name beside the other one, or put the other one
 * aside so that it takes the name. Cancel ends the job instead of answering.
 */
export type RemoteDecision = 'skip' | 'keep-both' | 'replace';

/**
 * Asks the person about `destination`, a name another item has. `replaceable` is false when the
 * item there must stay where it is, and Replace is not offered.
 */
export type RemoteCollision = (
  destination: string,
  replaceable: boolean,
) => Promise<RemoteDecision>;

/**
 * A job's steps on a server as they are taken, before the job ends: a Replace puts the item that
 * had the name aside first, and that step must be in the job's record before anything else is
 * asked of the server, so that Undo can put it back whatever happens next.
 */
export interface RemoteSteps {
  add(step: RemoteUndoStep): Promise<void>;
  /** A step taken back before the job ended, as when the item set aside went back at once. */
  drop(step: RemoteUndoStep): Promise<void>;
}

/**
 * The name an item replaced on a server is kept under when the Trash there cannot take it, as on a
 * volume of this Mac without a Trash: "notes (previous).txt", then "notes (previous 2).txt".
 */
export function previousName(name: string, index: number, directory: boolean): string {
  const { stem, ext } = splitName(name, directory);
  const ending = index === 1 ? ' (previous)' : ` (previous ${index})`;
  return suffixedName(stem, ending + ext, 'linux');
}

/** Where a step's item is now, which undoing it empties. */
function placeOf(step: RemoteUndoStep): string {
  return 'made' in step ? step.made : step.from;
}

/**
 * Whether undoing the steps after `index` first frees the name step `index` puts its item back
 * under: after a Replace, the item that took the name goes back before the one it replaced.
 */
export function vacatedBefore(steps: readonly RemoteUndoStep[], index: number): boolean {
  const step = steps[index];
  if (!step || 'made' in step) return false;
  return steps.slice(index + 1).some((later) => placeOf(later) === step.to);
}

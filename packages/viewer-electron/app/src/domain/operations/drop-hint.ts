import { aboutDuration } from './transfer-pace';

/** What a drop here would do. */
export interface DropPlan {
  effect: 'copy' | 'move';
  /** The folder that takes the items, by its name. */
  folder: string;
  /** The server the folder is on, when the items come from somewhere else. */
  server?: string;
  /** The items are in this folder already: a copy is a duplicate. */
  same?: boolean;
  /** How long it would take, when that is known. */
  seconds?: number;
}

/** From here on, how long it takes is worth a line. */
const longSeconds = 5;

/**
 * A drop's hint: what it does and where, and how long when that is a wait. What is dragged, how
 * many and how large is on the card under the pointer, so it is not said twice.
 */
export function dropHint(plan: DropPlan): { title: string; detail?: string } {
  const where = plan.folder + (plan.server ? ` on ${plan.server}` : '');
  const title = plan.same
    ? `Duplicate in ${where}`
    : `${plan.effect === 'copy' ? 'Copy' : 'Move'} to ${where}`;
  if (plan.seconds === undefined || plan.seconds < longSeconds) return { title };
  const detail = aboutDuration(plan.seconds);
  return { title, detail: detail[0]!.toUpperCase() + detail.slice(1) };
}

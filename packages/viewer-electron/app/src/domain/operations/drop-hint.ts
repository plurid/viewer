import { formatBytes } from '../files/entries';
import { plural } from '../plural';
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
  items: number;
  bytes: number;
  unmeasured: number;
  /** How long it would take, when that is known. */
  seconds?: number;
}

/** From here on, one file is worth its size and time too. */
const largeBytes = 50_000_000;
const longSeconds = 5;

/**
 * A drop's hint: what it does, and for several items or a large one, how much and how long. A
 * small file needs only the first line, as its name is under the pointer already.
 */
export function dropHint(plan: DropPlan): { title: string; detail?: string } {
  const what = plan.items > 1 ? ` ${plural(plan.items, 'item')}` : '';
  const where = plan.folder + (plan.server ? ` on ${plan.server}` : '');
  const title = plan.same
    ? `Duplicate${what} in ${where}`
    : `${plan.effect === 'copy' ? 'Copy' : 'Move'}${what} to ${where}`;
  const several = plan.items > 1;
  if (!several && plan.bytes < largeBytes && (plan.seconds ?? 0) < longSeconds) return { title };
  const parts: string[] = [];
  if (plan.bytes > 0) parts.push((plan.unmeasured ? 'at least ' : '') + formatBytes(plan.bytes));
  if (plan.seconds !== undefined) parts.push(aboutDuration(plan.seconds));
  const detail = parts.join(' · ');
  return { title, ...(detail ? { detail: detail[0]!.toUpperCase() + detail.slice(1) } : {}) };
}

import { hasRemoteLocationScheme } from '@/domain/remote/location';
import { dropHint, refusedHint } from '@/domain/operations/drop-hint';
import type { DropPlan, DropRefusal } from '@/domain/operations/drop-hint';
import { placeName } from '@/renderer/remote/transfer-commands';
import { serverOf, serversSnapshot } from '@/renderer/remote/servers';
import { transferEnd, transferSeconds } from '@/renderer/state/transfer-pace';
import { dismissNotice, getState, report } from '@/renderer/state/core';
import { draggedFrom, draggedHolds, draggedLoad, draggedOver } from './dragged';

export interface DropHintState {
  /** `none` when the folder does not take the items: the hint says why. */
  effect: 'copy' | 'move' | 'none';
  title: string;
  detail?: string;
}

/** A point of the window, as an event gives it. */
interface Point {
  clientX: number;
  clientY: number;
}

let shown: DropHintState | undefined;
/** The plane whose folder the hint speaks of: each plane hears of drags over the others too. */
let shownBy: object | undefined;
let point = { x: 0, y: 0 };
const listeners = new Set<() => void>();
const placers = new Set<(x: number, y: number) => void>();

export const shownDropHint = () => shown;
export const dropHintPoint = () => point;
export function subscribeDropHint(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
/** Follows the pointer without a render: a drag sends its place many times a second. */
export function followDropHint(place: (x: number, y: number) => void): () => void {
  placers.add(place);
  return () => {
    placers.delete(place);
  };
}
function place(event: Point): void {
  point = { x: event.clientX, y: event.clientY };
  for (const follow of placers) follow(point.x, point.y);
}
function show(next: DropHintState | undefined): void {
  if (
    shown?.title === next?.title &&
    shown?.detail === next?.detail &&
    shown?.effect === next?.effect
  )
    return;
  shown = next;
  for (const listener of listeners) listener();
}

/** Files the browser counts in a drag from another app, or from the system's own drag of them. */
function countedFiles(data: DataTransfer): number | undefined {
  if (!data.types.includes('Files')) return undefined;
  const files = [...(data.items ?? [])].filter((item) => item.kind === 'file').length;
  return files || undefined;
}

/**
 * Why a drop of this window's drag would change nothing in a folder, or undefined when it does
 * something. The folder then does not take it: macOS carries the card back to where it came from.
 */
export function dropRefusal(folder: string, effect: 'copy' | 'move'): DropRefusal | undefined {
  if (draggedHolds(folder)) return 'into';
  return effect === 'move' && draggedFrom(folder) ? 'here' : undefined;
}

/**
 * Says at the pointer what a drop here would do: a copy or a move, to which folder, and how long
 * when that is a wait, or why the folder does not take it. `from` is the drag's own end when its
 * types tell it, a server's saved connection or this Mac. `plane` stands for the plane that says
 * it, and alone takes it back.
 */
export function showDropHint(
  event: Point & { dataTransfer: DataTransfer },
  {
    plane,
    effect,
    folder,
    from = 'mac',
    refused,
  }: {
    plane: object;
    effect: 'copy' | 'move';
    folder: string;
    from?: string;
    refused?: DropRefusal;
  },
): void {
  shownBy = plane;
  const away = draggedOver(folder);
  if (refused) {
    if (away) {
      place(event);
      show({ effect: 'none', title: refusedHint(refused, placeName(folder)) });
    } else show(undefined);
    return;
  }
  // a drag that may be another by now, as the system's own are: it says nothing it cannot know
  if (dropRefusal(folder, effect)) {
    show(undefined);
    return;
  }
  const load = draggedLoad(countedFiles(event.dataTransfer));
  const same = draggedFrom(folder);
  const to = transferEnd(folder);
  // a move within one server, or one disk of this Mac, only renames: it has no time to tell
  const renames = effect === 'move' && from === to;
  const plan: DropPlan = {
    effect,
    same,
    folder: placeName(folder),
    seconds: renames || !load || load.unmeasured ? undefined : transferSeconds(from, to, load),
    server:
      hasRemoteLocationScheme(folder) && from !== to
        ? serverOf(folder, serversSnapshot().connections)?.connection.name
        : undefined,
  };
  place(event);
  show({ effect, ...dropHint(plan) });
}

/** Takes the hint back as the drag leaves the plane that says it, or ends. */
export function hideDropHint(plane: object): void {
  if (plane !== shownBy) return;
  draggedOver(undefined);
  show(undefined);
}

let reported: string | null | undefined;
/** Says why a drop did not happen. */
export function reportDrop(error: unknown): void {
  report(error);
  reported = getState().notice;
}
/** The next drop is on its way: what the last one could not do no longer stands under it. */
export function forgetReportedDrop(): void {
  if (reported && getState().notice === reported) dismissNotice();
  reported = undefined;
}

/** The bytes a drop brings in all, when each of its items is measured. */
export function droppedBytes(data: DataTransfer): number | undefined {
  const load = draggedLoad(countedFiles(data));
  return load?.unmeasured ? undefined : load?.bytes;
}

const still = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The drop itself: the hint sinks into the folder that took the items, and the folder answers
 * with a short glow. `target` is the folder's row or tile; without one the plane took them.
 */
export function landDrop(event: Point, target: HTMLElement | null): void {
  const said = shown;
  const hint = document.querySelector<HTMLElement>('.drop-hint');
  const card = hint?.cloneNode(true) as HTMLElement | undefined;
  show(undefined);
  // a drop that changes nothing said nothing, and is not answered
  if (!said || still() || typeof document.body.animate !== 'function') return;
  if (card && hint) {
    const from = hint.getBoundingClientRect();
    const into = target?.getBoundingClientRect();
    const x = into ? into.left + Math.min(into.width / 2, 48) : event.clientX;
    const y = into ? into.top + into.height / 2 : event.clientY + 24;
    card.classList.add('is-landing');
    card.removeAttribute('role');
    document.body.append(card);
    card
      .animate(
        [
          { transform: `translate(${from.left}px, ${from.top}px) scale(1)`, opacity: 1 },
          { transform: `translate(${x}px, ${y}px) scale(0.2)`, opacity: 0 },
        ],
        { duration: 320, easing: 'cubic-bezier(0.3, 0, 0.2, 1)', fill: 'forwards' },
      )
      .finished.catch(() => {})
      .finally(() => card.remove());
  }
  target?.animate([{ boxShadow: 'inset 0 0 0 2px var(--accent)', offset: 0 }], {
    duration: 700,
    delay: 160,
    easing: 'ease-out',
  });
}

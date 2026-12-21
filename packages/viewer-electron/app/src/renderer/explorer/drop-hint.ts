import { hasRemoteLocationScheme } from '../../domain/remote/location';
import { dropHint } from '../../domain/operations/drop-hint';
import type { DropPlan } from '../../domain/operations/drop-hint';
import { placeName } from '../remote/transfer-commands';
import { serverOf, serversSnapshot } from '../remote/servers';
import { transferEnd, transferSeconds } from '../state/transfer-pace';
import { draggedFrom, draggedHolds, draggedLoad } from './dragged';

export interface DropHintState {
  effect: 'copy' | 'move';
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
 * Says at the pointer what a drop here would do: a copy or a move, of how many items, to which
 * folder, how large and how long. `from` is the drag's own end when its types tell it, a server's
 * saved connection or this Mac. `plane` stands for the plane that says it, and alone takes it back.
 */
export function showDropHint(
  event: Point & { dataTransfer: DataTransfer },
  {
    plane,
    effect,
    folder,
    from = 'mac',
  }: { plane: object; effect: 'copy' | 'move'; folder: string; from?: string },
): void {
  shownBy = plane;
  const load = draggedLoad(countedFiles(event.dataTransfer)) ?? {
    items: 1,
    bytes: 0,
    unmeasured: 1,
  };
  const same = draggedFrom(folder);
  // back where it came from without ⌥, or into itself, nothing happens: nothing is said
  if ((same && effect === 'move') || draggedHolds(folder)) {
    hideDropHint(plane);
    return;
  }
  const to = transferEnd(folder);
  // a move within one server, or one disk of this Mac, only renames: it has no time to tell
  const renames = effect === 'move' && from === to;
  const plan: DropPlan = {
    ...load,
    effect,
    same,
    folder: placeName(folder),
    seconds: renames || load.unmeasured ? undefined : transferSeconds(from, to, load),
    server:
      hasRemoteLocationScheme(folder) && from !== to
        ? serverOf(folder, serversSnapshot().connections)?.connection.name
        : undefined,
  };
  point = { x: event.clientX, y: event.clientY };
  for (const place of placers) place(point.x, point.y);
  show({ effect, ...dropHint(plan) });
}

export function hideDropHint(plane: object): void {
  if (plane === shownBy) show(undefined);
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

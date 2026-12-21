import type { FileEntry } from '../../domain/contracts';
import { hasRemoteLocationScheme } from '../../domain/remote/location';
import { calculateSize, cancelFolderSize, measuredBytes } from './sizes';

/** What a drag carries, as far as it is known. It names nothing: other windows are told it too. */
export interface DraggedLoad {
  items: number;
  /** The bytes of its files and of the folders measured so far. */
  bytes: number;
  /** Folders whose size is not known. */
  unmeasured: number;
}

/** The items of a drag this window started. */
interface OwnDrag {
  entries: readonly FileEntry[];
  at: number;
  /** The first folder it was over: the one it was picked up in, or itself for a folder. */
  from?: string;
  /** Whether it has been anywhere else since. */
  away?: boolean;
}

/** Longer than any drag a person makes: a load told by a window that then closed goes stale. */
const forgetAfter = 120_000;
/** A folder is measured once its drag is one, not a click that slipped. */
const measureAfter = 400;

let own: OwnDrag | undefined;
let told: { load: DraggedLoad; at: number } | undefined;
let measuring: { paths: string[]; timer: ReturnType<typeof setTimeout> } | undefined;
const channel =
  typeof BroadcastChannel === 'function' ? new BroadcastChannel('viewer-dragged') : undefined;
if (channel) {
  channel.onmessage = (event: MessageEvent<DraggedLoad | null>) => {
    told = event.data ? { load: event.data, at: performance.now() } : undefined;
    // one drag at a time: another window's ends what this one remembered
    if (told) own = undefined;
  };
}

/** What some items come to: a folder counts its measured size, or as unmeasured. */
export function loadOf(entries: readonly FileEntry[]): DraggedLoad {
  const load: DraggedLoad = { items: entries.length, bytes: 0, unmeasured: 0 };
  for (const entry of entries) {
    const bytes = entry.directory ? measuredBytes(entry.path) : entry.size;
    if (bytes === undefined) load.unmeasured++;
    else load.bytes += bytes;
  }
  return load;
}

function stopMeasuring(): void {
  if (!measuring) return;
  clearTimeout(measuring.timer);
  if (measuring.paths.some((path) => measuredBytes(path) === undefined))
    void cancelFolderSize(measuring.paths).catch(() => {});
  measuring = undefined;
}

/**
 * Remembers what a drag from this window carries, and tells the person's other windows its count
 * and size. Folders of this Mac are measured while they are dragged; a server's are not, as that
 * reads the server's whole tree.
 */
export function startDragged(entries: readonly FileEntry[]): void {
  stopMeasuring();
  own = entries.length ? { entries, at: performance.now() } : undefined;
  // the system's own drag of this Mac's files tells the window nothing when it ends, but the
  // pointer moves here again only then: none does while a drag holds it
  window.addEventListener('pointermove', pointerFree);
  channel?.postMessage(own ? loadOf(entries) : null);
  const folders = entries.filter(
    (entry) =>
      entry.directory &&
      !hasRemoteLocationScheme(entry.path) &&
      measuredBytes(entry.path) === undefined,
  );
  if (!folders.length) return;
  measuring = {
    paths: folders.map((entry) => entry.path),
    timer: setTimeout(() => {
      calculateSize(folders)
        .then(() => {
          if (own?.entries === entries) channel?.postMessage(loadOf(entries));
        })
        .catch(() => {});
    }, measureAfter),
  };
}

/** The drag is over: nothing it carried is remembered, here or in another window. */
export function endDragged(): void {
  stopMeasuring();
  if (own) channel?.postMessage(null);
  own = undefined;
  told = undefined;
  window.removeEventListener('pointermove', pointerFree);
}
function pointerFree(event: PointerEvent): void {
  if (!event.buttons) endDragged();
}

/**
 * What the drag over this window carries. `count` is how many items the browser sees in it, for a
 * drag of files; a load of another count is not this drag's, but one from before.
 */
export function draggedLoad(count?: number): DraggedLoad | undefined {
  const now = performance.now();
  if (own && now - own.at > forgetAfter) own = undefined;
  if (told && now - told.at > forgetAfter) told = undefined;
  const load = own ? loadOf(own.entries) : told?.load;
  if (load && (count === undefined || count === load.items)) return load;
  return count === undefined ? undefined : { items: count, bytes: 0, unmeasured: count };
}

/**
 * Notes the folder this window's drag is over, or none once it left the plane, and says whether it
 * has left the place it was picked up from. Every drag begins there: until it has been somewhere
 * else, that it would change nothing is not worth saying.
 */
export function draggedOver(folder: string | undefined): boolean {
  if (!own) return true;
  own.from ??= folder;
  own.away ||= folder !== own.from;
  return own.away;
}

/** Whether every item of this window's drag is already in a folder. */
export const draggedFrom = (folder: string): boolean =>
  !!own && own.entries.every((entry) => entry.parent === folder);

/** Whether a folder is among the items of this window's drag, or inside one of them. */
export const draggedHolds = (folder: string): boolean =>
  !!own && own.entries.some(({ path }) => folder === path || folder.startsWith(path + '/'));

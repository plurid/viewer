import { useCallback, useEffect, useRef } from 'react';
import type { DragEvent } from 'react';
import type { FileEntry } from '../../domain/contracts';
import {
  dropTransfer,
  serverClipboardProblems,
  serverDragFrom,
  serverDragFromType,
  serverDragType,
} from '../../domain/remote/clipboard';
import { remoteLimits } from '../../domain/remote/limits';
import { parseRemoteLocation } from '../../domain/remote/location';
import {
  dropRefusal,
  droppedBytes,
  forgetReportedDrop,
  hideDropHint,
  landDrop,
  reportDrop,
  showDropHint,
} from '../explorer/drop-hint';
import { endDragged, startDragged } from '../explorer/dragged';
import { getState, report } from '../state/core';
import { expectBytes } from '../state/transfer-pace';
import { showDragLabel } from '../ui/DragLabel';

// the drag types of this Mac's files, as `explorer/file-drop.ts` names them
const fileDrag = 'application/x-viewer-files';
const macFiles = 'Files';

/** Whether this window connects to servers: a build without them takes no server drag. */
const available = () =>
  getState()?.bootstrap?.serversAvailable === true &&
  typeof window.viewer?.remoteDrag === 'function';

/** The token of the drag of server items this window started, until it ends. */
let dragging: string | undefined;

/**
 * Starts a drag of a server item: its data is an opaque token and the server's ID, and the item
 * itself is held by the desktop under the token for a drop in any window of the person's. It
 * carries no file and no path, so nothing outside Viewer takes it for a file of this Mac.
 */
export function startServerDrag(event: DragEvent<HTMLElement>, entry: FileEntry): void {
  if (!available()) {
    event.preventDefault();
    return;
  }
  const token = crypto.randomUUID();
  const { connectionID } = parseRemoteLocation(entry.path);
  event.dataTransfer.setData(serverDragType, token);
  event.dataTransfer.setData(serverDragFromType(connectionID), '');
  event.dataTransfer.effectAllowed = 'copyMove';
  showDragLabel(event, [entry]);
  startDragged([entry]);
  dragging = token;
  void window.viewer.remoteDrag({ type: 'start', token, sources: [entry.path] }).catch(report);
}

/** Says the drag this window started has ended, wherever it was dropped. */
export function endServerDrag(): void {
  const token = dragging;
  dragging = undefined;
  endDragged();
  if (token) void window.viewer.remoteDrag({ type: 'end', token }).catch(() => {});
}

/** Whether a drag over a plane is a drag of server items this window can take. */
export const serverDragOver = (types: readonly string[]): boolean =>
  types.includes(serverDragType) && available();

/**
 * What a drop does with the keys held: ⌥ copies, ⌘ moves, and otherwise items move within one
 * server and are copied anywhere else. `to` is `mac` or the server's saved connection.
 */
export const serverDropEffect = (
  types: readonly string[],
  to: string,
  keys: { altKey: boolean; metaKey: boolean },
): 'copy' | 'move' =>
  dropTransfer(
    types.includes(serverDragType) ? serverDragFrom(types) : types.length ? 'mac' : undefined,
    to,
    keys,
  );

/**
 * Drops the server items a drag holds into a folder, of this Mac or of a server, as one job.
 * `bytes` is what the drag said it carries, for the time the job has left.
 */
export async function dropServerItems(
  data: DataTransfer,
  destination: string,
  move: boolean,
  bytes?: number,
): Promise<void> {
  const token = data.getData(serverDragType);
  if (!token) throw new Error(serverClipboardProblems.dragEnded);
  const { job } = await window.viewer.remoteDrag({ type: 'drop', token, destination, move });
  expectBytes(job, bytes);
}

/** The files of this Mac a drop brings: Viewer's own drag of them, or Finder's. */
async function droppedFiles(data: DataTransfer): Promise<string[]> {
  const sources: unknown = data.types.includes(fileDrag)
    ? JSON.parse(data.getData(fileDrag))
    : await window.viewer.fileDropPaths(Array.from(data.files));
  if (
    !Array.isArray(sources) ||
    !sources.length ||
    sources.some((path) => typeof path !== 'string')
  )
    throw new Error(serverClipboardProblems.unread);
  if (sources.length > remoteLimits.transferSources) throw new Error(serverClipboardProblems.many);
  return sources as string[];
}

/**
 * Drops on a server plane: files of this Mac, from a plane of Viewer or from Finder, are copied
 * to the server, and items of a server are copied there, or moved within it. The folder under the
 * pointer, a row or a tile with `data-server-folder`, takes them, or else the plane's folder.
 * Only while the plane's server is connected.
 */
export function useServerDrop(place: () => { folder: string; server: string } | undefined) {
  const live = useRef(place);
  live.current = place;
  const highlighted = useRef<HTMLElement | null>(null);
  const activity = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const paint = useCallback((element: HTMLElement | null) => {
    if (highlighted.current === element) return;
    highlighted.current?.classList.remove('is-drop-target');
    highlighted.current = element;
    element?.classList.add('is-drop-target');
  }, []);
  const clear = useCallback(() => {
    clearTimeout(activity.current);
    activity.current = undefined;
    paint(null);
    hideDropHint(highlighted);
  }, [paint]);
  useEffect(() => {
    window.addEventListener('dragend', clear);
    window.addEventListener('blur', clear);
    return () => {
      clear();
      window.removeEventListener('dragend', clear);
      window.removeEventListener('blur', clear);
    };
  }, [clear]);
  const accepts = (types: readonly string[]) =>
    available() &&
    (types.includes(serverDragType) || types.includes(fileDrag) || types.includes(macFiles));
  const target = (event: DragEvent<HTMLElement>) => {
    const element =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-server-folder]')
        : null;
    const row = element && event.currentTarget.contains(element) ? element : null;
    return { element: row, folder: row?.dataset.serverFolder ?? live.current()?.folder };
  };
  return {
    onDragOver(event: DragEvent<HTMLElement>) {
      const here = live.current();
      if (!here || !accepts(event.dataTransfer.types)) {
        clear();
        return;
      }
      const { element, folder } = target(event);
      if (!folder) return;
      event.preventDefault();
      event.stopPropagation();
      // a drag from another app can end without a dragend in this window
      clearTimeout(activity.current);
      activity.current = setTimeout(clear, 1200);
      const effect = serverDropEffect(event.dataTransfer.types, here.server, event);
      // the desktop refuses these too: here the person sees it before letting go
      const refused = serverDragOver(event.dataTransfer.types)
        ? dropRefusal(folder, effect)
        : undefined;
      event.dataTransfer.dropEffect = refused ? 'none' : effect;
      paint(refused ? null : element);
      showDropHint(event, {
        plane: highlighted,
        effect,
        folder,
        from: serverDragFrom(event.dataTransfer.types),
        refused,
      });
    },
    onDragLeave(event: DragEvent<HTMLElement>) {
      const related = event.relatedTarget;
      if (related instanceof Node && event.currentTarget.contains(related)) return;
      clear();
    },
    async onDrop(event: DragEvent<HTMLElement>) {
      const here = live.current();
      if (!here || !accepts(event.dataTransfer.types)) return;
      event.preventDefault();
      event.stopPropagation();
      const { element, folder } = target(event);
      const bytes = droppedBytes(event.dataTransfer);
      if (folder) landDrop(event, element);
      clear();
      endDragged();
      if (!folder) return;
      forgetReportedDrop();
      const data = event.dataTransfer;
      const move = serverDropEffect(data.types, here.server, event) === 'move';
      try {
        if (data.types.includes(serverDragType)) {
          await dropServerItems(data, folder, move, bytes);
          return;
        }
        const sources = await droppedFiles(data);
        const job = await window.viewer.remoteOperate({
          type: move ? 'move' : 'copy',
          sources,
          destination: folder,
        });
        expectBytes(job, bytes);
      } catch (error) {
        reportDrop(error);
      }
    },
  };
}

import type { DragEvent } from 'react';
import type { FileEntry } from '@/domain/contracts';
import {
  dropTransfer,
  serverClipboardProblems,
  serverDragFrom,
  serverDragFromType,
  serverDragType,
} from '@/domain/remote/clipboard';
import { remoteLimits } from '@/domain/remote/limits';
import { parseRemoteLocation } from '@/domain/remote/location';
import { endDragged, startDragged } from '@/renderer/explorer/dragged';
import { getState, report } from '@/renderer/state/core';
import { expectBytes } from '@/renderer/state/transfer-pace';
import { showDragLabel } from '@/renderer/ui/DragLabel';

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
 * Starts a drag of server items: its data is an opaque token and the server's ID, and the items
 * themselves are held by the desktop under the token for a drop in any window of the person's. It
 * carries no file and no path, so nothing outside Viewer takes it for a file of this Mac.
 */
export function startServerDrag(event: DragEvent, entries: readonly FileEntry[]): void {
  const [first] = entries;
  if (!available() || !first) {
    event.preventDefault();
    return;
  }
  const token = crypto.randomUUID();
  const { connectionID } = parseRemoteLocation(first.path);
  event.dataTransfer.setData(serverDragType, token);
  event.dataTransfer.setData(serverDragFromType(connectionID), '');
  event.dataTransfer.effectAllowed = 'copyMove';
  showDragLabel(event, entries);
  startDragged(entries);
  dragging = token;
  // a row scrolled away, or left with its folder, tells the window nothing when its drag ends;
  // the pointer moves here again only then
  window.addEventListener('pointermove', pointerFree);
  const sources = entries.map((entry) => entry.path);
  void window.viewer.remoteDrag({ type: 'start', token, sources }).catch(report);
}

/** Says the drag this window started has ended, wherever it was dropped. */
export function endServerDrag(): void {
  const token = dragging;
  dragging = undefined;
  window.removeEventListener('pointermove', pointerFree);
  if (!token) return;
  endDragged();
  void window.viewer.remoteDrag({ type: 'end', token }).catch(() => {});
}
function pointerFree(event: PointerEvent): void {
  if (!event.buttons) endServerDrag();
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

/** Whether a server plane takes what is dragged over it: files of this Mac, or a server's items. */
export const serverTakesDrag = (types: readonly string[]): boolean =>
  available() &&
  (types.includes(serverDragType) || types.includes(fileDrag) || types.includes(macFiles));

/**
 * Drops into a folder of a server: files of this Mac, from a plane of Viewer or from Finder, or the
 * items of a server that a drag holds. `bytes` is what the drag said it carries.
 */
export async function dropOnServer(
  data: DataTransfer,
  destination: string,
  move: boolean,
  bytes?: number,
): Promise<void> {
  if (data.types.includes(serverDragType)) {
    await dropServerItems(data, destination, move, bytes);
    return;
  }
  const sources = await droppedFiles(data);
  const type = move ? 'move' : 'copy';
  expectBytes(await window.viewer.remoteOperate({ type, sources, destination }), bytes);
}

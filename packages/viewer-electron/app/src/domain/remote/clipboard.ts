import { z } from 'zod';
import { planePath } from '../schemas';
import { remoteLimits } from './limits';
import { connectionID, remoteLocation } from './location';

const count = (value: number) => value.toLocaleString('en-US');

/** Items of one server, as Copy holds them or a drag carries them: at most what a transfer names. */
const serverItems = z.array(remoteLocation).min(1).max(remoteLimits.transferSources);

/**
 * What a person's file window asks of the items copied on a server: `copy` holds them for a later
 * paste, `read` says what is held while the clipboard still has it, and `paste` copies or moves
 * what the clipboard has into a folder, of a server or of this Mac.
 */
export const remoteClipboardRequest = z.discriminatedUnion('type', [
  z.object({ type: z.literal('copy'), sources: serverItems }).strict(),
  z.object({ type: z.literal('read') }).strict(),
  z.object({ type: z.literal('paste'), destination: planePath, move: z.boolean() }).strict(),
]);
export type RemoteClipboardRequest = z.infer<typeof remoteClipboardRequest>;

export interface RemoteClipboardReply {
  /** What is held for a paste while the clipboard still has it: places on one server. */
  sources?: string[];
  /** The job a paste started. */
  job?: string;
}

/** A drag's token: opaque, made by the window the drag starts in. */
export const serverDragToken = z.uuid();

/**
 * A drag of server items, from the person's file windows: `start` holds its items under its
 * token, `end` says the drag ended in its window, and `drop` copies or moves them into a folder.
 */
export const remoteDragRequest = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), token: serverDragToken, sources: serverItems }).strict(),
  z.object({ type: z.literal('end'), token: serverDragToken }).strict(),
  z
    .object({
      type: z.literal('drop'),
      token: serverDragToken,
      destination: planePath,
      move: z.boolean(),
    })
    .strict(),
]);
export type RemoteDragRequest = z.infer<typeof remoteDragRequest>;

export interface RemoteDragReply {
  /** The job a drop started; none when the drop changes nothing. */
  job?: string;
}

/** The type a drag of server items carries: its token, and nothing of the items themselves. */
export const serverDragType = 'application/x-viewer-server-items';

const serverDragFromPrefix = 'application/x-viewer-server-from-';

/**
 * A second type, naming the server the dragged items are on by its saved connection's ID. A drop
 * target is shown a drag's types while it is over it, never its data, and shows a move within one
 * server.
 */
export const serverDragFromType = (connection: string): string => serverDragFromPrefix + connection;

/** The server a drag's items are on, from its types; none for a drag that names none. */
export function serverDragFrom(types: readonly string[]): string | undefined {
  for (const type of types) {
    if (!type.startsWith(serverDragFromPrefix)) continue;
    const id = type.slice(serverDragFromPrefix.length);
    if (connectionID.safeParse(id).success) return id;
  }
  return undefined;
}

/**
 * What a drop between this Mac and a server, between two servers or between folders of one does,
 * by where the items are and where they go (`mac` or a saved connection, as `transferSide` says).
 * As on this Mac, ⌥ copies and ⌘ moves. Otherwise items move within one server, as within one
 * disk, and are copied between this Mac and a server or between two servers, as Finder copies
 * between two disks. A drag that does not say where its items are is copied.
 */
export function dropTransfer(
  from: string | undefined,
  to: string,
  keys: { altKey: boolean; metaKey: boolean },
): 'copy' | 'move' {
  if (keys.altKey) return 'copy';
  if (keys.metaKey) return 'move';
  return from !== undefined && from === to ? 'move' : 'copy';
}

/** Why a copy, a paste or a drop with a server is refused before anything starts. */
export const serverClipboardProblems = {
  nothing: 'There is nothing to paste. Copy an item first.',
  picture:
    'A copied picture can’t be pasted on a server. Paste it into a folder of this Mac, then copy that file.',
  many: `Viewer copies or moves at most ${count(remoteLimits.transferSources)} items to or from a server at once.`,
  servers: 'Copy items of one server at a time.',
  unsaved: 'This server is no longer saved.',
  changed: 'The clipboard changed while Viewer copied. Copy the item again.',
  dragEnded: 'That drag has ended. Drag the item again.',
  unread: 'Viewer couldn’t read the dragged items. Drag them again.',
  notConnected: (name: string, server: string) =>
    `“${name}” is on ${server}, which is not connected. Connect to it, then paste again.`,
};

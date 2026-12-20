import { useEffect, useSyncExternalStore } from 'react';
import type { RemoteTrashReply, ServerTrashMove } from '../../domain/remote/contracts';
import { parseRemoteLocation } from '../../domain/remote/location';
import type { ServerTrashListing } from '../../domain/remote/trash';

// What a window knows of the moves to each server's Trash that can still be undone. Every answer
// about a server's Trash carries them, so a view never asks twice for what another just learned.

const none: readonly ServerTrashMove[] = [];
const moves = new Map<string, readonly ServerTrashMove[]>();
const asked = new Set<string>();
const listeners = new Set<() => void>();

function receive(connection: string, reply: RemoteTrashReply): RemoteTrashReply {
  moves.set(connection, reply.undoable);
  for (const listener of listeners) {
    listener();
  }
  return reply;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The moves on a server that can be undone, newest first: empty until the desktop has answered. */
export const serverMoves = (connection: string | undefined): readonly ServerTrashMove[] =>
  (connection && moves.get(connection)) || none;

/** A server's undoable moves, asked for once when a plane of that server first shows. */
export function useServerMoves(connection: string | undefined): readonly ServerTrashMove[] {
  useEffect(() => {
    if (!connection || asked.has(connection)) {
      return;
    }
    asked.add(connection);
    void window.viewer
      .remoteTrash({ type: 'undoable', connection })
      .then((reply) => receive(connection, reply))
      // a build or a window without servers has no moves to undo
      .catch(() => asked.delete(connection));
  }, [connection]);
  return useSyncExternalStore(subscribe, () => serverMoves(connection));
}

/** Moves one item of a server folder to the Trash of the account there. */
export async function moveToServerTrash(location: string): Promise<ServerTrashMove> {
  const { connectionID } = parseRemoteLocation(location);
  const reply = receive(connectionID, await window.viewer.remoteTrash({ type: 'move', location }));
  return reply.moved!;
}

/** Puts back what one move took to a server's Trash. */
export async function undoServerMove(connection: string, id: string): Promise<void> {
  receive(connection, await window.viewer.remoteTrash({ type: 'undo', id }));
}

export async function listServerTrash(connection: string): Promise<ServerTrashListing> {
  const reply = receive(connection, await window.viewer.remoteTrash({ type: 'list', connection }));
  return reply.listing ?? { items: [], more: 0 };
}

/** Puts one item of a server's Trash back where its record says it was. */
export async function putBackFromServerTrash(
  connection: string,
  root: string,
  name: string,
): Promise<ServerTrashListing> {
  const reply = receive(
    connection,
    await window.viewer.remoteTrash({ type: 'restore', connection, root, name }),
  );
  return reply.listing ?? { items: [], more: 0 };
}

/** For tests: a window that has asked nothing yet. */
export function forgetServerMoves(): void {
  moves.clear();
  asked.clear();
}

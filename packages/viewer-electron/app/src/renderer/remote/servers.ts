import { useEffect, useSyncExternalStore } from 'react';
import type {
  RemoteConnectionSnapshot,
  RemoteReply,
  RemoteRequest,
} from '../../domain/remote/contracts';
import type { RemoteConnectionState } from '../../domain/remote/status';
import { parseRemoteLocation, remoteScheme } from '../../domain/remote/location';
import { getState } from '../state/store';

export interface ServersState {
  /** Whether the saved servers have been asked for and answered. */
  loaded: boolean;
  /** Whether the desktop answered with servers at all: a build without them refuses. */
  available: boolean;
  connections: readonly RemoteConnectionSnapshot[];
}

let state: ServersState = { loaded: false, available: false, connections: [] };
let started = false;
const listeners = new Set<() => void>();

function receive(connections: readonly RemoteConnectionSnapshot[], available = true) {
  state = { loaded: true, available, connections };
  for (const listener of listeners) {
    listener();
  }
}

/** Asks for the saved servers once, the first time a window shows something of a server. */
export function startServers(): void {
  if (started || typeof window.viewer?.remote !== 'function') {
    return;
  }
  started = true;
  window.viewer.onEvent((event) => {
    if (event.type === 'remote') {
      receive(event.connections);
    }
  });
  // A build without server connections refuses the request, and a window given no list has none
  // either: both have no servers to show.
  void window.viewer
    .remote({ type: 'list' })
    .then((reply) => receive(reply.connections))
    .catch(() => receive([], false));
}

export function subscribeServers(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const serversSnapshot = (): ServersState => state;

const ignore = () => () => {};
const none: ServersState = { loaded: false, available: false, connections: [] };

/** The saved servers and their states. A window that shows no server never asks the desktop. */
export function useServers(wanted = true): ServersState {
  useEffect(() => {
    if (wanted) {
      startServers();
    }
  }, [wanted]);
  return useSyncExternalStore(
    wanted ? subscribeServers : ignore,
    wanted ? serversSnapshot : () => none,
  );
}

/** Whether this build connects to servers: the direct download, in a window of the person's. */
export const serversAvailable = (): boolean => getState().bootstrap.serversAvailable === true;

/** A request about the saved servers; its answer carries their states, which every view then has. */
export async function serverRequest(request: RemoteRequest): Promise<RemoteReply> {
  startServers();
  const reply = await window.viewer.remote(request);
  receive(reply.connections);
  return reply;
}

export function serverOf(
  location: string,
  connections: readonly RemoteConnectionSnapshot[],
): RemoteConnectionSnapshot | undefined {
  let id: string;
  try {
    id = parseRemoteLocation(location).connectionID;
  } catch {
    return undefined;
  }
  return connections.find((item) => item.connection.id === id);
}

/** States in which a server's folders can be listed. */
export const serverUsable = (state: RemoteConnectionState | undefined): boolean =>
  state === 'ready' || state === 'slow';

/** States in which Viewer is working toward a connection by itself. */
export const serverConnecting = (state: RemoteConnectionState | undefined): boolean =>
  state === 'connecting' || state === 'reconnecting';

/** Where a server's plane starts: its saved folder, else the folder the server starts in. */
export function serverStart(snapshot: RemoteConnectionSnapshot): string {
  const folder = snapshot.connection.startPath ?? snapshot.home ?? '/';
  return remoteScheme + snapshot.connection.id + folder;
}

/** `al@build-box`, or the host alone: how a server is told from another of the same name. */
export function serverAddress(snapshot: RemoteConnectionSnapshot): string {
  const { user, host, port } = snapshot.connection;
  return (user ? user + '@' : '') + host + (port && port !== 22 ? ':' + port : '');
}

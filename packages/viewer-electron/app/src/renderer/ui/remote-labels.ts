import { useEffect, useSyncExternalStore } from 'react';
import type { RemoteLabel, RemoteLabels } from '../../domain/files/path-label';
import type { RemoteConnectionSnapshot } from '../../domain/remote/contracts';
import { serversSnapshot, startServers, subscribeServers } from '../remote/servers';

let from: readonly RemoteConnectionSnapshot[] | undefined;
let labels: RemoteLabels = () => undefined;

/** One lookup per answer from the desktop, so a label re-renders only when the servers change. */
function current(): RemoteLabels {
  const { connections } = serversSnapshot();
  if (connections !== from) {
    from = connections;
    const named = new Map<string, RemoteLabel>(
      connections.map((item) => [
        item.connection.id,
        { host: item.connection.host, user: item.connection.user, home: item.home },
      ]),
    );
    labels = (id) => named.get(id);
  }
  return labels;
}

/** A local path's label never re-renders for a server connection's news. */
const ignore = () => () => {};
const none = () => undefined;

/**
 * How a window names its server connections (`al@build`), for a label that shows a server
 * location. A window that shows only local paths never asks the desktop.
 */
export function useRemoteLabels(remote: boolean): RemoteLabels | undefined {
  useEffect(() => {
    if (remote) startServers();
  }, [remote]);
  return useSyncExternalStore(remote ? subscribeServers : ignore, remote ? current : none);
}

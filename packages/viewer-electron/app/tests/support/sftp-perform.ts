import type { SFTPClient } from '@/desktop/remote/sftp/client';
import type { RemoteConnections } from '@/desktop/remote/connections';
import type { RemotePrimitive } from '@/desktop/remote/session';
import { remotePrimitive, RemoteRequestError } from '@/desktop/remote/primitives';
import { isTransferPrimitive, transferPrimitive } from '@/desktop/remote/transfer-primitives';

export interface PerformedRequests {
  perform: RemoteConnections['perform'];
  requests: RemotePrimitive[];
  /** Runs before a request reaches the server, to change the server under the caller. */
  before?: (request: RemotePrimitive) => Promise<void> | void;
}

/**
 * A connection's `perform` over one SFTP client: each request runs the steps the worker runs for
 * it, without ssh, a worker or lanes. `home` answers the starting folder for a server confined to
 * absolute paths, which cannot be asked where "." is.
 */
export function performOn(client: SFTPClient, home?: string): PerformedRequests {
  const performed: PerformedRequests = {
    requests: [],
    perform: async (_id, _lane, request, signal, _thumbnail, progress, pause) => {
      performed.requests.push(request);
      await performed.before?.(request);
      if (home && request.type === 'home') return { type: 'path', path: home };
      if (isTransferPrimitive(request))
        return transferPrimitive(request)(
          client,
          signal ?? new AbortController().signal,
          progress ?? (() => {}),
          undefined,
          pause,
        );
      return remotePrimitive(request)(
        client,
        signal ?? new AbortController().signal,
        progress,
        pause,
      );
    },
  };
  return performed;
}

/**
 * The connections of several servers by their ids, each over its own SFTP client: a copy from one
 * server to another reads on one client and writes on the other, as the worker does.
 */
export function performOnServers(
  servers: ReadonlyMap<string, { client: SFTPClient; home?: string }>,
): PerformedRequests {
  const performed: PerformedRequests = {
    requests: [],
    perform: async (id, _lane, request, signal, _thumbnail, progress, pause) => {
      performed.requests.push(request);
      await performed.before?.(request);
      const server = servers.get(id);
      if (!server)
        throw new RemoteRequestError('VIEWER_REMOTE_DISCONNECTED', 'Connect to this server first.');
      if (server.home && request.type === 'home') return { type: 'path', path: server.home };
      const aborted = signal ?? new AbortController().signal;
      if (isTransferPrimitive(request)) {
        const source = request.type === 'relay' ? servers.get(request.connection) : undefined;
        if (request.type === 'relay' && !source)
          throw new RemoteRequestError(
            'VIEWER_REMOTE_DISCONNECTED',
            'Connect to both servers first.',
          );
        return transferPrimitive(request)(
          server.client,
          aborted,
          progress ?? (() => {}),
          source?.client,
          pause,
        );
      }
      return remotePrimitive(request)(server.client, aborted, progress, pause);
    },
  };
  return performed;
}

import type { SFTPClient } from '../../src/desktop/remote/sftp/client';
import type { RemoteConnections } from '../../src/desktop/remote/connections';
import type { RemotePrimitive } from '../../src/desktop/remote/session';
import { remotePrimitive } from '../../src/desktop/remote/primitives';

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
    perform: async (_id, _lane, request, signal, _thumbnail, progress) => {
      performed.requests.push(request);
      await performed.before?.(request);
      if (home && request.type === 'home') return { type: 'path', path: home };
      return remotePrimitive(request)(client, signal ?? new AbortController().signal, progress);
    },
  };
  return performed;
}

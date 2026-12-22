import type { ApiHandlers } from './schemas';
import type { RemoteConnections, RemoteCaller } from '@/desktop/remote/connections';
import type { RemoteFolders } from '@/desktop/remote/folders';
import type { ServerTrash } from '@/desktop/remote/server-trash';
import type { RemoteSearch } from '@/desktop/remote/search';
import type { RemoteTerminals } from '@/desktop/remote/terminals';
import type { Operations } from '@/desktop/operations/operations';
import { remoteParent, remoteScheme } from '@/domain/remote/location';

/** What a route to a server service needs: the service, if this build has one, and who asks. */
export interface RemoteRoutePorts<Service> {
  service?: Service;
  caller(owner: number): RemoteCaller | undefined;
}

const personOnly = (message: string) =>
  Object.assign(new Error(message), { code: 'VIEWER_REMOTE_AGENT_REFUSED' });

const person = (caller: RemoteCaller | undefined): caller is RemoteCaller =>
  !!caller && caller.role !== 'agent' && !caller.agentDriven;

const unavailable = () =>
  Object.assign(new Error('Server connections are not available in this build.'), {
    code: 'VIEWER_REMOTE_DISABLED',
  });

/**
 * A file method's route to a server service: for the person's file windows only, checked before
 * the service is touched and again once it has answered.
 */
export async function remoteRoute<Service, Reply>(
  ports: RemoteRoutePorts<Service> | undefined,
  owner: number,
  work: (service: Service) => Promise<Reply> | Reply,
): Promise<Reply> {
  const allowed = () => {
    const caller = ports?.caller(owner);
    return person(caller) && caller.role === 'viewer';
  };
  if (!allowed()) {
    throw personOnly('Server folders are available only to the person using Viewer.');
  }
  if (!ports?.service) {
    throw unavailable();
  }
  const reply = await work(ports.service);
  if (!allowed()) {
    throw personOnly('The server connection window is no longer available.');
  }
  return reply;
}

/** Server connections answer the person's windows only, checked again after every await. */
export function createRemoteHandlers(ports: {
  remote?: RemoteConnections;
  caller(owner: number): RemoteCaller | undefined;
}): Pick<ApiHandlers, 'remote'> {
  return {
    remote: async ([request], owner) => {
      const caller = ports.caller(owner);
      if (!person(caller)) {
        throw personOnly('Server connections are available only to the person using Viewer.');
      }
      if (!ports.remote) {
        throw unavailable();
      }
      const reply = await ports.remote.request(request, caller);
      if (!person(ports.caller(owner))) {
        throw personOnly('The server connection window is no longer available.');
      }
      return reply;
    },
  };
}

/**
 * A file operation on a server starts here and nowhere else: from the person's file window, as a
 * job of the one operations queue. `operations` is absent in a build without server connections.
 */
export function createRemoteOperationHandlers(ports: {
  operations?: Pick<Operations, 'startRemote'>;
  caller(owner: number): RemoteCaller | undefined;
}): Pick<ApiHandlers, 'remoteOperate'> {
  return {
    remoteOperate: ([request], owner) =>
      remoteRoute({ service: ports.operations, caller: ports.caller }, owner, (operations) =>
        operations.startRemote(request),
      ),
  };
}

const at = (connection: string, file: string) => `${remoteScheme}${connection}${file}`;

/**
 * A server's Trash answers the person's file windows only: what it holds, and one item put back.
 * After a Put Back the folder the item returned to lists again at once, and the job that moved the
 * item there offers no Undo any more.
 */
export function createRemoteTrashHandlers(ports: {
  trash?: Pick<ServerTrash, 'list' | 'restore'>;
  folders?: Pick<RemoteFolders, 'refresh'>;
  operations?: Pick<Operations, 'remotePutBack'>;
  caller(owner: number): RemoteCaller | undefined;
}): Pick<ApiHandlers, 'remoteTrash'> {
  return {
    remoteTrash: ([request], owner) =>
      remoteRoute({ service: ports.trash, caller: ports.caller }, owner, async (trash) => {
        if (request.type === 'restore') {
          const { connection } = request;
          const restored = await trash.restore(connection, request.root, request.name);
          ports.folders?.refresh([remoteParent(at(connection, restored.to))]);
          // The item is back whatever becomes of the job's record: an Undo that is still offered
          // finds the item back and ends.
          await ports.operations?.remotePutBack(at(connection, restored.from)).catch(() => {});
        }
        return { listing: await trash.list(request.connection) };
      }),
  };
}

/** What Get Info asks of a server about one item, for the person's file windows only. */
export function createRemoteInformationHandlers(ports: {
  folders?: Pick<RemoteFolders, 'information'>;
  caller(owner: number): RemoteCaller | undefined;
}): Pick<ApiHandlers, 'remoteInformation'> {
  return {
    remoteInformation: ([request], owner) =>
      remoteRoute({ service: ports.folders, caller: ports.caller }, owner, (folders) =>
        folders.information(request.location),
      ),
  };
}

/**
 * A search for names under a server folder starts and stops here: from the person's file window,
 * whose reports go to that window alone. `search` is absent in a build without server connections.
 */
export function createRemoteSearchHandlers(ports: {
  search?: Pick<RemoteSearch, 'start' | 'stop'>;
  caller(owner: number): RemoteCaller | undefined;
}): Pick<ApiHandlers, 'remoteSearch'> {
  return {
    remoteSearch: ([request], owner) =>
      remoteRoute({ service: ports.search, caller: ports.caller }, owner, (search) => {
        if (request.type === 'start') search.start(owner, request);
        else search.stop(owner, request.id);
      }),
  };
}

/**
 * A terminal on a server starts here and nowhere else: from the person's file window, never from
 * an agent or a window an agent drives. `terminals` is absent in a build without server connections.
 */
export function createRemoteTerminalHandlers(ports: {
  terminals?: Pick<RemoteTerminals, 'start'>;
  caller(owner: number): RemoteCaller | undefined;
}): Pick<ApiHandlers, 'remoteTerminal'> {
  return {
    remoteTerminal: ([request], owner) =>
      remoteRoute({ service: ports.terminals, caller: ports.caller }, owner, (terminals) =>
        terminals.start(request, owner),
      ),
  };
}

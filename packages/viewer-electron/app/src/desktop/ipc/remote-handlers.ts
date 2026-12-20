import type { ApiHandlers } from './schemas';
import type { RemoteConnections, RemoteCaller } from '../remote/connections';
import type { RemoteFolders } from '../remote/folders';
import type { ServerTrash } from '../remote/server-trash';
import type { Operations } from '../operations/operations';
import type { ServerTrashMove } from '../../domain/remote/contracts';
import { remoteParent, remoteScheme } from '../../domain/remote/location';
import type { ServerTrashReceipt } from '../../domain/remote/trash';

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

const shown = (receipt: ServerTrashReceipt): ServerTrashMove => ({
  id: receipt.id,
  name: receipt.name,
  source: receipt.source,
  trashed: receipt.trashed,
});
const folderOf = (connection: string, file: string) =>
  remoteParent(`${remoteScheme}${connection}${file}`);

/**
 * A server's Trash answers the person's file windows only. After a move, an Undo or a Put Back,
 * the folder the item left or returned to lists again at once.
 */
export function createRemoteTrashHandlers(ports: {
  trash?: ServerTrash;
  folders?: Pick<RemoteFolders, 'refresh'>;
  caller(owner: number): RemoteCaller | undefined;
}): Pick<ApiHandlers, 'remoteTrash'> {
  return {
    remoteTrash: ([request], owner) =>
      remoteRoute({ service: ports.trash, caller: ports.caller }, owner, async (trash) => {
        const undoable = async (connection: string) =>
          (await trash.undoable(connection)).map(shown);
        switch (request.type) {
          case 'move': {
            const receipt = await trash.trash(request.location);
            ports.folders?.refresh([remoteParent(request.location)]);
            return { moved: shown(receipt), undoable: await undoable(receipt.connection) };
          }
          case 'undo': {
            // the receipt names its server and folder: read before the Undo forgets it
            const receipt = await trash.receipt(request.id);
            await trash.undo(request.id);
            if (!receipt) return { undoable: [] };
            ports.folders?.refresh([folderOf(receipt.connection, receipt.source)]);
            return { undoable: await undoable(receipt.connection) };
          }
          case 'undoable':
            return { undoable: await undoable(request.connection) };
          case 'list':
            return {
              listing: await trash.list(request.connection),
              undoable: await undoable(request.connection),
            };
          case 'restore': {
            const original = await trash.restore(request.connection, request.root, request.name);
            ports.folders?.refresh([folderOf(request.connection, original)]);
            return {
              listing: await trash.list(request.connection),
              undoable: await undoable(request.connection),
            };
          }
        }
      }),
  };
}

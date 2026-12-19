import type { ApiHandlers } from './schemas';
import type { RemoteConnections, RemoteCaller } from '../remote/connections';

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

import type { RemoteConnectionSnapshot } from '../../domain/remote/contracts';
import type { SFTPAddress } from '../../domain/remote/address';
import { remoteScheme } from '../../domain/remote/location';
import type { WorkspaceController } from '../workspace/context';
import { openServerFolder } from './open';
import {
  serverConnecting,
  serverRequest,
  serversAvailable,
  serverStart,
  serverUsable,
} from './servers';

/** A saved server an SSH address names: the same host, port and, when the address has one, user. */
export function savedServerFor(
  address: Pick<SFTPAddress, 'host' | 'user' | 'port'>,
  connections: readonly RemoteConnectionSnapshot[],
): RemoteConnectionSnapshot | undefined {
  const port = (value: number | undefined) => value ?? 22;
  return connections.find(
    ({ connection }) =>
      connection.host.toLowerCase() === address.host.toLowerCase() &&
      port(connection.port) === port(address.port) &&
      (address.user === undefined || connection.user === address.user),
  );
}

/**
 * Connect to Server: a file-sharing address is the system's to mount; an SSH address or a saved
 * server's name opens that server's folder in a files plane, connecting first. Viewer saves a
 * server only in Settings, so an address it does not know says where to add it.
 */
export async function connectToServer(
  input: string,
  workspace: Pick<WorkspaceController, 'open' | 'focusPane'>,
): Promise<void> {
  const text = input.trim();
  const ssh = /^(?:ssh|sftp):/i.test(text);
  if (!serversAvailable()) {
    if (ssh) {
      throw new Error('Folders on SSH servers open in the direct download of Viewer.');
    }
    await window.viewer.connectServer(text);
    return;
  }
  const reply = await serverRequest({ type: 'resolve-address', address: text });
  const address = reply.address;
  if (!address || address.kind === 'share' || address.kind === 'webdav') {
    await window.viewer.connectServer(text);
    return;
  }
  if (address.kind === 'unknown-name') {
    throw new Error(
      `No saved server is named “${address.name}”. Enter an address such as ssh://user@host, or add the server in Settings → Servers.`,
    );
  }
  const saved =
    address.kind === 'saved'
      ? reply.connections.find((item) => item.connection.name === address.name)
      : savedServerFor(address, reply.connections);
  if (!saved) {
    throw new Error(
      address.kind === 'sftp'
        ? `${address.host} is not a saved server yet. Add it in Settings → Servers, then connect: Viewer saves servers only there.`
        : 'That server is no longer saved.',
    );
  }
  let latest = saved;
  if (!serverUsable(saved.state) && !serverConnecting(saved.state)) {
    const connected = await serverRequest({ type: 'connect', id: saved.connection.id });
    latest =
      connected.connections.find((item) => item.connection.id === saved.connection.id) ?? saved;
  }
  const folder = address.kind === 'sftp' && address.path ? address.path : undefined;
  await openServerFolder(
    folder ? remoteScheme + latest.connection.id + folder : serverStart(latest),
    workspace,
  );
}

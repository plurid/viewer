import { tr } from '@/domain/language/text';
import type { RemoteConnectionSnapshot } from '@/domain/remote/contracts';
import type { SFTPAddress } from '@/domain/remote/address';
import { remoteScheme } from '@/domain/remote/location';
import { webdavAddress } from '@/domain/remote/webdav';
import type { WebDAVMountReply } from '@/domain/remote/webdav';
import { getState } from '@/renderer/state/store';
import type { WorkspaceController } from '@/renderer/workspace/context';
import { openWorkspacePath } from '@/renderer/workspace/open-path';
import { openServerFolder } from './open';
import {
  serverConnecting,
  serverRequest,
  serversAvailable,
  serversSnapshot,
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
 * Mounts an https:// WebDAV address through macOS, which asks for the name and password, then
 * opens the volume as the Volumes list opens one; a folder mounted already is opened as it is.
 * `signal`, the Connect dialog closing, ends the attempt and leaves the window as it was.
 */
async function mountWebDAV(
  text: string,
  workspace: Pick<WorkspaceController, 'open' | 'focusPane'>,
  signal?: AbortSignal,
): Promise<void> {
  const address = webdavAddress(text);
  if (signal?.aborted) {
    return;
  }
  const cancel = () => void window.viewer.remoteMount({ type: 'cancel' }).catch(() => {});
  signal?.addEventListener('abort', cancel, { once: true });
  let mounted: WebDAVMountReply | undefined;
  try {
    mounted = await window.viewer.remoteMount({ type: 'mount', address: address.url });
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
  if (!mounted || signal?.aborted) {
    return;
  }
  await openWorkspacePath(
    mounted.path,
    { paneID: getState().activePane || undefined, directory: true },
    workspace,
  );
}

/**
 * Connect to Server: a file-sharing address is the system's to mount; an https:// WebDAV address
 * Viewer mounts through the system and opens; an SSH address or a saved server's name opens that
 * server's folder in a files plane, connecting first. Viewer saves a server only in Settings, so
 * an address it does not know says where to add it.
 */
export async function connectToServer(
  input: string,
  workspace: Pick<WorkspaceController, 'open' | 'focusPane'>,
  signal?: AbortSignal,
): Promise<void> {
  const text = input.trim();
  const ssh = /^(?:ssh|sftp):/i.test(text);
  if (!serversAvailable()) {
    if (ssh) {
      throw new Error(tr('Folders on SSH servers open in the direct download of Viewer.'));
    }
    await window.viewer.connectServer(text);
    return;
  }
  // read here, so a name or password typed into a WebDAV address never leaves this window; a
  // saved server's exact name still comes first, as it does for every address
  const named = serversSnapshot().connections.some((item) => item.connection.name === text);
  if (!named && /^(?:https?|webdav|davs):/i.test(text)) {
    await mountWebDAV(text, workspace, signal);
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
      tr(
        'No saved server is named “{name}”. Enter an address such as ssh://user@host, or add the server in Settings → Servers.',
        { name: address.name },
      ),
    );
  }
  const saved =
    address.kind === 'saved'
      ? reply.connections.find((item) => item.connection.name === address.name)
      : savedServerFor(address, reply.connections);
  if (!saved) {
    throw new Error(
      address.kind === 'sftp'
        ? tr(
            '{host} is not a saved server yet. Add it in Settings → Servers, then connect: Viewer saves servers only there.',
            { host: address.host },
          )
        : tr('That server is no longer saved.'),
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

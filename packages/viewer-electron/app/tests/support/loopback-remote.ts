import { mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { vi } from 'vitest';
import { RemoteConnections } from '../../src/desktop/remote/connections';
import type { RemoteCaller } from '../../src/desktop/remote/connections';
import { remoteScheme } from '../../src/domain/remote/location';
import { temporaryRoot } from '../../tools/temporary';
import type { LoopbackSSHD } from './loopback-sshd';

/** The window that connects: a file window of the person's. */
export const loopbackOwner = 1;

/** Settings, the one window that saves a server. */
const settings: RemoteCaller = { owner: 2, role: 'settings', agentDriven: false };

export interface LoopbackConnection {
  remote: RemoteConnections;
  /** The saved server's connection ID. */
  id: string;
  /** A path on the server as a plane names it: `viewer-sftp://<id><path>`. */
  at(file: string): string;
}

/**
 * Viewer's connections with one server saved for a loopback sshd and connected to it, as a person
 * connects from a file window. The key has no passphrase and the host key is known, so nothing is
 * asked. It turns servers on (`VIEWER_REMOTE=1`) for the test, which unstubs it afterwards; the
 * caller closes the connections when it is done.
 */
export async function connectLoopback(
  sshd: LoopbackSSHD,
  worker: string,
): Promise<LoopbackConnection> {
  vi.stubEnv('VIEWER_REMOTE', '1');
  const data = await temporaryRoot('viewer-sshd-data-');
  // control sockets need a short parent: macOS allows 104 bytes for a socket path
  const sockets = path.join(sshd.root, 's' + Math.random().toString(36).slice(2, 6));
  await mkdir(sockets, { mode: 0o700 });
  const remote = new RemoteConnections({
    dataPath: data,
    worker,
    // no question is expected: one would be refused, and the test would say so
    helper: path.join(sshd.root, 'no-askpass'),
    backend: 'thread',
    sshExecutable: sshd.ssh,
    temporaryDirectory: sockets,
    prompt: async () => null,
    event: () => {},
  });
  const id = 'sshd' + Math.random().toString(36).slice(2, 8);
  try {
    await remote.request(
      {
        type: 'save',
        connection: {
          id,
          name: 'Loopback',
          host: '127.0.0.1',
          port: sshd.port,
          user: os.userInfo().username,
          identityFile: sshd.identityFile,
          autoConnect: false,
          sshConfig: 'not-asked',
        },
      },
      settings,
    );
    await remote.connect(id, loopbackOwner);
    // a sign-in that failed leaves a state, not an error: say so here, not in a later request
    const state = remote.snapshot().find((item) => item.connection.id === id)?.state;
    if (state !== 'ready') {
      throw new Error(`The loopback server is ${state ?? 'not saved'}; see ${sshd.log}`);
    }
  } catch (error) {
    await remote.close();
    throw error;
  }
  return { remote, id, at: (file) => remoteScheme + id + file };
}

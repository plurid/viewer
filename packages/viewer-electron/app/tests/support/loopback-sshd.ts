import { execFileSync, spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { temporaryRoot } from '../../tools/temporary';

export interface LoopbackSSHDOptions {
  /** Whether a session may have a terminal (`PermitTTY`). */
  tty: boolean;
  /** What every session's environment holds besides the server's own (`SetEnv`). */
  environment?(home: string): Record<string, string>;
  /**
   * Another key the server takes, `id_locked` in the folder, locked with this passphrase: a
   * sign-in with it asks. None by default.
   */
  lockedKey?: string;
  /**
   * Whether the client's known hosts file holds the server's key, so connecting asks nothing about
   * it. Without it the first connection asks to trust the key. Known by default.
   */
  knownHost?: boolean;
  /**
   * Hosts of the client's configuration for a jump: `jumpbox` is this same server, which then
   * forwards TCP for it, and `jumpclosed` a port of 127.0.0.1 where nothing listens. None by
   * default, and the server forwards nothing.
   */
  jumpHosts?: boolean;
  /** A second host key, `other` in the folder, the server never shows: a changed key's. */
  otherHostKey?: boolean;
}

export interface LoopbackSSHD {
  root: string;
  port: number;
  /** The folder SFTP starts in. */
  home: string;
  /** `/usr/bin/ssh` with this server's client configuration, as Viewer's `sshExecutable`. */
  ssh: string;
  /** The client configuration `ssh` passes with `-F`. */
  config: string;
  /** The client's known hosts file. */
  knownHosts: string;
  /** A key without a passphrase: once the server's key is known, connecting asks nothing. */
  identityFile: string;
  log: string;
  /** How many times the server accepted a sign-in. */
  signIns(): number;
  stop(): Promise<void>;
}

const keygen = (...args: string[]) =>
  execFileSync('/usr/bin/ssh-keygen', ['-q', ...args], { stdio: 'ignore' });

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
    });
  });
}

async function listening(port: number, log: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const open = await new Promise<boolean>((resolve) => {
      const socket = connect(port, '127.0.0.1');
      socket.once('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('error', () => resolve(false));
    });
    if (open) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('The scratch sshd did not start; see ' + log);
}

/**
 * A temporary `sshd` on 127.0.0.1 for this account alone: keys made for the run, sign-in by key
 * only, no forwarding but for a jump host. Its folder is kept, as every test folder is; `stop`
 * ends the server.
 */
export async function startLoopbackSSHD(options: LoopbackSSHDOptions): Promise<LoopbackSSHD> {
  // Sockets need a short parent: macOS allows 104 bytes for a socket path.
  const root = await temporaryRoot('viewer-sshd-', '/private/tmp');
  const home = path.join(root, 'home');
  await mkdir(home, { recursive: true });
  keygen('-t', 'ed25519', '-N', '', '-C', 'viewer-test-host', '-f', path.join(root, 'host'));
  if (options.otherHostKey) {
    keygen(
      '-t',
      'ed25519',
      '-N',
      '',
      '-C',
      'viewer-test-other-host',
      '-f',
      path.join(root, 'other'),
    );
  }
  if (options.lockedKey !== undefined) {
    keygen(
      '-t',
      'ed25519',
      '-N',
      options.lockedKey,
      '-C',
      'viewer-test-locked',
      '-f',
      path.join(root, 'id_locked'),
    );
  }
  keygen('-t', 'ed25519', '-N', '', '-C', 'viewer-test-plain', '-f', path.join(root, 'id_plain'));
  const authorized = [
    ...(options.lockedKey === undefined ? [] : ['id_locked.pub']),
    'id_plain.pub',
  ].map((key) => readFileSync(path.join(root, key), 'utf8'));
  await writeFile(path.join(root, 'authorized_keys'), authorized.join(''));
  const port = await freePort();
  const closedPort = options.jumpHosts ? await freePort() : undefined;
  const log = path.join(root, 'sshd.log');
  const environment = Object.entries(options.environment?.(home) ?? {});
  await writeFile(
    path.join(root, 'sshd_config'),
    [
      'ListenAddress 127.0.0.1',
      'Port ' + port,
      'HostKey ' + path.join(root, 'host'),
      'PidFile ' + path.join(root, 'sshd.pid'),
      'AuthorizedKeysFile ' + path.join(root, 'authorized_keys'),
      'AllowUsers ' + os.userInfo().username,
      'UsePAM no',
      'StrictModes no',
      'PubkeyAuthentication yes',
      'PasswordAuthentication no',
      'KbdInteractiveAuthentication no',
      'PermitUserRC no',
      'PermitUserEnvironment no',
      'PermitTTY ' + (options.tty ? 'yes' : 'no'),
      'PrintMotd no',
      'PrintLastLog no',
      'AllowAgentForwarding no',
      // a jump through `jumpbox` is a forward by this same server
      'AllowTcpForwarding ' + (options.jumpHosts ? 'yes' : 'no'),
      'X11Forwarding no',
      'UseDNS no',
      'LogLevel VERBOSE',
      ...environment.map(([name, value]) => `SetEnv ${name}=${value}`),
      'Subsystem sftp internal-sftp -d ' + home,
      '',
    ].join('\n'),
  );
  const [type, key] = readFileSync(path.join(root, 'host.pub'), 'utf8').split(' ');
  const knownHosts = path.join(root, 'known_hosts');
  await writeFile(
    knownHosts,
    options.knownHost === false ? '' : `[127.0.0.1]:${port} ${type} ${key}\n`,
  );
  const jumps =
    closedPort === undefined
      ? []
      : [
          'Host jumpbox',
          '  HostName 127.0.0.1',
          '  Port ' + port,
          '  IdentityFile ' + path.join(root, 'id_plain'),
          'Host jumpclosed',
          '  HostName 127.0.0.1',
          '  Port ' + closedPort,
        ];
  const config = path.join(root, 'ssh_config');
  await writeFile(
    config,
    [
      ...jumps,
      'Host *',
      '  UserKnownHostsFile ' + knownHosts,
      '  GlobalKnownHostsFile /dev/null',
      '  IdentitiesOnly yes',
      '  IdentityAgent none',
      '  AddKeysToAgent no',
      '  UseKeychain no',
      '  UpdateHostKeys no',
      '  HashKnownHosts no',
      '  CheckHostIP no',
      '',
    ].join('\n'),
  );
  const ssh = path.join(root, 'ssh');
  await writeFile(
    ssh,
    "#!/bin/sh\nexec /usr/bin/env -u SSH_AUTH_SOCK /usr/bin/ssh -F '" + config + '\' "$@"\n',
    { mode: 0o700 },
  );
  const logFile = openSync(log, 'a');
  const sshd = spawn('/usr/sbin/sshd', ['-D', '-e', '-f', path.join(root, 'sshd_config')], {
    stdio: ['ignore', 'ignore', logFile],
  });
  closeSync(logFile);
  const stop = async () => {
    if (sshd.exitCode !== null || sshd.signalCode !== null) {
      return;
    }
    const stopped = new Promise((resolve) => sshd.once('exit', resolve));
    sshd.kill('SIGTERM');
    await stopped;
  };
  try {
    await listening(port, log);
  } catch (error) {
    await stop();
    throw error;
  }
  return {
    root,
    port,
    home,
    ssh,
    config,
    knownHosts,
    identityFile: path.join(root, 'id_plain'),
    log,
    signIns: () => (readFileSync(log, 'utf8').match(/Accepted publickey/g) ?? []).length,
    stop,
  };
}

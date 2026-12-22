/**
 * A throwaway SSH server in a container for `pnpm try`: Debian's own OpenSSH with the review's
 * sample site, on a port of 127.0.0.1 only. Viewer reaches it through a stand-in for ssh, the Mac's
 * `/usr/bin/ssh` with a configuration of its own, so the person's `~/.ssh` is neither read nor
 * written. The container goes when it stops, with everything in it.
 */
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { lutimes, mkdir, readFile, symlink, truncate, utimes, writeFile } from 'node:fs/promises';
import type { Buffer } from 'node:buffer';
import { connect, createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { serverTree } from '@tools/review/samples';

const run = promisify(execFile);
const image = 'viewer-try-server';
const label = 'com.plurid.viewer.try';
const imageFolder = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server');
export const tryAccount = 'al';

/** How the server lets the account in, and what this Mac knows of its key beforehand. */
export interface TryServerOptions {
  signIn: 'key' | 'passphrase' | 'password';
  hostKey: 'known' | 'new' | 'changed';
}

export interface TryServer {
  /** The stand-in for ssh Viewer starts with, by its full path. */
  ssh: string;
  /** The account's password, made for this container. */
  password: string;
  /** The passphrase of its key, when the key has one. */
  passphrase: string;
  /** The command that opens a shell on the server beside Viewer, as the account. */
  terminal: string;
  /** Runs a shell line on the server as root and gives what it printed. */
  shell(line: string): Promise<string>;
  /** Stops answering, as a server whose network went away does; `restore` answers again. */
  cut(): Promise<void>;
  restore(): Promise<void>;
  stop(): Promise<void>;
}

/** Runs docker, with `input` on its standard input. */
async function docker(args: readonly string[], input?: string | Buffer): Promise<string> {
  const started = run('docker', [...args], { maxBuffer: 16 * 1024 * 1024 });
  started.child.stdin?.end(input);
  return (await started).stdout.trim();
}

/** What stands between this Mac and a container, in words; undefined when nothing does. */
export async function dockerProblem(): Promise<string | undefined> {
  try {
    await run('docker', ['info', '--format', '{{.ServerVersion}}'], { timeout: 15_000 });
    return undefined;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? 'Docker is not installed. The server situations need it.'
      : 'Docker is not running. Start Docker Desktop, then run this again.';
  }
}

/** Writes the sample site as files, for the container: large ones have holes, not bytes. */
async function writeTree(root: string): Promise<void> {
  const place = (item: { path: string }) => path.join(root, item.path);
  for (const item of serverTree) {
    const file = place(item);
    if (item.kind === 'directory') await mkdir(file, { recursive: true });
    else if (item.kind === 'link') await symlink(item.target, file);
    else if ('parts' in item) {
      let offset = 0;
      await writeFile(file, '');
      for (const part of item.parts) {
        const bytes = 'fill' in part ? undefined : Uint8Array.from(atob(part.base64), code);
        if (bytes) await writeFile(file, bytes, { flag: 'a' });
        offset += 'fill' in part ? part.fill : bytes!.length;
        await truncate(file, offset);
      }
    } else if ('base64' in item) await writeFile(file, item.base64, 'base64');
    else await writeFile(file, 'text' in item ? item.text : ' '.repeat(item.bytes));
  }
  // folders last: writing into one changes its date
  for (const item of [...serverTree].reverse())
    await (item.kind === 'link' ? lutimes : utimes)(place(item), item.modified, item.modified);
}
const code = (character: string) => character.charCodeAt(0);

/** Sends a folder's contents to the container's root, with their dates and links. */
async function sendTree(container: string, folder: string): Promise<void> {
  const tar = spawn('/usr/bin/tar', ['--no-xattrs', '--no-mac-metadata', '-cf', '-', 'srv'], {
    cwd: folder,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  // a folder's date is set last: files still to come would change it
  const options = ['--no-same-owner', '--delay-directory-restore'];
  const target = ['exec', '-i', container, 'tar', ...options, '-xpf', '-', '-C', '/'];
  const extract = spawn('docker', target, { stdio: [tar.stdout, 'ignore', 'inherit'] });
  const ended = (child: typeof tar | typeof extract) =>
    new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      // not `close`: tar's pipe belongs to docker, so this process never sees it close
      child.once('exit', resolve);
    });
  const [packed, unpacked] = await Promise.all([ended(tar), ended(extract)]);
  if (packed || unpacked) throw new Error('The sample site did not reach the test server.');
}

/** What the sign-in, folder and name checks need beside the site, in the account's home. */
const extras = [
  'mkdir -p /home/al/viewer-checks/one/two/three /home/al/viewer-checks/.hidden',
  'cd /home/al/viewer-checks',
  'printf "Raport\\n" > "Raport ș 100%.txt"',
  'mkdir closed && printf "closed\\n" > closed/notes.txt',
  'ln -s one "link to one" && ln -s . "link to itself"',
  'chown -h -R al:al /srv/site /home/al/viewer-checks && chmod 000 closed',
].join(' && ');

function closedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(typeof address === 'object' && address ? address.port : 1));
    });
  });
}

/** Whether something that speaks SSH answers on `port`: a container's port opens before sshd. */
const answersSSH = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect(port, '127.0.0.1');
    const done = (answer: boolean) => {
      socket.destroy();
      resolve(answer);
    };
    socket.setTimeout(1000, () => done(false));
    socket.once('data', (bytes) => done(bytes.toString('latin1').startsWith('SSH-')));
    socket.once('error', () => done(false));
    socket.once('close', () => done(false));
  });

/**
 * The client's configuration. The sample servers' names lead to the container, or to a port where
 * nothing listens, and never to a name of the network.
 */
export function clientConfiguration(options: {
  root: string;
  port: number;
  closed: number;
  identity?: string;
}): string {
  const { root, port, closed, identity } = options;
  const here = (name: string, target: number) => [
    `Host ${name}`,
    '  HostName 127.0.0.1',
    `  Port ${target}`,
    `  HostKeyAlias ${name}`,
  ];
  return [
    ...here('build-box', port),
    // reached through the jump host, so by the port the server has inside its container
    ...here('changed-box', 22),
    ...here('bastion.example.com', port),
    ...here('unreachable-box', closed),
    'Host *',
    `  User ${tryAccount}`,
    `  UserKnownHostsFile "${path.join(root, 'known_hosts')}"`,
    '  GlobalKnownHostsFile /dev/null',
    ...(identity
      ? [`  IdentityFile "${identity}"`]
      : ['  IdentityFile none', '  PubkeyAuthentication no']),
    '  IdentitiesOnly yes',
    '  IdentityAgent none',
    '  AddKeysToAgent no',
    '  UseKeychain no',
    '  UpdateHostKeys no',
    // as macOS's own configuration has it
    '  SendEnv LANG LC_*',
    '  HashKnownHosts no',
    '  CheckHostIP no',
    '',
  ].join('\n');
}

const keygen = (file: string, passphrase: string) =>
  run('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', passphrase, '-C', 'try', '-f', file]);

/** Starts the server. `root` is the run's own folder: its keys and client files are kept there. */
export async function startTryServer(root: string, options: TryServerOptions): Promise<TryServer> {
  await mkdir(root, { recursive: true });
  await docker(['build', '--quiet', '--tag', image, imageFolder]);
  const container = 'viewer-try-' + randomBytes(4).toString('hex');
  await docker([
    ...['run', '--detach', '--rm', '--label', label, '--name', container],
    ...['--publish', '127.0.0.1::22', image],
  ]);
  const stop = async () => void (await docker(['stop', '-t', '1', container]).catch(() => ''));
  try {
    const shell = (line: string, input?: string) =>
      docker(['exec', '-i', container, 'sh', '-c', line], input);
    const port = Number(
      (await docker(['port', container, '22'])).split('\n')[0]!.split(':').at(-1),
    );
    const password = randomBytes(6).toString('hex');
    const passphrase = randomBytes(6).toString('hex');
    const identity = path.join(root, 'id_try');
    const tree = path.join(root, 'tree');
    await Promise.all([
      keygen(identity, options.signIn === 'passphrase' ? passphrase : ''),
      keygen(path.join(root, 'other_host'), ''),
      writeTree(tree).then(() => sendTree(container, tree)),
      shell('chpasswd', `${tryAccount}:${password}\n`),
    ]);
    await shell(extras);
    if (options.signIn !== 'password')
      await shell(
        'umask 077 && cat > /home/al/.ssh/authorized_keys && chown al:al /home/al/.ssh/authorized_keys',
        await readFile(identity + '.pub', 'utf8'),
      );
    for (let attempt = 0; !(await answersSSH(port)); attempt++) {
      if (attempt === 50) throw new Error('The test server did not start answering.');
      await delay(100);
    }
    const hostKey = (await shell('cat /etc/ssh/try_host.pub')).split(' ').slice(0, 2).join(' ');
    const otherKey = (await readFile(path.join(root, 'other_host.pub'), 'utf8'))
      .split(' ')
      .slice(0, 2)
      .join(' ');
    const known = {
      known: `build-box ${hostKey}\n`,
      new: '',
      changed: `build-box ${otherKey}\n`,
    }[options.hostKey];
    // Staging, behind the jump host, is there for the jump-host check
    await writeFile(
      path.join(root, 'known_hosts'),
      `${known}changed-box ${hostKey}\nbastion.example.com ${hostKey}\n`,
    );
    const config = path.join(root, 'ssh_config');
    await writeFile(
      config,
      clientConfiguration({
        root,
        port,
        closed: await closedPort(),
        identity: options.signIn === 'password' ? undefined : identity,
      }),
    );
    const ssh = path.join(root, 'ssh');
    const quoted = "'" + config.replaceAll("'", "'\\''") + "'";
    await writeFile(
      ssh,
      `#!/bin/sh\nexec /usr/bin/env -u SSH_AUTH_SOCK /usr/bin/ssh -F ${quoted} "$@"\n`,
      { mode: 0o700 },
    );
    return {
      ssh,
      password,
      passphrase,
      terminal: `docker exec -it ${container} su - ${tryAccount}`,
      shell: (line) => shell(line),
      cut: async () => void (await docker(['pause', container])),
      restore: async () => void (await docker(['unpause', container])),
      stop: async () => {
        // a paused container does not stop
        await docker(['unpause', container]).catch(() => '');
        await stop();
      },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

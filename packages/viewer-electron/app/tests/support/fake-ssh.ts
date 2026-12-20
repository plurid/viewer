import { appendFileSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { Duplex } from 'node:stream';
import { FakeSFTPServer } from './fake-sftp-server';
import type { FakeNode, FakeNodeKind } from './fake-sftp-server';
import { changedKeyStderr } from './ssh-error-samples';

// A stand-in for /usr/bin/ssh that never touches the network. It logs its argv and keeps the
// masters it "started" in a state file beside the log, as OpenSSH keeps them behind their
// control sockets: a master started with `-M` as well as ControlMaster=yes runs in `ask` mode,
// which refuses sessions and `-O exit` without a confirmation, as the real one does.

type MasterMode = 'running' | 'ask' | 'gone';

const args = process.argv.slice(2);
const host = args[args.indexOf('--') + 1]!;
const controlPath = args[args.indexOf('-S') + 1]!;
const command = args.includes('-O')
  ? args[args.indexOf('-O') + 1]!
  : args.includes('-s')
    ? 'sftp'
    : 'master';
const log = process.env.VIEWER_FAKE_SSH_LOG!;
const stateFile = log + '.masters';
// OpenSSH writes CRLF line endings to standard error.
const fail = (message: string) => {
  process.stderr.write(message.replace(/\r?\n/g, '\r\n'));
  process.exitCode = 255;
};

/** An item the fake server holds besides its two own, for a run that shows a folder. */
interface TreeItem {
  path: string;
  kind: 'directory' | 'file' | 'link';
  /** A file's size: that many spaces. */
  bytes?: number;
  /** A file's text, in place of spaces. */
  text?: string;
  /** Where a link points. */
  target?: string;
  /** Seconds since 1970. */
  modified?: number;
}

interface Mode {
  tree?: TreeItem[];
  /**
   * One tree for every channel, kept beside the log, as the channels of a real server see one
   * disk. Without it each channel has a tree of its own, and sees nothing another one made.
   */
  shared?: boolean;
  failure?: string;
  prompt?: boolean;
  hostKey?: boolean;
  hang?: boolean;
  drop?: boolean;
  /** The master has ended: checks fail and channels find no socket. */
  checkDrop?: boolean;
  /** `ssh -f` exits 0 but never created the socket. */
  noSocket?: boolean;
}

let mode: Mode = {};
try {
  mode = JSON.parse(readFileSync(log + '.mode', 'utf8')) as Mode;
} catch {
  /* Tests opt in to a failure mode. */
}
if (host === 'prompt-box') mode.prompt = true;
if (host === 'changed-box') mode.failure = changedKeyStderr;
if (host === 'auth-box') mode.failure = 'Permission denied (publickey,password).\n';
if (host === 'unreachable-box')
  mode.failure = 'ssh: connect to host unreachable-box port 22: Connection refused\n';

function masters(): Record<string, MasterMode> {
  try {
    return JSON.parse(readFileSync(stateFile, 'utf8')) as Record<string, MasterMode>;
  } catch {
    return {};
  }
}

function setMaster(value: MasterMode): void {
  writeFileSync(stateFile, JSON.stringify({ ...masters(), [controlPath]: value }), { mode: 0o600 });
}

const option = (name: string) =>
  args.find((value) => value.startsWith(name + '='))?.slice(name.length + 1);
const askMode =
  args.includes('-M') && ['yes', 'ask', 'auto', 'autoask'].includes(option('ControlMaster') ?? '');
const master: MasterMode | undefined = mode.checkDrop ? 'gone' : masters()[controlPath];

appendFileSync(
  log,
  JSON.stringify({
    host,
    command,
    args,
    batch: args.includes('BatchMode=yes'),
    askpass: process.env.SSH_ASKPASS,
    tokenPresent: !!process.env.VIEWER_ASKPASS_TOKEN,
    environment: Object.keys(process.env).sort(),
    ...(command === 'master' ? { controlMaster: askMode ? 'ask' : option('ControlMaster') } : {}),
  }) + '\n',
  { mode: 0o600 },
);

async function ask(prompt: string): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = connect(process.env.VIEWER_ASKPASS_SOCKET!);
    let input = '';
    socket.on('connect', () =>
      socket.write(JSON.stringify({ token: process.env.VIEWER_ASKPASS_TOKEN, prompt }) + '\n'),
    );
    socket.on('data', (bytes: Buffer) => {
      input += bytes.toString('utf8');
      if (input.includes('\n')) {
        socket.end();
        resolve((JSON.parse(input) as { answer: string | null }).answer);
      }
    });
    socket.on('error', () => resolve(null));
    socket.on('end', () => {
      if (!input) resolve(null);
    });
  });
}

/** What ssh does with no usable master: sign in directly, unless a ProxyCommand stops it. */
function direct(): boolean {
  if (option('ProxyCommand') === '/usr/bin/false') {
    fail('kex_exchange_identification: Connection closed by remote host\n');
    return false;
  }
  appendFileSync(log, JSON.stringify({ host, command: 'direct-sign-in' }) + '\n');
  return true;
}

/** An item of the shared tree as it is kept between channels. */
interface SharedItem {
  path: string;
  kind: FakeNodeKind;
  /** Owner, group, permissions and the two times: all a fake item holds, and all numbers. */
  attrs: Pick<FakeNode['attrs'], 'uid' | 'gid' | 'permissions' | 'atime' | 'mtime'>;
  target?: string;
  /** A file's bytes, in base64. */
  bytes?: string;
}

/** The requests that change the tree: a file opened to be read changes nothing. */
const changing = new Set([
  'write',
  'setstat',
  'fsetstat',
  'mkdir',
  'rename',
  'symlink',
  'copyData',
]);

/**
 * Keeps one channel's tree the same as the others': read before each request when another channel
 * saved it since, and saved after each request that changed it. An item this channel holds open
 * stays as this channel has it. `sample` names the tree the run began with: a file left by a run
 * with another one is not read.
 */
function shareTree(server: FakeSFTPServer, sample: string): void {
  const file = log + '.tree';
  let seen = '';
  const stamp = (): string => {
    try {
      const { mtimeMs, size } = statSync(file);
      return `${mtimeMs}:${size}`;
    } catch {
      return '';
    }
  };
  const held = (node: FakeNode) =>
    [...server.handles.values()].some((handle) => handle.node === node);
  const save = (): void => {
    const items: SharedItem[] = [...server.nodes].map(([path, node]) => ({
      path,
      kind: node.kind,
      attrs: {
        uid: node.attrs.uid,
        gid: node.attrs.gid,
        permissions: node.attrs.permissions,
        atime: node.attrs.atime,
        mtime: node.attrs.mtime,
      },
      target: node.target,
      bytes: node.kind === 'file' ? server.contents(node).toString('base64') : undefined,
    }));
    const temporary = `${file}.${process.pid}`;
    writeFileSync(temporary, JSON.stringify({ sample, items }), { mode: 0o600 });
    renameSync(temporary, file);
    seen = stamp();
  };
  const make = (item: SharedItem): FakeNode => {
    switch (item.kind) {
      case 'directory':
        return server.directory(item.path);
      case 'symlink':
        return server.link(item.path, item.target ?? '/');
      case 'file':
        return server.file(item.path, Buffer.from(item.bytes ?? '', 'base64'));
      default:
        return server.special(item.path, item.kind);
    }
  };
  const load = (): boolean => {
    const now = stamp();
    if (!now) return false;
    if (now === seen) return true;
    const saved = JSON.parse(readFileSync(file, 'utf8')) as { sample: string; items: SharedItem[] };
    if (saved.sample !== sample) return false;
    const paths = new Set(saved.items.map((item) => item.path));
    for (const [path, node] of server.nodes) {
      if (!paths.has(path) && !held(node)) server.nodes.delete(path);
    }
    for (const item of saved.items) {
      const own = server.nodes.get(item.path);
      if (own && held(own)) continue;
      make(item).attrs = { ...item.attrs };
    }
    seen = now;
    return true;
  };
  if (!load()) save();
  server.beforeRequest = load;
  server.afterRequest = (request) => {
    const changed =
      request.kind === 'open' ? request.mode === 'create' : changing.has(request.kind);
    if (changed) save();
  };
}

async function main(): Promise<void> {
  if (command === 'exit') {
    if (master === 'ask') {
      fail('Master refused termination request: Permission denied\n');
    } else if (master === 'running') {
      setMaster('gone');
      process.stderr.write('Exit request sent.\r\n');
    } else {
      fail('Control socket connect(' + controlPath + '): No such file or directory\n');
    }
    return;
  }
  if (command === 'check') {
    if (master === 'running' || master === 'ask') {
      process.stderr.write('Master running (pid=4194301)\r\n');
    } else {
      fail('Control socket connect(' + controlPath + '): No such file or directory\n');
    }
    return;
  }
  if (mode.hang) {
    setInterval(() => {}, 1000);
    return;
  }
  if (command === 'sftp') {
    if (master === 'ask') {
      process.stderr.write('Master refused session request: Permission denied\r\n');
      if (!direct()) return;
    } else if (master !== 'running' && !direct()) {
      return;
    }
  }
  if (mode.failure) {
    fail(mode.failure);
    return;
  }
  if (command === 'master') {
    if (mode.prompt || mode.hostKey) {
      if (args.includes('BatchMode=yes') || !process.env.VIEWER_ASKPASS_TOKEN) {
        fail('user@build-box: Permission denied (publickey,password).\n');
        return;
      }
      const answer = await ask(
        mode.hostKey
          ? "The authenticity of host 'build-box (192.0.2.10)' can't be established.\n" +
              'ED25519 key fingerprint is SHA256:dF7v73VCVA52XCCI0LR7unENWy9rIM/25/r7c9Hgh4g.\n' +
              'Are you sure you want to continue connecting (yes/no/[fingerprint])? '
          : 'Password:‮\u0007',
      );
      if (answer !== (mode.hostKey ? 'yes' : 'test answer')) {
        fail('Permission denied, please try again.\n');
        return;
      }
    }
    if (!mode.noSocket) {
      setMaster(askMode ? 'ask' : 'running');
    }
    return;
  }
  const transport = new Duplex({
    read() {
      process.stdin.resume();
    },
    write(bytes, encoding, callback) {
      process.stdout.write(bytes, encoding, callback);
    },
  });
  process.stdin.on('data', (bytes: Buffer) => {
    if (!transport.push(bytes)) process.stdin.pause();
  });
  process.stdin.on('end', () => {
    transport.push(null);
    server.stop();
  });
  transport.on('error', () => {});
  const server = new FakeSFTPServer(transport);
  // what a session makes is dated now, as on a real server; the sample tree keeps its own dates
  server.clock = () => Math.floor(Date.now() / 1000);
  server.directory('/home/user');
  server.file('/hello.txt', Buffer.from('hello from a fake server'));
  for (const item of mode.tree ?? []) {
    const node =
      item.kind === 'directory'
        ? server.directory(item.path)
        : item.kind === 'link'
          ? server.link(item.path, item.target ?? '/')
          : server.file(
              item.path,
              item.text === undefined
                ? Buffer.alloc(item.bytes ?? 0, 0x20)
                : Buffer.from(item.text),
            );
    if (item.modified !== undefined) node.attrs.mtime = item.modified;
  }
  if (mode.shared) shareTree(server, JSON.stringify(mode.tree ?? []));
  if (mode.drop) setTimeout(() => process.exit(255), 80);
  process.on('exit', () => server.assertSafePackets());
}
void main().catch(() => {
  process.exitCode = 1;
});

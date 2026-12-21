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
    : args.includes('-t')
      ? 'terminal'
      : 'master';
const log = process.env.VIEWER_FAKE_SSH_LOG!;
const stateFile = log + '.masters';
// OpenSSH writes CRLF line endings to standard error.
const fail = (message: string) => {
  process.stderr.write(message.replace(/\r?\n/g, '\r\n'));
  process.exitCode = 255;
};

/** A part of a file made of parts: bytes, or that many zero bytes. */
type FilePart = { base64: string } | { fill: number };

/** The files made of parts, with their parts: what the shared tree keeps of them. */
const described = new WeakMap<FakeNode, FilePart[]>();

/** A file of `parts`: its zero runs are left out of the server's storage, which reads them as zeros. */
function fileOfParts(server: FakeSFTPServer, path: string, parts: FilePart[]): FakeNode {
  const node = server.file(path);
  let offset = 0;
  for (const part of parts) {
    if ('fill' in part) {
      offset += part.fill;
      continue;
    }
    const bytes = Buffer.from(part.base64, 'base64');
    server.writeAt(node, offset, bytes);
    offset += bytes.length;
  }
  node.size = offset;
  described.set(node, parts);
  return node;
}

/** An item the fake server holds besides its two own, for a run that shows a folder. */
interface TreeItem {
  path: string;
  kind: 'directory' | 'file' | 'link';
  /** A file's size: that many spaces. */
  bytes?: number;
  /** A file's text, in place of spaces. */
  text?: string;
  /** A file's bytes in base64, in place of text or spaces: a picture. */
  base64?: string;
  /**
   * A large file that costs nothing, in place of the others: its `base64` parts as they are, and
   * `fill` parts of that many zero bytes, which are never stored. It is kept as this description.
   */
  parts?: FilePart[];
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
  /** How long the server takes over each reply, for a run that shows a copy under way. */
  latencyMs?: number;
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
    // what a terminal's ssh was given: its command, its terminal and the values of its environment
    ...(command === 'terminal'
      ? {
          remote: args.at(-1),
          tty: process.stdin.isTTY === true,
          values: { TERM: process.env.TERM, LANG: process.env.LANG, LC_ALL: process.env.LC_ALL },
        }
      : {}),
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
  /** A file made of parts, kept as its parts. */
  parts?: FilePart[];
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
      ...(described.has(node)
        ? { parts: described.get(node) }
        : { bytes: node.kind === 'file' ? server.contents(node).toString('base64') : undefined }),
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
        return item.parts
          ? fileOfParts(server, item.path, item.parts)
          : server.file(item.path, Buffer.from(item.bytes ?? '', 'base64'));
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

/** The folders a terminal on the fake server can enter: its own, and the tree's. */
function folders(): Set<string> {
  const known = new Set(['/', '/home', '/home/user']);
  for (const item of mode.tree ?? []) {
    if (item.kind !== 'directory') continue;
    let folder = item.path;
    while (folder !== '/' && folder) {
      known.add(folder);
      folder = folder.slice(0, folder.lastIndexOf('/')) || '/';
    }
  }
  return known;
}

/** A printf word as Viewer writes it: letters, `/`, `.`, `_`, and `\ooo` for every other byte. */
function printfText(word: string): string {
  const bytes: number[] = [];
  for (let index = 0; index < word.length; index++) {
    if (word[index] === '\\') {
      bytes.push(parseInt(word.slice(index + 1, index + 4), 8));
      index += 3;
    } else bytes.push(word.charCodeAt(index));
  }
  return Buffer.from(bytes).toString('utf8');
}

/**
 * The account's shell as the server would run Viewer's terminal command: in the folder it names, or
 * in the home folder after Viewer's line about it. It answers `pwd`, `echo` and `exit`, and ends,
 * as ssh does, with 255 once its master is gone.
 */
function shell(): void {
  const word = "'((?:[A-Za-z/._]|\\\\[0-7]{3})*)'";
  const parsed = new RegExp(`^exec /bin/sh -c '[^']*' sh ${word} ${word}$`).exec(args.at(-1) ?? '');
  if (!parsed) {
    process.stderr.write('sh: the fake server runs only Viewer’s terminal command\r\n');
    process.exitCode = 127;
    return;
  }
  const folder = printfText(parsed[1]!);
  let cwd = folder;
  if (!folders().has(folder)) {
    // the terminal turns each newline into a carriage return and a newline, as for a real shell
    process.stdout.write(printfText(parsed[2]!));
    cwd = '/home/user';
  }
  const prompt = () => process.stdout.write(`user@${host}:${cwd}$ `);
  // the terminal closed under it: logged, so a test sees it ended before its master
  process.on('SIGHUP', () => {
    appendFileSync(log, JSON.stringify({ host, command: 'terminal-hangup' }) + '\n');
    process.exit(129);
  });
  prompt();
  const watch = setInterval(() => {
    if (masters()[controlPath] !== 'running') process.exit(255);
  }, 50);
  let line = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (text: string) => {
    line += text;
    let end: number;
    while ((end = line.search(/[\r\n]/)) >= 0) {
      const typed = line.slice(0, end).trim();
      line = line.slice(end + 1);
      const [name, ...rest] = typed.split(/\s+/);
      if (name === 'exit') {
        clearInterval(watch);
        process.exit(Number(rest[0] ?? 0));
      }
      if (name === 'pwd') process.stdout.write(cwd + '\n');
      else if (name === 'echo') process.stdout.write(rest.join(' ') + '\n');
      else if (name) process.stdout.write(`sh: ${name}: not found\n`);
      prompt();
    }
  });
  process.stdin.on('end', () => process.exit(0));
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
  if (command === 'terminal') {
    if (master === 'ask') {
      process.stderr.write('Master refused session request: Permission denied\r\n');
      if (!direct()) return;
    } else if (master !== 'running' && !direct()) {
      return;
    }
    shell();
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
  const server = new FakeSFTPServer(transport, { latencyMs: mode.latencyMs });
  // The sample tree is dated by the server's fixed clock, or by its items' own dates. Every channel
  // is a process of its own that builds the tree again, so a date read from this Mac's clock would
  // differ between two channels started a second apart, and a file opened on one and read on
  // another would look changed.
  server.directory('/home/user');
  server.file('/hello.txt', Buffer.from('hello from a fake server'));
  for (const item of mode.tree ?? []) {
    const node =
      item.kind === 'directory'
        ? server.directory(item.path)
        : item.kind === 'link'
          ? server.link(item.path, item.target ?? '/')
          : item.parts !== undefined
            ? fileOfParts(server, item.path, item.parts)
            : server.file(
                item.path,
                item.base64 !== undefined
                  ? Buffer.from(item.base64, 'base64')
                  : item.text === undefined
                    ? Buffer.alloc(item.bytes ?? 0, 0x20)
                    : Buffer.from(item.text),
              );
    if (item.modified !== undefined) node.attrs.mtime = item.modified;
  }
  // what a session makes from here on is dated now, as on a real server
  server.clock = () => Math.floor(Date.now() / 1000);
  if (mode.shared) shareTree(server, JSON.stringify(mode.tree ?? []));
  if (mode.drop) setTimeout(() => process.exit(255), 80);
  process.on('exit', () => server.assertSafePackets());
}
void main().catch(() => {
  process.exitCode = 1;
});

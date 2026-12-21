import { spawnSync } from 'node:child_process';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as NativePty from 'node-pty';
import type * as UtilityClient from '../src/desktop/workers/utility-client';
import type { TerminalEvent } from '../src/domain/automation/actions';
import { remoteScheme } from '../src/domain/remote/location';
import { serverTerminalEnded, serverTerminalMissingFolder } from '../src/domain/remote/terminal';
import type { RemoteTerminalRequest } from '../src/domain/remote/terminal';
import { defaultSettings } from '../src/domain/services';
import type { RemotePrompt } from '../src/desktop/remote/askpass';
import { RemoteConnections } from '../src/desktop/remote/connections';
import type { RemoteCaller } from '../src/desktop/remote/connections';
import { RemoteTerminals } from '../src/desktop/remote/terminals';
import { Terminals } from '../src/desktop/terminals/terminals';
import { startLoopbackSSHD } from './support/loopback-sshd';
import type { LoopbackSSHD } from './support/loopback-sshd';
import { realPty } from './support/real-pty';
import { buildFakeSSH } from './support/remote-transport';
import { temporaryRoot } from '../tools/temporary';

/**
 * A terminal on a real server: the system `ssh` with a terminal through a real master, and the
 * command as a real `sshd` hands it to the account's login shell. Opt-in, as the other `sshd` tests:
 * it starts a temporary server on 127.0.0.1 that allows a terminal.
 */
vi.mock('electron', () => ({ utilityProcess: { fork: vi.fn() } }));

// The PTY worker runs in this process, on the real node-pty, so ssh gets a real terminal.
const fake = vi.hoisted(() => ({
  native: undefined as typeof NativePty | undefined,
  toWorker: undefined as ((event: { data: unknown }) => void) | undefined,
  fromWorker: undefined as ((reply: unknown) => void) | undefined,
}));
vi.mock('../src/desktop/workers/utility-client', async (importOriginal) => ({
  ...(await importOriginal<typeof UtilityClient>()),
  launchWorker: () => ({
    postMessage: (value: unknown) => queueMicrotask(() => fake.toWorker?.({ data: value })),
    message: (listener: (reply: unknown) => void) => {
      fake.fromWorker = listener;
    },
    exit: () => {},
  }),
}));
vi.mock('../src/desktop/workers/worker-port', () => ({
  workerPort: {
    postMessage: (value: unknown) => queueMicrotask(() => fake.fromWorker?.(value)),
    on: (_type: string, receive: (event: { data: unknown }) => void) => {
      fake.toWorker = receive;
    },
  },
}));
vi.mock('node-pty', () => ({
  spawn: (...args: Parameters<typeof NativePty.spawn>) => fake.native!.spawn(...args),
}));

const enabled = process.env.VIEWER_TEST_SSHD === '1' && process.platform === 'darwin';
const settingsCaller: RemoteCaller = { owner: 2, role: 'settings', agentDriven: false };
const owner = 1;
// every character a shell could read as its own, and one outside ASCII
const hard = 'o\'clock "site" $HOME `id` 100% ;& \\ {a,b} ’ ~';

let sshd: LoopbackSSHD;
let worker: string;
let unavailable = '';
const cleanups: (() => Promise<void>)[] = [];

async function setup() {
  vi.stubEnv('VIEWER_REMOTE', '1');
  const data = await temporaryRoot('viewer-sshd-data-');
  const sockets = path.join(sshd.root, 's' + Math.random().toString(36).slice(2, 6));
  await mkdir(sockets, { mode: 0o700 });
  const events: TerminalEvent[] = [];
  const prompts: RemotePrompt[] = [];
  const settings = defaultSettings(data);
  const terminals = new Terminals(
    '/never-launched-worker.cjs',
    () => settings,
    (_owner, event) => events.push(event),
  );
  const remote = new RemoteConnections({
    dataPath: data,
    worker,
    helper: path.join(sshd.root, 'no-askpass'),
    backend: 'thread',
    sshExecutable: sshd.ssh,
    temporaryDirectory: sockets,
    prompt: async (prompt) => {
      prompts.push(prompt);
      return null;
    },
    event: () => {},
  });
  const server = new RemoteTerminals({ remote, terminals, sshExecutable: sshd.ssh });
  remote.addQuiescer((id) => server.quiesce(id));
  // as the bridge ends them: the connections first, then the terminals
  cleanups.push(async () => {
    await remote.close();
    await terminals.close();
  });
  const id = 'sshd' + Math.random().toString(36).slice(2, 8);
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
    settingsCaller,
  );
  const output = (terminal: string) =>
    events
      .filter((event) => event.id === terminal && event.type === 'data')
      .map((event) => (event.type === 'data' ? event.data : ''))
      .join('');
  const request = (terminal: string, folder: string): RemoteTerminalRequest => ({
    id: terminal,
    workspaceID: 'workspace',
    rootID: 'root',
    location: remoteScheme + id + folder,
    cols: 200,
    rows: 24,
  });
  /** Asks the shell where it is and what its terminal is; the typed line holds neither answer. */
  const ask = async (terminal: string) => {
    await vi.waitFor(() => expect(output(terminal)).not.toBe(''), { timeout: 15_000 });
    terminals.write(
      terminal,
      'printf \'at:%s:end\\n\' "$PWD"; [ -t 0 ] && printf \'terminal:%s:end\\n\' "$TERM"\r',
      owner,
    );
  };
  return { remote, terminals, server, events, prompts, output, request, ask, id };
}

/** The master's process, as the master itself says through its control socket. */
function masterProcess(controlPath: string): number {
  const check = spawnSync(sshd.ssh, ['-S', controlPath, '-O', 'check', '127.0.0.1'], {
    encoding: 'utf8',
  });
  const pid = /pid=(\d+)/.exec(check.stderr + check.stdout)?.[1];
  if (!pid) {
    throw new Error('The master did not answer: ' + check.stderr);
  }
  return Number(pid);
}

describe.runIf(enabled)('a terminal on a server, against a loopback sshd', () => {
  beforeAll(async () => {
    ({ worker } = await buildFakeSSH());
    // The shell reads no profile of this account: its home and zsh's folder are the scratch one.
    sshd = await startLoopbackSSHD({
      tty: true,
      environment: (home) => ({ HOME: home, ZDOTDIR: home }),
    });
    await writeFile(path.join(sshd.home, '.zshrc'), '');
    await mkdir(path.join(sshd.home, hard));
    const pty = await realPty(await realpath(await temporaryRoot('viewer-server-pty-probe-')));
    if ('reason' in pty) unavailable = pty.reason;
    else fake.native = pty.native;
    await import('../src/desktop/terminals/terminal-worker');
  }, 60_000);

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await sshd?.stop();
  });

  it('runs the login shell in the plane’s folder on a terminal, through the master and with one sign-in', async (context) => {
    if (unavailable) context.skip(unavailable);
    const { remote, server, prompts, output, request, ask, id } = await setup();
    const before = sshd.signIns();
    await remote.connect(id, owner);
    expect(sshd.signIns()).toBe(before + 1);
    const folder = path.join(sshd.home, hard);
    await server.start(request('shell', folder), owner);
    await ask('shell');
    await vi.waitFor(() => expect(output('shell')).toContain('at:' + folder + ':end'), {
      timeout: 15_000,
    });
    await vi.waitFor(() => expect(output('shell')).toContain('terminal:xterm-256color:end'), {
      timeout: 15_000,
    });
    expect(output('shell')).not.toContain(serverTerminalMissingFolder);
    // the terminal's ssh went through the master: the server saw no second sign-in, and nothing asked
    expect(sshd.signIns()).toBe(before + 1);
    expect(prompts).toEqual([]);
  });

  it('starts in the home folder, saying so in one line, when its folder is not on the server', async (context) => {
    if (unavailable) context.skip(unavailable);
    const { remote, server, output, request, ask, id } = await setup();
    await remote.connect(id, owner);
    await server.start(request('shell', path.join(sshd.home, 'gone')), owner);
    await ask('shell');
    await vi.waitFor(() => expect(output('shell')).toContain('at:' + sshd.home + ':end'), {
      timeout: 15_000,
    });
    expect(output('shell').split(serverTerminalMissingFolder)).toHaveLength(2);
  });

  it('lets the shell end itself with its own exit code', async (context) => {
    if (unavailable) context.skip(unavailable);
    const { remote, terminals, server, events, output, request, id } = await setup();
    await remote.connect(id, owner);
    await server.start(request('shell', sshd.home), owner);
    await vi.waitFor(() => expect(output('shell')).not.toBe(''), { timeout: 15_000 });
    terminals.write('shell', 'exit 3\r', owner);
    await vi.waitFor(() => expect(events).toContainEqual({ type: 'exit', id: 'shell', code: 3 }), {
      timeout: 15_000,
    });
    await vi.waitFor(() => expect(terminals.onServer('shell')).toBe(false));
    expect(remote.snapshot()[0]!.state).toBe('ready');
  });

  it('ends on Disconnect, saying why, before its master', async (context) => {
    if (unavailable) context.skip(unavailable);
    const { remote, terminals, server, events, output, request, id } = await setup();
    await remote.connect(id, owner);
    await server.start(request('shell', sshd.home), owner);
    await vi.waitFor(() => expect(output('shell')).not.toBe(''), { timeout: 15_000 });
    const control = remote.controlPath(id)!;
    const master = masterProcess(control);
    await remote.disconnect(id);
    expect(events).toContainEqual({
      type: 'error',
      id: 'shell',
      message: serverTerminalEnded('Loopback'),
    });
    expect(terminals.onServer('shell')).toBe(false);
    // the master was told to end: its process goes a moment after it answers
    await vi.waitFor(() => expect(() => process.kill(master, 0)).toThrow(), { timeout: 5000 });
    await expect(server.start(request('again', sshd.home), owner)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DISCONNECTED',
    });
  });

  it('ends when its master goes away, says so, and never signs in by itself', async (context) => {
    if (unavailable) context.skip(unavailable);
    const { remote, terminals, server, events, output, request, id } = await setup();
    await remote.connect(id, owner);
    const signIns = sshd.signIns();
    await server.start(request('shell', sshd.home), owner);
    await vi.waitFor(() => expect(output('shell')).not.toBe(''), { timeout: 15_000 });
    process.kill(masterProcess(remote.controlPath(id)!), 'SIGKILL');
    await vi.waitFor(
      () =>
        expect(events).toContainEqual({
          type: 'error',
          id: 'shell',
          message: serverTerminalEnded('Loopback'),
        }),
      { timeout: 15_000 },
    );
    expect(events.some((event) => event.id === 'shell' && event.type === 'exit')).toBe(false);
    expect(terminals.onServer('shell')).toBe(false);
    expect(sshd.signIns()).toBe(signIns);
    expect(remote.snapshot()[0]!.state).not.toBe('ready');
  });
});

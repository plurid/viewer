import { readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as NativePty from 'node-pty';
import type * as UtilityClient from '../src/desktop/workers/utility-client';
import type { TerminalEvent } from '../src/domain/automation/actions';
import { remoteConnection } from '../src/domain/remote/connections';
import { remoteLimits } from '../src/domain/remote/limits';
import { sshArguments } from '../src/domain/remote/ssh-arguments';
import {
  serverTerminalCommand,
  serverTerminalEnded,
  serverTerminalMissingFolder,
} from '../src/domain/remote/terminal';
import type { RemoteTerminalRequest } from '../src/domain/remote/terminal';
import { defaultSettings } from '../src/domain/services';
import { RemoteConnections } from '../src/desktop/remote/connections';
import type { RemoteCaller } from '../src/desktop/remote/connections';
import { RemoteTerminals } from '../src/desktop/remote/terminals';
import { Terminals } from '../src/desktop/terminals/terminals';
import { realPty } from './support/real-pty';
import { buildFakeSSH, fakeSSHExecutable } from './support/remote-transport';
import type { FakeSSHFixture } from './support/remote-transport';
import { temporaryRoot } from '../tools/temporary';

vi.mock('electron', () => ({ utilityProcess: { fork: vi.fn() } }));

// The PTY worker runs in this process, on the real node-pty, so ssh gets a real terminal; its
// messages cross as they would between threads, a turn later.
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

const settingsCaller: RemoteCaller = { owner: 7, role: 'settings', agentDriven: false };
const base = remoteConnection.parse({ id: 'server01', name: 'Build box', host: 'build-box' });
const owner = 7;
let fixture: FakeSSHFixture;
let sockets: string;
let unavailable = '';
const cleanups: (() => Promise<void>)[] = [];

beforeAll(async () => {
  fixture = await buildFakeSSH();
  sockets = await temporaryRoot('viewer-sockets-', '/private/tmp');
  const pty = await realPty(await realpath(await temporaryRoot('viewer-server-pty-probe-')));
  if ('reason' in pty) unavailable = pty.reason;
  else fake.native = pty.native;
  await import('../src/desktop/terminals/terminal-worker');
}, 30000);

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.unstubAllEnvs();
});

async function setup() {
  vi.stubEnv('VIEWER_REMOTE', '1');
  vi.stubEnv('DISPLAY', ':99');
  vi.stubEnv('VIEWER_TEST_LEAK', 'from Viewer');
  const root = await temporaryRoot('viewer-server-terminals-');
  const bin = await temporaryRoot('viewer-ssh-bin-');
  const log = path.join(bin, 'ssh.jsonl');
  const ssh = await fakeSSHExecutable(fixture, bin, log);
  const events: TerminalEvent[] = [];
  const settings = defaultSettings(root);
  const terminals = new Terminals(
    '/never-launched-worker.cjs',
    () => settings,
    (_owner, event) => events.push(event),
  );
  const remote = new RemoteConnections({
    dataPath: root,
    worker: fixture.worker,
    helper: '/fixtures/viewer-askpass',
    prompt: vi.fn(async () => null),
    event: vi.fn(),
    backend: 'thread',
    sshExecutable: ssh,
    temporaryDirectory: sockets,
  });
  const server = new RemoteTerminals({ remote, terminals, sshExecutable: ssh });
  remote.addQuiescer((id) => server.quiesce(id));
  // as the bridge ends them: the connections first, then the terminals
  cleanups.push(async () => {
    await remote.close();
    await terminals.close();
  });
  await remote.request({ type: 'save', connection: base }, settingsCaller);
  const output = (id: string) =>
    events
      .filter((event) => event.id === id && event.type === 'data')
      .map((event) => (event.type === 'data' ? event.data : ''))
      .join('');
  return { remote, terminals, server, log, events, output };
}

const request = (id: string, folder: string): RemoteTerminalRequest => ({
  id,
  workspaceID: 'workspace',
  rootID: 'root',
  location: 'viewer-sftp://' + base.id + folder,
  cols: 80,
  rows: 24,
});

async function logs(file: string): Promise<{ command: string; [key: string]: unknown }[]> {
  try {
    return (await readFile(file, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}

// what the wrapper's /bin/sh adds before it runs the fake ssh
const wrapper = ['PWD', 'SHLVL', '_', 'OLDPWD', 'VIEWER_FAKE_SSH_LOG'];
const transport = [
  'HOME',
  'USER',
  'LOGNAME',
  'PATH',
  'SHELL',
  'TMPDIR',
  'LANG',
  'SSH_AUTH_SOCK',
  'KRB5CCNAME',
  'KRB5_CONFIG',
  '__CF_USER_TEXT_ENCODING',
  'SSH_ASKPASS',
  'SSH_ASKPASS_REQUIRE',
  'TERM',
];

describe('a terminal on a server', () => {
  it('runs the account’s shell in the folder through the master, with ssh -t and nothing that signs in', async (context) => {
    if (unavailable) context.skip(unavailable);
    const { remote, terminals, server, log, output } = await setup();
    await remote.connect(base.id, owner);
    await server.start(request('shell', '/home/user'), owner);
    await vi.waitFor(() => expect(output('shell')).toContain('user@build-box:/home/user$ '), {
      timeout: 5000,
    });
    await terminals.write('shell', 'pwd\r', owner);
    await vi.waitFor(() => expect(output('shell')).toMatch(/pwd\r\n\/home\/user\r\n/), {
      timeout: 5000,
    });
    const commands = await logs(log);
    const entry = commands.find((item) => item.command === 'terminal')!;
    expect(entry.args).toEqual(
      sshArguments(base, {
        kind: 'terminal',
        controlPath: remote.controlPath(base.id)!,
        command: serverTerminalCommand('/home/user'),
      }).args,
    );
    expect(entry.args).toContain('-t');
    expect(entry.args).not.toContain('-M');
    expect(entry.args).toContain('ControlMaster=no');
    expect(entry.args).toContain('BatchMode=yes');
    expect(entry.args).toContain('ProxyCommand=/usr/bin/false');
    expect(entry).toMatchObject({ batch: true, askpass: '/usr/bin/false', tokenPresent: false });
    expect(entry).toMatchObject({ tty: true, values: { TERM: 'xterm-256color' } });
    const environment = entry.environment as string[];
    expect(environment.filter((key) => !wrapper.includes(key) && !transport.includes(key))).toEqual(
      [],
    );
    expect(environment).not.toContain('LC_ALL');
    expect(commands.some((item) => item.command === 'direct-sign-in')).toBe(false);
  });

  it('starts in the home folder, saying so in one line, when its folder is not on the server', async (context) => {
    if (unavailable) context.skip(unavailable);
    const { remote, server, output } = await setup();
    await remote.connect(base.id, owner);
    await server.start(request('shell', '/srv/gone'), owner);
    await vi.waitFor(() => expect(output('shell')).toContain('user@build-box:/home/user$ '), {
      timeout: 5000,
    });
    expect(output('shell').split(serverTerminalMissingFolder)).toHaveLength(2);
    expect(output('shell').startsWith(serverTerminalMissingFolder + '\r\n')).toBe(true);
  });

  it('lets the shell end itself, and is gone once it has', async (context) => {
    if (unavailable) context.skip(unavailable);
    const { remote, terminals, server, events, output } = await setup();
    await remote.connect(base.id, owner);
    await server.start(request('shell', '/home/user'), owner);
    await vi.waitFor(() => expect(output('shell')).toContain('$ '), { timeout: 5000 });
    expect(terminals.onServer('shell')).toBe(true);
    await terminals.write('shell', 'exit 3\r', owner);
    await vi.waitFor(() => expect(events).toContainEqual({ type: 'exit', id: 'shell', code: 3 }));
    await vi.waitFor(() => expect(terminals.onServer('shell')).toBe(false));
    expect(remote.snapshot()[0]!.state).toBe('ready');
  });

  it('ends the server’s terminals before its master on Disconnect, each saying why', async (context) => {
    if (unavailable) context.skip(unavailable);
    const { remote, terminals, server, log, events, output } = await setup();
    await remote.connect(base.id, owner);
    await server.start(request('one', '/home/user'), owner);
    await server.start(request('two', '/'), owner);
    await vi.waitFor(() => expect(output('one') + output('two')).toMatch(/\$ [\s\S]*\$ /), {
      timeout: 5000,
    });
    await remote.disconnect(base.id);
    for (const id of ['one', 'two']) {
      expect(events).toContainEqual({
        type: 'error',
        id,
        message: serverTerminalEnded('Build box'),
      });
      expect(terminals.onServer(id)).toBe(false);
    }
    const commands = (await logs(log)).map((item) => item.command);
    const exit = commands.indexOf('exit');
    expect(exit).toBeGreaterThan(-1);
    expect(commands.slice(0, exit).filter((item) => item === 'terminal-hangup')).toHaveLength(2);
    await expect(server.start(request('three', '/'), owner)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DISCONNECTED',
    });
  });

  it('ends when its master goes away, says so, and never signs in by itself', async (context) => {
    if (unavailable) context.skip(unavailable);
    const { remote, terminals, server, log, events, output } = await setup();
    await remote.connect(base.id, owner);
    await server.start(request('shell', '/home/user'), owner);
    await vi.waitFor(() => expect(output('shell')).toContain('$ '), { timeout: 5000 });
    // the master ends: its socket answers no more
    await writeFile(log + '.masters', JSON.stringify({}));
    await vi.waitFor(
      () =>
        expect(events).toContainEqual({
          type: 'error',
          id: 'shell',
          message: serverTerminalEnded('Build box'),
        }),
      { timeout: 5000 },
    );
    expect(events.some((event) => event.id === 'shell' && event.type === 'exit')).toBe(false);
    expect(terminals.onServer('shell')).toBe(false);
    const commands = await logs(log);
    expect(commands.some((item) => item.command === 'direct-sign-in')).toBe(false);
    expect(commands.filter((item) => item.command === 'terminal')).toHaveLength(1);
    expect(commands.some((item) => item.command === 'check')).toBe(true);
  });

  it('ends inside Quit’s two-second budget, before the master', async (context) => {
    if (unavailable) context.skip(unavailable);
    const { remote, server, log, output } = await setup();
    await remote.connect(base.id, owner);
    await server.start(request('shell', '/home/user'), owner);
    await vi.waitFor(() => expect(output('shell')).toContain('$ '), { timeout: 5000 });
    const start = performance.now();
    await remote.close();
    expect(performance.now() - start).toBeLessThan(remoteLimits.quitTimeoutMs);
    const commands = (await logs(log)).map((item) => item.command);
    expect(commands.indexOf('terminal-hangup')).toBeGreaterThan(-1);
    expect(commands.indexOf('terminal-hangup')).toBeLessThan(commands.lastIndexOf('exit'));
    expect(Object.values(JSON.parse(await readFile(log + '.masters', 'utf8')))).toEqual(['gone']);
  });

  it('starts nothing, and signs in nowhere, while its server is not connected', async (context) => {
    if (unavailable) context.skip(unavailable);
    const { server, log } = await setup();
    await expect(server.start(request('shell', '/home/user'), owner)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DISCONNECTED',
    });
    await expect(
      server.start({ ...request('shell', '/'), location: '/Users/al' }, owner),
    ).rejects.toThrow();
    expect(await logs(log)).toEqual([]);
  });
});

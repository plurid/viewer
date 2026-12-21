import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { remoteConnection } from '../src/domain/remote/connections';
import { remoteLimits } from '../src/domain/remote/limits';
import { serverTerminalEnded } from '../src/domain/remote/terminal';
import { RemoteConnections } from '../src/desktop/remote/connections';
import type { RemoteCaller } from '../src/desktop/remote/connections';
import type { SSHRunner } from '../src/desktop/remote/control';
import type { RemoteSessionPort } from '../src/desktop/remote/session';
import { RemoteTerminals } from '../src/desktop/remote/terminals';
import type { ServerTerminalProgram } from '../src/desktop/terminals/terminals';
import { temporaryRoot } from '../tools/temporary';

vi.mock('electron', () => ({ utilityProcess: { fork: vi.fn() } }));

const caller: RemoteCaller = { owner: 7, role: 'settings', agentDriven: false };
const base = remoteConnection.parse({ id: 'server01', name: 'Build box', host: 'build-box' });
const services: RemoteConnections[] = [];
/** One folder for every service's control sockets; macOS allows 104 bytes for a socket path. */
let sockets: string;

beforeAll(async () => {
  sockets = await temporaryRoot('viewer-sockets-', '/private/tmp');
});

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(services.splice(0).map((service) => service.close()));
  vi.unstubAllEnvs();
});

type Kind = 'master' | 'check' | 'exit';
const kindOf = (args: string[]): Kind =>
  args.includes('-O') ? (args[args.indexOf('-O') + 1] as Kind) : 'master';

/**
 * Connections whose ssh is a stand-in answering with the codes the test sets, and a `Terminals`
 * stand-in that keeps what a terminal would run, so a test ends it when it chooses.
 */
async function service() {
  vi.stubEnv('VIEWER_REMOTE', '1');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const codes: Partial<Record<Kind, number>> = {};
  const runner = vi.fn<SSHRunner>(async (command) => ({
    code: codes[kindOf(command.args)] ?? 0,
    stderr: 'Control socket connect: No such file or directory\r\n',
  }));
  const sessions: { [Key in keyof RemoteSessionPort]: Mock<RemoteSessionPort[Key]> } = {
    configure: vi.fn(async () => {}),
    request: vi.fn(async () => ({ type: 'path' as const, path: '/home' })),
    release: vi.fn(async () => {}),
    disconnect: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  };
  const root = await temporaryRoot('viewer-terminal-holds-');
  const remote = new RemoteConnections({
    dataPath: root,
    worker: '/never-launched-worker.cjs',
    helper: '/fixtures/viewer-askpass',
    prompt: vi.fn(async () => null),
    event: vi.fn(),
    runner,
    sessions,
    temporaryDirectory: sockets,
  });
  services.push(remote);
  const programs: ServerTerminalProgram[] = [];
  const terminals = {
    startServer: vi.fn(async (program: ServerTerminalProgram) => {
      programs.push(program);
      return true;
    }),
    quiesceServer: vi.fn(async () => {}),
  };
  const server = new RemoteTerminals({ remote, terminals });
  await remote.request({ type: 'save', connection: base }, caller);
  await remote.connect(base.id, caller.owner);
  const calls = (kind: Kind) =>
    runner.mock.calls.filter(([command]) => kindOf(command.args) === kind).length;
  return { remote, sessions, codes, calls, terminals, programs, server };
}

const request = (id = 'shell') => ({
  id,
  workspaceID: 'workspace',
  rootID: 'root',
  location: 'viewer-sftp://server01/srv/site',
  cols: 80,
  rows: 24,
});

describe('a terminal’s hold on its connection', () => {
  it('keeps the connection from idling while it runs, and lets it idle once it ends', async () => {
    const { sessions, programs, server } = await service();
    await server.start(request(), 7);
    await vi.advanceTimersByTimeAsync(remoteLimits.idleBrowseMs * 2);
    expect(sessions.release).not.toHaveBeenCalled();
    await programs[0]!.ended({ type: 'exit', id: 'shell', code: 0 }, false);
    await vi.advanceTimersByTimeAsync(remoteLimits.idleBrowseMs);
    expect(sessions.release).toHaveBeenCalledTimes(1);
  });

  it('lets go of its connection once, however often its end is reported', async () => {
    const { sessions, programs, server } = await service();
    await server.start(request('one'), 7);
    await server.start(request('two'), 7);
    await programs[0]!.ended({ type: 'exit', id: 'one', code: 0 }, false);
    await programs[0]!.ended(undefined, true);
    await vi.advanceTimersByTimeAsync(remoteLimits.idleBrowseMs);
    expect(sessions.release).not.toHaveBeenCalled();
    await programs[1]!.ended(undefined, true);
    await vi.advanceTimersByTimeAsync(remoteLimits.idleBrowseMs);
    expect(sessions.release).toHaveBeenCalledTimes(1);
  });

  it('lets go when its shell does not start, or already runs in that plane', async () => {
    const { sessions, terminals, server } = await service();
    terminals.startServer.mockRejectedValueOnce(
      new Error('Close a terminal before opening another.'),
    );
    await expect(server.start(request(), 7)).rejects.toThrow('Close a terminal');
    terminals.startServer.mockResolvedValueOnce(false);
    await server.start(request(), 7);
    await vi.advanceTimersByTimeAsync(remoteLimits.idleBrowseMs);
    expect(sessions.release).toHaveBeenCalledTimes(1);
  });

  it('wakes an idle connection by asking its master, and never signs in again', async () => {
    const { sessions, codes, calls, terminals, server, remote } = await service();
    await vi.advanceTimersByTimeAsync(remoteLimits.idleBrowseMs);
    expect(sessions.release).toHaveBeenCalledTimes(1);
    const checks = calls('check');
    await server.start(request('awake'), 7);
    expect(calls('check')).toBe(checks + 1);
    expect(terminals.startServer).toHaveBeenCalledTimes(1);
    await terminals.startServer.mock.calls[0]![0].ended(undefined, true);
    await vi.advanceTimersByTimeAsync(remoteLimits.idleBrowseMs);
    // the master went while the connection idled: the terminal is refused, nothing signs in
    codes.check = 255;
    await expect(server.start(request('late'), 7)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DISCONNECTED',
    });
    expect(terminals.startServer).toHaveBeenCalledTimes(1);
    expect(calls('master')).toBe(1);
    expect(remote.snapshot()[0]!.state).not.toBe('ready');
  });

  it('says the connection ended only when its master is gone, not when the shell ends with 255', async () => {
    const { codes, programs, server } = await service();
    await server.start(request('one'), 7);
    await server.start(request('two'), 7);
    const exit = { type: 'exit' as const, id: 'one', code: 255 };
    expect(await programs[0]!.ended(exit, false)).toEqual(exit);
    codes.check = 255;
    expect(await programs[1]!.ended({ ...exit, id: 'two' }, false)).toEqual({
      type: 'error',
      id: 'two',
      message: serverTerminalEnded('Build box'),
    });
  });

  it('ends every terminal of the server, naming it, when the connection is quiesced', async () => {
    const { terminals, server } = await service();
    await server.quiesce(base.id);
    expect(terminals.quiesceServer).toHaveBeenCalledWith(base.id, serverTerminalEnded('Build box'));
  });
});

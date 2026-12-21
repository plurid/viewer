/**
 * Every way an agent reaches a terminal of this Mac, tried on a terminal on a server (ADR 0023,
 * package 11): opening one, reading it, its folder, sending it input, a custom action, a model's
 * command line. None reaches it, and each answers as for a terminal that is not there.
 */
import { realpath } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TerminalEvent, TerminalStart } from '../src/domain/automation/actions';
import { agentCommandID, modelLineCommandProblem } from '../src/domain/agents/safety';
import { serverTerminalProfileID } from '../src/domain/remote/terminal';
import { defaultSettings } from '../src/domain/services';
import { AgentRequests } from '../src/desktop/agents/agent-requests';
import { createTerminalHandlers } from '../src/desktop/ipc/terminal-handlers';
import { SettingsService } from '../src/desktop/preferences/settings';
import { Terminals } from '../src/desktop/terminals/terminals';
import type { ServerTerminalProgram } from '../src/desktop/terminals/terminals';
import { temporaryRoot } from '../tools/temporary';

const fake = vi.hoisted(() => ({
  receive: undefined as ((message: unknown) => void) | undefined,
  postMessage: vi.fn(),
}));
vi.mock('../src/desktop/workers/utility-client', () => ({
  launchWorker: () => ({
    postMessage: fake.postMessage,
    message: (receive: typeof fake.receive) => {
      fake.receive = receive;
    },
    exit: () => {},
  }),
}));
vi.mock('../src/desktop/terminals/terminal-groups', () => ({
  terminateTerminalGroup: vi.fn(async () => {}),
}));

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  fake.postMessage.mockReset();
});

const location = 'viewer-sftp://server01/srv/site';

/** Terminals whose worker answers a close with an exit, holding one shell on a server. */
async function terminals() {
  const root = await realpath(await temporaryRoot('viewer-server-terminal-agents-'));
  fake.postMessage.mockImplementation((request: { kind: string; id: string }) => {
    if (request.kind === 'close')
      queueMicrotask(() => fake.receive?.({ type: 'exit', id: request.id, code: 0 }));
  });
  const settings = defaultSettings(root);
  const events: TerminalEvent[] = [];
  const service = new Terminals(
    '/never-launched-worker.cjs',
    () => settings,
    (_owner, event) => events.push(event),
  );
  cleanups.push(() => service.close());
  const ended = vi.fn(async (event: TerminalEvent | undefined) => event);
  const request: TerminalStart = {
    id: 'server',
    workspaceID: 'workspace',
    rootID: 'root',
    cwd: location,
    profileID: serverTerminalProfileID,
    cols: 80,
    rows: 24,
  };
  const program: ServerTerminalProgram = {
    request,
    connection: 'server01',
    executable: '/usr/bin/ssh',
    args: ['-t', '--', 'build-box', 'exec /bin/sh'],
    env: { PATH: '/usr/bin:/bin' },
    ended,
  };
  expect(await service.startServer(program, 7)).toBe(true);
  fake.receive?.({ type: 'data', id: 'server', data: 'secret printed on the server' });
  await service.start(
    { ...request, id: 'local', cwd: root, profileID: settings.terminals.profileID },
    7,
  );
  fake.receive?.({ type: 'data', id: 'local', data: 'printed on this Mac' });
  return { root, service, events, ended, program, settings };
}

describe('an agent and a terminal on a server', () => {
  it('reads nothing of it, nor its folder, even with a grant to read terminals', async () => {
    const { root, service } = await terminals();
    const settings = new SettingsService(
      root,
      root,
      () => true,
      () => {},
    );
    await settings.load();
    cleanups.push(async () => settings.close());
    const requests = new AgentRequests(
      root,
      settings,
      () => {},
      vi.fn(async () => {}),
      { read: (id) => service.agentRead(id) },
      undefined,
      undefined,
      async () => true,
    );
    await requests.grant('*', root, 'terminal-read', true);
    expect((await requests.readTerminal('local')).output).toBe('printed on this Mac');
    const absent = 'Terminal is no longer available.';
    expect(() => service.agentRead('server')).toThrow(absent);
    expect(() => service.agentRead('nothing')).toThrow(absent);
    await expect(requests.readTerminal('server')).rejects.toThrow(absent);
    expect(() => requests.terminalDirectory('server')).toThrow(absent);
    await expect(requests.writeTerminal('server', 'id\r')).rejects.toThrow('permanently delete');
  });

  it('sends it no input from a command an agent runs, while the person’s keys reach it', async () => {
    const { service } = await terminals();
    let agent = true;
    const handlers = createTerminalHandlers({
      terminals: service,
      isAgent: () => agent,
    } as unknown as Parameters<typeof createTerminalHandlers>[0]);
    await expect(handlers.terminalWrite(['server', 'rm -rf ~\r'], 7)).rejects.toThrow(
      'Terminal is no longer available.',
    );
    await handlers.terminalWrite(['local', 'pwd\r'], 7);
    expect(fake.postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'write', id: 'server' }),
    );
    agent = false;
    await handlers.terminalWrite(['server', 'ls\r'], 7);
    expect(fake.postMessage).toHaveBeenCalledWith({ kind: 'write', id: 'server', data: 'ls\r' });
  });

  it('can not open one: no agent command, model line or custom action names it', () => {
    expect(() => agentCommandID('server-terminal', [])).toThrow(
      'Agent terminal execution is unavailable',
    );
    expect(modelLineCommandProblem('server-terminal', [])).toBe('it uses a terminal');
  });

  it('is not started from a terminal route of this Mac, which takes local folders only', async () => {
    const { service, program, settings } = await terminals();
    expect(() =>
      service.start(
        { ...program.request, id: 'other', profileID: settings.terminals.profileID },
        7,
      ),
    ).toThrow('This location is on a server.');
    await expect(
      service.startServer({ ...program, request: { ...program.request, cwd: '/tmp' } }, 7),
    ).rejects.toThrow('A terminal on a server starts in a server folder.');
  });
});

describe('a terminal on a server among the terminals of this Mac', () => {
  it('keeps running when a folder of this Mac is quiesced, even its top folder', async () => {
    const { service } = await terminals();
    await service.quiesce('/');
    expect(service.onServer('server')).toBe(true);
    expect(fake.postMessage).not.toHaveBeenCalledWith({ kind: 'close', id: 'server' });
  });

  it('ends with the line its connection gives, and lets the connection go once', async () => {
    const { service, events, ended } = await terminals();
    await service.quiesceServer('server01', 'The connection to Build box ended.');
    expect(events).toContainEqual({
      type: 'error',
      id: 'server',
      message: 'The connection to Build box ended.',
    });
    expect(service.onServer('server')).toBe(false);
    expect(ended).toHaveBeenCalledTimes(1);
    expect(ended).toHaveBeenCalledWith({ type: 'exit', id: 'server', code: 0 }, true);
    // the shell of this Mac goes on
    expect(service.agentRead('local').output).toBe('printed on this Mac');
  });

  it('answers a second start of the same plane without a second shell, and refuses another plane’s', async () => {
    const { service, program } = await terminals();
    expect(await service.startServer(program, 7)).toBe(false);
    await expect(service.startServer(program, 8)).rejects.toThrow(
      'Terminal belongs to another plane.',
    );
    expect(
      fake.postMessage.mock.calls.filter(
        ([message]) => message.kind === 'start' && message.id === 'server',
      ),
    ).toHaveLength(1);
  });

  it('runs ssh from this Mac’s top folder, with the program and environment it was given', async () => {
    const { program } = await terminals();
    expect(fake.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'start',
        id: 'server',
        cwd: '/',
        executable: program.executable,
        args: program.args,
        env: program.env,
      }),
    );
  });

  it('lets the connection go when Viewer quits with the shell still running', async () => {
    const { service, ended } = await terminals();
    cleanups.length = 0;
    await service.close();
    expect(ended).toHaveBeenCalledTimes(1);
  });
});

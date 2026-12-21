/**
 * The window's route to a shell on a server (ADR 0023, package 11): the person's file window only,
 * and nothing in the request but the plane, the server folder and the terminal's size.
 */
import { describe, expect, it, vi } from 'vitest';
import { createRemoteTerminalHandlers } from '../src/desktop/ipc/remote-handlers';
import { methodWindows, schemas } from '../src/desktop/ipc/schemas';
import type { RemoteCaller } from '../src/desktop/remote/connections';
import { stateSchema } from '../src/desktop/persistence/storage';
import type { RemoteTerminalRequest } from '../src/domain/remote/terminal';
import { serverTerminalProfileID } from '../src/domain/remote/terminal';
import { sampleWorkspace } from './workspace-definition-fixtures';

const person: RemoteCaller = { owner: 7, role: 'viewer', agentDriven: false };
const request: RemoteTerminalRequest = {
  id: 'plane',
  workspaceID: 'workspace',
  rootID: 'root',
  location: 'viewer-sftp://server01/srv/site',
  cols: 80,
  rows: 24,
};

function handlers(caller: () => RemoteCaller | undefined = () => person) {
  const start = vi.fn(async () => {});
  return { start, ...createRemoteTerminalHandlers({ terminals: { start }, caller }) };
}

describe('a request to start a shell on a server', () => {
  it('starts it for the person’s file window, as that window', async () => {
    const { start, remoteTerminal } = handlers();
    await remoteTerminal([request], 7);
    expect(start).toHaveBeenCalledWith(request, 7);
  });

  it.each([
    ['an agent', { owner: 7, role: 'agent', agentDriven: false }],
    ['a window an agent drives', { owner: 7, role: 'viewer', agentDriven: true }],
    ['Settings', { owner: 7, role: 'settings', agentDriven: false }],
    ['a window that is gone', undefined],
  ] as const)('is refused for %s before anything starts', async (_who, caller) => {
    const { start, remoteTerminal } = handlers(() => caller);
    await expect(remoteTerminal([request], 7)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_AGENT_REFUSED',
    });
    expect(start).not.toHaveBeenCalled();
  });

  it('says so in a copy of Viewer that connects to no servers', async () => {
    const { remoteTerminal } = createRemoteTerminalHandlers({ caller: () => person });
    await expect(remoteTerminal([request], 7)).rejects.toMatchObject({
      code: 'VIEWER_REMOTE_DISABLED',
    });
  });
});

describe('what a window may ask for a shell on a server', () => {
  const accepts = (value: unknown) => schemas.remoteTerminal.safeParse([value]).success;

  it('is the plane, a server folder and the terminal’s size, from the file window only', () => {
    expect(accepts(request)).toBe(true);
    expect(methodWindows.remoteTerminal).toBe('viewer');
  });

  it.each([
    ['a folder of this Mac', { location: '/Users/al' }],
    ['a relative server path', { location: 'viewer-sftp://server01/srv/../etc' }],
    ['a program', { executable: '/bin/sh' }],
    ['arguments', { args: ['-c', 'id'] }],
    ['an environment', { env: { LD_PRELOAD: '/tmp/x' } }],
    ['a shell profile', { profileID: 'zsh' }],
    ['a folder of its own', { cwd: '/' }],
    ['a first command', { initialInput: 'id' }],
    ['a size no terminal has', { cols: 100000 }],
  ])('refuses %s', (_what, patch) => {
    expect(accepts({ ...request, ...patch })).toBe(false);
  });
});

describe('what a window saves of a terminal on a server', () => {
  const workspace = sampleWorkspace();
  const saved = (pane: Record<string, unknown>) => ({
    version: 13,
    activeWorkspace: workspace.id,
    workspaces: [{ ...workspace, panes: [...workspace.panes, pane] }],
    favorites: [],
    recents: [],
    look: 'dark',
  });
  const terminal = {
    id: 'terminal-1',
    type: 'terminal',
    path: request.location,
    profileID: serverTerminalProfileID,
  };

  it('keeps the server and the folder, and nothing the shell printed or the person typed', () => {
    const parsed = stateSchema.safeParse(
      saved({ ...terminal, output: 'printed on the server', input: 'typed by the person' }),
    );
    expect(parsed.success).toBe(true);
    const pane = parsed.data!.workspaces[0]!.panes.find((item) => item.id === 'terminal-1');
    expect(pane).toEqual(terminal);
  });

  it('refuses a server path that is not normalized', () => {
    expect(
      stateSchema.safeParse(saved({ ...terminal, path: 'viewer-sftp://server01/srv/../etc' }))
        .success,
    ).toBe(false);
  });
});

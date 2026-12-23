// @vitest-environment jsdom
import { randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { Desktop } from '@/desktop/bridge';
import { RequestGate } from '@/desktop/ipc/request-gate';
import { JournalActivity } from '@/desktop/journal/activity';
import type { JournalStore } from '@/desktop/journal/store';
import { WorkspaceSessions } from '@/desktop/windows/workspace-sessions';
import type { ApiMethod, ApiResult, ViewerAPI } from '@/domain/contracts';
import type { CapturedTarget } from '@/domain/automation/actions';
import type { GitActionReply, GitActionRequest } from '@/domain/comparison/git-actions';
import { useAgentCatalog } from '@/renderer/app/useAgentCatalog';
import { CommandRegistry, type CommandContext } from '@/renderer/commands/registry';
import { captureTarget } from '@/renderer/commands/target';
import { activeWorkspace, initialize } from '@/renderer/state/store';
import { temporaryRoot, trashTemporary } from '@tools/temporary';
import { stubWindow, windowRecords } from './support/window-records';

vi.mock('electron', () => ({ app: {} }));

const roots: string[] = [];
afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  for (const root of roots.splice(0)) await trashTemporary(root);
});

async function fixture() {
  const root = await realpath(await temporaryRoot('viewer-catalog-readiness-'));
  roots.push(root);
  const sessions = new WorkspaceSessions();
  const workspaceID = sessions.create(root);
  const owner = 7;
  const { records, dispatches } = windowRecords(sessions);
  records.add(stubWindow(owner).window, 'viewer', workspaceID);
  const record = records.require(owner);
  const state = sessions.open(owner, root, workspaceID);
  // Exercise the real IPC handler table and ownership adapter without constructing
  // desktop services, opening a native window, or spawning a Git process.
  const desktop = Object.create(Desktop.prototype) as Desktop;
  const git = vi.fn(async (request: GitActionRequest): Promise<GitActionReply> => ({
    id: request.id,
    root: request.target.directory,
    title: 'Git status',
  }));
  const chat = vi.fn(async (_request: unknown, _owner: number, origin: unknown) => {
    if (!origin) throw new Error('Focus a folder or file plane before opening Chat.');
    return origin;
  });
  Reflect.set(desktop, 'workspaceSessions', sessions);
  Object.assign(desktop, { records, dispatches, saves: {} });
  Reflect.set(desktop, 'transforms', {});
  Reflect.set(desktop, 'operations', {});
  const events: Parameters<JournalStore['record']>[0][] = [];
  const activity = new JournalActivity({
    record: (event) => {
      events.push(event);
    },
  });
  Reflect.set(desktop, 'activity', activity);
  Reflect.set(desktop, 'gitActions', { start: git });
  Reflect.set(desktop, 'chats', { request: chat });
  const gate = new RequestGate({
    records,
    dispatches,
    activity,
    allowedURL: () => true,
    handlers: () => Reflect.get(desktop, 'createHandlers').call(desktop),
    publicText: (text) => text,
  });
  const call = <K extends ApiMethod>(method: K, args: unknown, sender: number) =>
    gate.call(method, args, sender) as ApiResult<K>;
  const publish = vi.fn<ViewerAPI['commandsPublish']>(async (...args) => {
    call('commandsPublish', args, owner);
  });
  Object.assign(window, { viewer: { save: vi.fn(async () => {}), commandsPublish: publish } });
  initialize({ home: root, platform: 'darwin', state, locations: [], openPaths: [] });
  const controller = {
    rootID: (id: string) => (activeWorkspace().roots.includes(id) ? id : undefined),
  };
  const context = (): CommandContext => {
    const pane = activeWorkspace().panes[0]!;
    return {
      scope: 'folder',
      workspaceID,
      paneID: pane.id,
      rootID: pane.id,
      path: pane.path,
      directory: pane.path,
      folder: pane.type === 'folder' ? pane : undefined,
      selection: [],
      jobs: [],
      clipboard: null,
    };
  };
  const registry = new CommandRegistry();
  registry.register('window', { context, definitions: () => [] });
  const target = () => captureTarget(context(), controller);
  const invokeGit = (target: CapturedTarget) =>
    call('gitAction', [{ id: randomUUID(), kind: 'status', target }], owner);
  const invokeChat = () => call('chat', [{ kind: 'create', paths: [] }], owner);
  return {
    root,
    desktop,
    owner,
    record,
    registry,
    controller,
    context,
    publish,
    git,
    chat,
    target,
    invokeGit,
    invokeChat,
    events,
  };
}

describe('cold human command origin publication', () => {
  it('admits Git and supplies Chat origin before any publication timer can run', async () => {
    const f = await fixture();
    vi.useFakeTimers();
    renderHook(() =>
      useAgentCatalog({
        registry: f.registry,
        controller: f.controller,
        context: f.context,
      }),
    );
    await expect(f.invokeGit(f.target())).resolves.toMatchObject({ root: f.root });
    await expect(f.invokeChat()).resolves.toMatchObject({ target: { panePath: f.root } });
    expect(f.publish).toHaveBeenCalledOnce();
    expect(f.git).toHaveBeenCalledOnce();
    expect(f.events[0]?.origin).toEqual({
      windowID: f.record.originID,
      workspaceID: f.record.workspaceID,
      planeID: f.target().paneID,
    });
    await expect(f.invokeGit({ ...f.target(), rootID: 'another-root' })).rejects.toThrow(
      'folder or workspace this started from',
    );
    f.record.workspaceID = 'another-workspace';
    await expect(f.invokeGit(f.target())).rejects.toThrow('folder or workspace this started from');
    expect(f.git).toHaveBeenCalledOnce();
  });

  it('publishes a changed hook origin immediately while registry updates stay coalesced', async () => {
    const f = await fixture();
    vi.useFakeTimers();
    const view = renderHook(
      ({ context }) =>
        useAgentCatalog({
          registry: f.registry,
          controller: f.controller,
          context,
        }),
      { initialProps: { context: f.context } },
    );
    for (let count = 0; count < 10; count++) {
      act(() => f.registry.touch());
      view.rerender({ context: () => f.context() });
    }
    await expect(f.invokeGit(f.target())).resolves.toMatchObject({ root: f.root });
    expect(f.publish).toHaveBeenCalledTimes(11);
    act(() => {
      for (let count = 0; count < 50; count++) f.registry.touch();
    });
    expect(f.publish).toHaveBeenCalledTimes(11);
    await act(async () => vi.advanceTimersByTimeAsync(80));
    expect(f.publish).toHaveBeenCalledTimes(12);
    act(() => f.registry.touch());
    view.unmount();
    await act(async () => vi.advanceTimersByTimeAsync(80));
    expect(f.publish).toHaveBeenCalledTimes(12);
  });
});

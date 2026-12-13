// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SessionPlane from '../src/renderer/chat/SessionPlane';
import { initialize, activeWorkspace } from '../src/renderer/state/store';
import { SessionsDialog } from '../src/renderer/chat/SessionsDialog';
import type { TaskArea } from '../src/domain/workspaces/tasks';
import { addContentPane } from '../src/renderer/state/panes';
import type { FileEntry } from '../src/domain/contracts';

const workspace = vi.hoisted(() => ({
  open: vi.fn(),
  newChat: vi.fn(async () => {}),
  openGitDiff: vi.fn(async () => {}),
  openTaskMember: vi.fn(async () => 'agent-view'),
  focusPane: vi.fn(),
}));
vi.mock('../src/renderer/workspace/context', () => ({ useWorkspace: () => workspace }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('frames an attached conversation after the modal has restored focus', async () => {
  HTMLDialogElement.prototype.showModal ??= function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.removeAttribute('open');
  };
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  const id = crypto.randomUUID();
  Object.assign(window, {
    viewer: {
      save: vi.fn(async () => {}),
      onEvent: () => () => {},
      chat: vi.fn(async () => []),
      agentSessions: vi.fn(async () => ({
        kind: 'list',
        sessions: [
          {
            id,
            title: 'Review parser',
            clientName: 'Adapter',
            directory: '/fixture',
            updated: 1,
            sequence: 1,
            status: 'waiting',
          },
        ],
      })),
    },
  });
  initialize({ home: '/fixture', platform: 'darwin', state: null, locations: [], openPaths: [] });
  const area: TaskArea = {
    id: crypto.randomUUID(),
    name: 'Task',
    checkout: { path: '/fixture', observed: 1 },
    members: [],
    created: 1,
    updated: 1,
  };
  activeWorkspace().taskAreas = [area];
  const close = vi.fn(() => view.unmount());
  const view = render(<SessionsDialog area={area} onClose={close} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Attach' }));
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(workspace.focusPane).not.toHaveBeenCalled();
  frames.shift()!(0);
  expect(workspace.focusPane).not.toHaveBeenCalled();
  frames.shift()!(16);
  expect(workspace.focusPane).toHaveBeenCalledWith('agent-view', { activate: true });
  expect(activeWorkspace().taskAreas![0]!.members[0]?.title).toBe('Review parser');
});
it('shows exact reported status and opens current referenced files and diffs as linked planes', async () => {
  const file = {
    path: '/fixture/source.ts',
    identity: '1:2',
    modified: 1,
    size: 20,
    directory: false,
  } as FileEntry;
  Object.assign(window, {
    viewer: {
      stat: vi.fn(async () => file),
      save: vi.fn(async () => {}),
      onEvent: () => () => {},
      agentSessions: vi.fn(async () => ({
        kind: 'session',
        session: {
          title: 'Working on parser',
          clientName: 'Named adapter',
          directory: '/fixture',
          sequence: 3,
          updated: 1000,
          status: 'waiting',
          entries: [
            {
              id: 'a',
              role: 'assistant',
              text: 'Ready for review.',
              links: [
                { kind: 'file', path: file.path, line: 4 },
                { kind: 'git-diff', path: file.path },
              ],
            },
          ],
        },
      })),
    },
  });
  initialize({ home: '/fixture', platform: 'darwin', state: null, locations: [], openPaths: [] });
  addContentPane({
    id: 'session',
    type: 'chat',
    path: '/fixture',
    conversationID: crypto.randomUUID(),
    externalSessionID: crypto.randomUUID(),
  });
  render(
    <SessionPlane
      pane={{
        id: 'session',
        type: 'chat',
        path: '/fixture',
        conversationID: 'id',
        externalSessionID: 'id',
      }}
    />,
  );
  expect((await screen.findByText(/^Reported waiting/)).textContent).toContain('Reported waiting');
  fireEvent.click(screen.getByRole('button', { name: 'Open “source.ts:4”' }));
  await waitFor(() =>
    expect(workspace.open).toHaveBeenCalledWith(
      file,
      'session',
      expect.objectContaining({
        activate: true,
        evidence: expect.objectContaining({ anchor: { kind: 'text', line: 4, start: 0, end: 0 } }),
      }),
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Show Changes to “source.ts”' }));
  expect(workspace.openGitDiff).toHaveBeenCalledWith(file.path, 'session');
});

it('answers Where are we across projects and keeps saved conversations apart from live reports', async () => {
  HTMLDialogElement.prototype.showModal ??= function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.removeAttribute('open');
  };
  const agentSessions = vi.fn(async () => ({
    kind: 'list',
    connections: [],
    sessions: [
      {
        id: 'old',
        clientName: 'Claude Code',
        history: 'claude',
        directory: '/work/Assembly',
        title: 'Check plates',
        status: 'historical',
        updated: 1,
      },
      {
        id: 'exec',
        clientName: 'Codex',
        history: 'codex',
        background: true,
        directory: '/work/Assembly',
        title: 'Worker 1',
        status: 'historical',
        updated: 2,
      },
      {
        id: 'live',
        clientName: 'Code review',
        directory: '/work/Site',
        title: 'Review navigation',
        status: 'waiting',
        updated: 3,
      },
    ],
  }));
  Object.assign(window, { viewer: { onEvent: () => () => {}, agentSessions } });
  render(<SessionsDialog onClose={() => {}} />);
  expect(await screen.findByText('Review navigation')).toBeTruthy();
  expect(screen.getByText('Check plates')).toBeTruthy();
  expect(screen.queryByText('Worker 1')).toBeNull();
  expect(screen.getByText(/1 session needs attention/)).toBeTruthy();
  fireEvent.change(screen.getByRole('searchbox', { name: 'Find project or conversation' }), {
    target: { value: 'ASSEMBLY' },
  });
  expect(screen.queryByText('Review navigation')).toBeNull();
  expect(screen.getByText('Check plates')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Show sessions Conversations' }));
  fireEvent.click(screen.getByRole('menuitemradio', { name: /Background runs/ }));
  expect(screen.getByText('Worker 1')).toBeTruthy();
  expect(screen.queryByText('Check plates')).toBeNull();
  fireEvent.click(screen.getByText('Local History'));
  fireEvent.click(screen.getByRole('button', { name: 'Connect Codex' }));
  await waitFor(() =>
    expect(agentSessions).toHaveBeenCalledWith({ kind: 'connect', source: 'codex' }),
  );
});

it('prepares an editable, unsent handoff without attaching the source folder or tool output', async () => {
  const session = {
    id: 'id',
    title: 'Check bolts',
    directory: '/work',
    history: 'codex',
    clientName: 'Codex',
    externalID: 'orig',
    updated: 1,
    status: 'historical',
    entries: [
      { role: 'user', text: 'Check bolt sizes', id: '1' },
      { role: 'tool', text: 'Sensitive command', id: '2' },
      { role: 'assistant', text: 'Verify units', id: '3' },
    ],
  };
  Object.assign(window, {
    viewer: {
      onEvent: () => () => {},
      agentSessions: vi.fn(async () => ({ kind: 'session', session })),
    },
  });
  render(
    <SessionPlane
      pane={{
        id: 'pane',
        path: '/work',
        type: 'chat',
        conversationID: 'id',
        externalSessionID: 'id',
      }}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Prepare Handoff…' }));
  const input = screen.getByRole('textbox', { name: 'Handoff brief' }) as HTMLTextAreaElement;
  expect(input.value).toContain('Check bolt sizes');
  expect(input.value).toContain('Verify units');
  expect(input.value).not.toContain('Sensitive command');
  expect(workspace.newChat).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: 'Inspect this measurement' } });
  fireEvent.click(screen.getByRole('button', { name: 'Open as Chat Draft' }));
  await waitFor(() =>
    expect(workspace.newChat).toHaveBeenCalledWith([], 'Inspect this measurement', false),
  );
});

it('keeps large conversation histories from hiding newer work in another folder', async () => {
  HTMLDialogElement.prototype.showModal ??= function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.removeAttribute('open');
  };
  const sessions = Array.from({ length: 45 }, (_, index) => ({
    id: String(index),
    directory: index === 44 ? '/work/March' : '/work/April',
    title: 'Question ' + index,
    updated: 90 - index,
    status: 'historical',
    clientName: 'Codex',
    history: 'codex',
  }));
  Object.assign(window, {
    viewer: {
      onEvent: () => () => {},
      agentSessions: vi.fn(async () => ({ kind: 'list', sessions })),
    },
  });
  render(<SessionsDialog onClose={() => {}} />);
  expect(await screen.findByText('Question 0')).toBeTruthy();
  expect(screen.getByText('Question 44')).toBeTruthy();
  expect(screen.queryByText('Question 8')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Show 41 More' }));
  expect(screen.getByText('Question 8')).toBeTruthy();
});

it('builds a local cross-project brief from selected messages, with no tool output or automatic submission', async () => {
  HTMLDialogElement.prototype.showModal ??= function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.removeAttribute('open');
  };
  const sessions = ['Assembly', 'Delivery', 'Assembly'].map((project, index) => ({
    id: crypto.randomUUID(),
    directory: '/work/' + project,
    clientName: index === 1 ? 'Claude Code' : 'Codex',
    title: 'Check ' + index,
    updated: 100 - index,
    sequence: 0,
    status: 'historical',
    history: index === 1 ? 'claude' : 'codex',
  }));
  const agentSessions = vi.fn(async (req: { kind: string; id?: string }) => {
    if (req.kind === 'list') return { kind: 'list', sessions, connections: [] };
    const source = sessions.find((session) => session.id === req.id)!;
    return {
      kind: 'session',
      session: {
        ...source,
        entries: [
          { role: 'user', text: 'Inspect the ' + source.title, id: 'a' },
          { role: 'tool', text: 'Private output', id: 'b' },
          { role: 'assistant', text: 'Three results for ' + source.title, id: 'c' },
        ],
      },
    };
  });
  const agentWork = vi.fn(async () => ({
    kind: 'status',
    global: { mode: 'batch', concurrency: 2, minutes: 10, calls: 8, retries: 0, rounds: 3 },
    memory: {},
    providers: [],
    runs: [],
    revision: 1,
  }));
  Object.assign(window, {
    viewer: { agentSessions, agentWork, onEvent: () => () => {} },
  });
  initialize({ home: '/work', platform: 'darwin', locations: [], state: null, openPaths: [] });
  render(<SessionsDialog onClose={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Catch Up…' }));
  expect(agentSessions.mock.calls.filter(([req]) => req.kind === 'read')).toHaveLength(0);
  expect(screen.getByRole('checkbox', { name: 'Include Check 0' })).toHaveProperty('checked', true);
  expect(screen.getByRole('checkbox', { name: 'Include Check 2' })).toHaveProperty(
    'checked',
    false,
  );
  const project = screen.getByRole('button', { name: 'Project for this run Assembly' });
  expect(project.closest('label')).toHaveProperty('title', '/work/Assembly');
  fireEvent.click(project);
  expect(
    screen.getByRole('menuitemradio', { name: /^Assembly/ }).getAttribute('aria-checked'),
  ).toBe('true');
  fireEvent.click(screen.getByRole('menuitemradio', { name: /^Assembly/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Review Brief…' }));
  expect(await screen.findByRole('textbox', { name: 'Goal' })).toHaveProperty(
    'value',
    expect.stringContaining('open questions'),
  );
  expect(agentSessions.mock.calls.filter(([req]) => req.kind === 'read')).toHaveLength(2);
  expect(screen.getByRole('textbox', { name: '1. Assembly · Codex' })).toBeDefined();
  expect(screen.getByRole('textbox', { name: '2. Delivery · Claude Code' })).toBeDefined();
  const text = screen
    .getAllByRole('textbox')
    .map((field) => (field as HTMLTextAreaElement).value)
    .join('\n');
  expect(text).toContain('Three results for Check 0');
  expect(text).toContain('Inspect the Check 1');
  expect(text).not.toMatch(/Private output|Check 2|\/work/);
  expect(agentWork).toHaveBeenCalledWith({ kind: 'status', directory: '/work/Assembly' });
  expect(agentWork).toHaveBeenCalledTimes(1);
  expect(workspace.newChat).not.toHaveBeenCalled();
});

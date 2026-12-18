// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TerminalPane, Workspace } from '../src/domain/contracts';
import type { TerminalStart } from '../src/domain/automation/actions';
import type { DeclaredCommand } from '../src/domain/terminals/declared-commands';
import type {
  DeclaredStartOutcome,
  DeclaredStartPresentation,
  DeclaredStartReference,
} from '../src/domain/terminals/declared-starts';
import type { WorkspaceController } from '../src/renderer/workspace/context';

const fake = vi.hoisted(() => ({
  session: vi.fn(async () => ({
    terminal: { cols: 132, rows: 40 },
    input: '',
    started: false,
    disposed: false,
    starting: undefined as Promise<void> | undefined,
    park: vi.fn(),
  })),
  started: vi.fn(async (_id: string, session: { started: boolean }) => {
    session.started = true;
  }),
}));
vi.mock('../src/renderer/state/persistence', async (original) => ({
  ...(await original<object>()),
  flushState: vi.fn(async () => {}),
}));
vi.mock('../src/renderer/terminals/sessions', () => ({
  terminalSession: fake.session,
  terminalStarted: fake.started,
  trimTerminals: vi.fn(),
}));
import { StoppedTerminal } from '../src/renderer/terminals/StoppedTerminal';
import {
  agentTerminalWork,
  forgetTerminalStart,
  terminalStartAllowed,
} from '../src/renderer/terminals/start-authority';
import { WorkspaceContext } from '../src/renderer/workspace/context';
import { getState, initialize } from '../src/renderer/state/store';
import { activeWorkspace, savePatch } from '../src/renderer/state/core';
import { sampleWorkspace } from './workspace-definition-fixtures';

const scope = 'surface';
const commands: DeclaredCommand[] = [
  {
    file: 'package.json',
    source: 'package.json',
    relativeSource: 'package.json',
    name: 'dev',
    line: 'pnpm run dev',
    detail: 'vite',
  },
  {
    file: 'package.json',
    source: 'package.json',
    relativeSource: 'package.json',
    name: 'test',
    line: 'pnpm run test',
    detail: 'vitest run',
  },
];
const viewer = {
  save: vi.fn(async () => {}),
  declaredCommands: vi.fn(async (_directory: string) => ({ commands })),
  terminalDeclaredCommand: vi.fn(
    async (
      _request: TerminalStart,
      _reference: DeclaredStartReference,
    ): Promise<DeclaredStartPresentation> => ({
      kind: 'available',
      line: 'pnpm run dev',
      file: 'package.json',
      approved: false,
    }),
  ),
  terminalDeclaredStart: vi.fn(
    async (
      _request: TerminalStart,
      _reference: DeclaredStartReference,
    ): Promise<DeclaredStartOutcome> => ({ kind: 'started' }),
  ),
};

function open(declared?: DeclaredStartReference) {
  const pane: TerminalPane = {
    id: 'terminal',
    type: 'terminal',
    path: '/home/sample/projects/site',
    profileID: 'login',
    startOnOpen: false,
    ...(declared ? { declared } : {}),
  };
  const workspace: Workspace = sampleWorkspace('workspace', { panes: [pane], roots: [pane.id] });
  Object.assign(window, { viewer });
  initialize({
    home: '/home/sample',
    platform: 'darwin',
    locations: [],
    state: null,
    openPaths: [],
  });
  savePatch({ workspaces: [workspace], activeWorkspace: workspace.id });
  const controller = { rootID: (id: string) => id } as unknown as WorkspaceController;
  const view = render(
    createElement(
      WorkspaceContext.Provider,
      { value: controller },
      <StoppedTerminal pane={pane} scope={scope} />,
    ),
  );
  const saved = () =>
    activeWorkspace(getState()).panes.find((item) => item.id === pane.id) as TerminalPane;
  return { view, pane, saved };
}

beforeEach(() => {
  vi.clearAllMocks();
  forgetTerminalStart('terminal');
});
afterEach(() => {
  agentTerminalWork('agent', false);
  cleanup();
});

describe('a stopped terminal', () => {
  it('lists the folder’s declared commands under Start Terminal, which stays the main button', async () => {
    const { view } = open();
    const start = view.getByRole('button', { name: 'Start Terminal' });
    expect(start.className).toContain('primary');
    // its folder shows as a path label, home as ~
    expect(view.container.querySelector('.path-field .path-label-text')?.textContent).toBe(
      '~/projects/site',
    );
    const row = await view.findByRole('button', { name: /pnpm run dev/ });
    expect(row.textContent).toContain('vite');
    expect(view.getByRole('button', { name: /pnpm run test/ })).toBeDefined();
    expect(viewer.declaredCommands).toHaveBeenCalledWith('/home/sample/projects/site');
    // the rows come after the button in the panel, so their arrival does not move it
    expect(start.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(viewer.terminalDeclaredCommand).not.toHaveBeenCalled();
  });

  it('starts the shell with a chosen line by naming its entry, and remembers the entry on the plane', async () => {
    const { view, saved } = open();
    fireEvent.click(await view.findByRole('button', { name: /pnpm run dev/ }));
    await waitFor(() => expect(viewer.terminalDeclaredStart).toHaveBeenCalledOnce());
    const [request, reference] = viewer.terminalDeclaredStart.mock.calls[0]!;
    expect(request).toEqual({
      id: 'terminal',
      workspaceID: 'workspace',
      rootID: 'terminal',
      cwd: '/home/sample/projects/site',
      profileID: 'login',
      cols: 132,
      rows: 40,
    });
    // the entry, never the text: the desktop reads the line from the file
    expect(reference).toEqual({ source: 'package.json', name: 'dev' });
    await waitFor(() => expect(terminalStartAllowed('terminal', scope)).toBe(true));
    expect(saved().declared).toEqual({ source: 'package.json', name: 'dev' });
    expect(fake.started).toHaveBeenCalledOnce();
  });

  it('opens a plain shell from Start Terminal and remembers nothing', async () => {
    const { view, saved } = open();
    fireEvent.click(view.getByRole('button', { name: 'Start Terminal' }));
    expect(terminalStartAllowed('terminal', scope)).toBe(true);
    expect(viewer.terminalDeclaredStart).not.toHaveBeenCalled();
    expect(saved().declared).toBeUndefined();
  });

  it('stays as it was when the approval is declined', async () => {
    viewer.terminalDeclaredStart.mockResolvedValueOnce({ kind: 'declined' });
    const { view, saved } = open();
    fireEvent.click(await view.findByRole('button', { name: /pnpm run dev/ }));
    await waitFor(() => expect(viewer.terminalDeclaredStart).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(view.getByRole('button', { name: 'Start Terminal' })).toHaveProperty(
        'disabled',
        false,
      ),
    );
    expect(terminalStartAllowed('terminal', scope)).toBe(false);
    expect(saved().declared).toBeUndefined();
    expect(fake.started).not.toHaveBeenCalled();
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('says why a start failed and keeps the panel', async () => {
    viewer.terminalDeclaredStart.mockResolvedValueOnce({
      kind: 'failed',
      message: 'The command changed during approval. Review it again.',
    });
    const { view } = open();
    fireEvent.click(await view.findByRole('button', { name: /pnpm run dev/ }));
    expect((await view.findByRole('alert')).textContent).toBe(
      'The command changed during approval. Review it again.',
    );
    expect(terminalStartAllowed('terminal', scope)).toBe(false);
    expect(view.getByRole('button', { name: 'Start Terminal' })).toBeDefined();
  });
});

describe('a stopped terminal that remembers a declared command', () => {
  const remembered = { source: 'package.json', name: 'dev' };

  it('offers Run with the line as the file has it now, and Shell only beside it', async () => {
    const { view } = open(remembered);
    const run = await view.findByRole('button', { name: 'Run pnpm run dev' });
    expect(run.className).toContain('primary');
    expect(view.getByRole('button', { name: 'Shell only' }).className).toContain('secondary');
    expect(view.queryByRole('button', { name: 'Start Terminal' })).toBeNull();
    expect(
      view.getByText('Declared in package.json. Viewer asks before running it here.'),
    ).toBeDefined();
    expect(viewer.terminalDeclaredCommand.mock.calls[0]![1]).toEqual(remembered);
    // one decision at a time: the other commands are a Shell only away
    expect(viewer.declaredCommands).not.toHaveBeenCalled();

    fireEvent.click(run);
    await waitFor(() => expect(viewer.terminalDeclaredStart).toHaveBeenCalledOnce());
    expect(viewer.terminalDeclaredStart.mock.calls[0]![1]).toEqual(remembered);
    await waitFor(() => expect(terminalStartAllowed('terminal', scope)).toBe(true));
  });

  it('does not announce an approval for a line approved here before', async () => {
    viewer.terminalDeclaredCommand.mockResolvedValueOnce({
      kind: 'available',
      line: 'pnpm run dev',
      file: 'package.json',
      approved: true,
    });
    const { view } = open(remembered);
    await view.findByRole('button', { name: 'Run pnpm run dev' });
    expect(view.getByText('Declared in package.json')).toBeDefined();
    expect(view.queryByText(/Viewer asks/)).toBeNull();
  });

  it('opens a shell without the command from Shell only, and keeps the entry for next time', async () => {
    const { view, saved } = open(remembered);
    fireEvent.click(await view.findByRole('button', { name: 'Shell only' }));
    expect(terminalStartAllowed('terminal', scope)).toBe(true);
    expect(viewer.terminalDeclaredStart).not.toHaveBeenCalled();
    expect(saved().declared).toEqual(remembered);
  });

  it('says so when the folder no longer declares it, and offers the shell and what is declared', async () => {
    viewer.terminalDeclaredCommand.mockResolvedValueOnce({ kind: 'unavailable' });
    const { view } = open(remembered);
    expect(
      (await view.findByText('The command this terminal ran is no longer declared in its folder.'))
        .tagName,
    ).toBe('P');
    expect(view.getByRole('button', { name: 'Start Terminal' })).toBeDefined();
    expect(await view.findByRole('button', { name: /pnpm run test/ })).toBeDefined();
    expect(view.queryByRole('button', { name: /^Run / })).toBeNull();
  });

  it('offers only the shell while an agent works in the window, and says the command waits', async () => {
    agentTerminalWork('agent', true);
    const { view } = open(remembered);
    expect(view.getByRole('button', { name: 'Start Terminal' })).toBeDefined();
    expect(
      view.getByText('Its declared command waits while an agent works in this window.'),
    ).toBeDefined();
    expect(view.queryByRole('button', { name: /^Run / })).toBeNull();
    expect(viewer.terminalDeclaredCommand).not.toHaveBeenCalled();
    expect(viewer.declaredCommands).not.toHaveBeenCalled();
  });
});

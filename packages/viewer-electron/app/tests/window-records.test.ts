import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import type { ActionContext } from '@/domain/services';
import type { LaunchRequest } from '@/domain/workspaces/launch';
import { WindowLifetime } from '@/desktop/windows/window-lifetime';
import { lifetimePorts, stubWindow, windowRecords } from './support/window-records';

vi.mock('electron', () => ({}));

const publication = (workspaceID: string) => ({
  target: { workspaceID, rootID: 'r', paneID: 'p', directory: '/Projects', selection: [] },
  commands: [],
});
const context = { workspaceID: 'w-1' } as unknown as ActionContext;

describe('the front window', () => {
  it('keeps what the previous window published until a new one is selected', () => {
    const { records } = windowRecords();
    const first = stubWindow(1);
    const second = stubWindow(2);
    records.add(first.window, 'viewer');
    records.publish(1, publication('w-1'));
    records.publishContext(1, context);
    records.add(second.window, 'viewer');
    expect(records.front).toBe(second.window);
    expect(records.commandCatalog?.target.workspaceID).toBe('w-1');
    records.select(2);
    expect(records.commandCatalog).toBeUndefined();
    expect(records.context).toBeUndefined();
  });

  it('is never Settings, and passes to another workspace window when it closes', () => {
    const { records } = windowRecords();
    const first = stubWindow(1);
    const second = stubWindow(2);
    records.add(first.window, 'viewer');
    records.publish(1, publication('w-1'));
    records.add(second.window, 'viewer');
    records.add(stubWindow(3).window, 'settings');
    records.select(3);
    expect(records.front).toBe(second.window);
    records.remove(2);
    expect(records.replaceFront(second.window)).toBe(false);
    expect(records.front).toBe(first.window);
    expect(records.commandCatalog?.target.workspaceID).toBe('w-1');
    records.remove(1);
    expect(records.replaceFront(first.window)).toBe(true);
    expect(records.front).toBeUndefined();
  });

  it('has no context once it is destroyed', () => {
    const { records } = windowRecords();
    const first = stubWindow(1);
    records.add(first.window, 'viewer');
    records.publishContext(1, context);
    expect(records.context).toBe(context);
    vi.mocked(first.window.isDestroyed).mockReturnValue(true);
    expect(records.context).toBeUndefined();
  });
});

describe('files and launches that wait for a window', () => {
  it('gives files opened before any window to the first that starts, once', () => {
    const { records } = windowRecords();
    records.open(['/Projects/a.txt']);
    const first = stubWindow(1);
    records.add(first.window, 'viewer');
    const launch = { kind: 'folder' } as unknown as LaunchRequest;
    records.launchIn(1, launch);
    expect(records.takeWaiting(1)).toEqual({ paths: ['/Projects/a.txt'], launches: [launch] });
    expect(records.takeWaiting(1)).toEqual({ paths: [], launches: [] });
    expect(first.sent).toEqual([]);
  });

  it('sends what came between its start and its commands, files before launches', () => {
    const { records } = windowRecords();
    const first = stubWindow(1);
    records.add(first.window, 'viewer');
    records.takeWaiting(1);
    records.launchIn(1, { kind: 'folder' } as unknown as LaunchRequest);
    records.open(['/Projects/b.txt']);
    records.publish(1, publication('w-1'));
    expect(first.sent.map((event) => event.type)).toEqual(['open', 'launch']);
    records.open(['/Projects/c.txt']);
    expect(first.sent.at(-1)).toEqual({ type: 'open', paths: ['/Projects/c.txt'] });
  });

  it('refuses a launch into a window that has closed', () => {
    const { records } = windowRecords();
    expect(() => records.launchIn(1, {} as LaunchRequest)).toThrow('The target window closed.');
  });
});

it('checks a captured target against the workspace the window shows now', () => {
  const { records } = windowRecords({
    owner: (workspaceID) => (workspaceID === 'w-1' ? 1 : undefined),
    focus: vi.fn(),
    snapshot: () => undefined,
    reserve: vi.fn(),
  });
  records.add(stubWindow(1).window, 'viewer', 'w-1');
  const planeOwners = { p: 'r' };
  records.publish(1, { ...publication('w-1'), planeOwners });
  expect(records.target(1)).toMatchObject({ alive: true, workspaceID: 'w-1', owners: planeOwners });
  expect(records.savedWorkspace(1)).toEqual({ workspaceID: 'w-1', workspaces: [] });
  // it shows another workspace, whose commands it has not published
  records.assignWorkspace(1, 'w-2');
  expect(records.target(1)).toMatchObject({ alive: false, owners: undefined });
  expect(records.savedWorkspace(1)).toBeUndefined();
});

describe('a window’s end', () => {
  /** Every service call a window event makes, in order. */
  function calls(ports: ReturnType<typeof lifetimePorts>): string[] {
    return Object.entries(ports.services)
      .flatMap(([name, service]) =>
        Object.values(service).flatMap((mock) =>
          (mock as Mock).mock.invocationCallOrder.map((order) => ({ name, order })),
        ),
      )
      .sort((a, b) => a.order - b.order)
      .map(({ name }) => name);
  }

  it('lets go of every service, then of its workspace, in this order', () => {
    const windows = windowRecords();
    const ports = lifetimePorts(windows);
    const { window } = stubWindow(1);
    new WindowLifetime(ports).attach(window, 'viewer');
    vi.mocked(ports.workspaceClosed).mockImplementation(() =>
      expect(windows.records.get(1)).toBeUndefined(),
    );
    window.emit('closed');
    expect(calls(ports)).toEqual([
      'servers',
      'cameras',
      'observation',
      'agentWork',
      'speech',
      'fabrication',
      'backups',
      'browsers',
      'mediaDocuments',
      'optimizationReviews',
      'chats',
      'canvases',
      'gitActions',
      'worktrees',
      'agentTaskWorkflows',
      'taskRequests',
      'personTaskWorkflows',
      'gitReviews',
      'terminals',
      'executions',
      'watchers',
      'comparisonSources',
      'previews',
      'webPreviews',
      'checksums',
      'downloads',
    ]);
    expect(ports.workspaceClosed).toHaveBeenCalledExactlyOnceWith(1);
    expect(ports.lastWorkspaceClosed).toHaveBeenCalledOnce();
  });

  it('ends a recording as the window is left, and only a recording', () => {
    const windows = windowRecords();
    const ports = lifetimePorts(windows);
    const { window } = stubWindow(1);
    new WindowLifetime(ports).attach(window, 'viewer');
    window.emit('blur');
    expect(ports.services.speech.stopRecording).not.toHaveBeenCalled();
    ports.services.speech.dictating.mockReturnValue(true);
    window.emit('blur');
    expect(ports.services.speech.stopRecording).toHaveBeenCalledExactlyOnceWith(1);
  });
});

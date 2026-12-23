import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { temporaryRoot } from '@tools/temporary';
import { checkHistoryFolder } from '@/desktop/files/folder-history';
import { afterEach, expect, it, vi } from 'vitest';
import { Desktop } from '@/desktop/bridge';
import { RememberedFolders } from '@/desktop/windows/remembered-folders';
import { WorkspaceSaves } from '@/desktop/windows/workspace-saves';
import { WorkspaceStartup } from '@/desktop/windows/workspace-startup';
import { stubWindow, windowRecords } from './support/window-records';
import { WorkspaceSessions } from '@/desktop/windows/workspace-sessions';
import { defaultSettings } from '@/domain/services';
import type { DefinitionCatalog } from '@/domain/workspaces/definitions/schema';

vi.mock('electron', () => ({ app: { getPath: () => '/fixtures' } }));
afterEach(() => vi.useRealTimers());

export function launchFixture(
  check: (path: string) => Promise<{ directory: boolean }>,
  paths = ['/fixtures/never'],
  cached: string[] = [],
) {
  const sessions = new WorkspaceSessions();
  const state = sessions.open(1, '/fixtures');
  sessions.close(1);
  state.visits = Object.fromEntries(paths.map((path) => [path, { count: 1, last: 1 }]));
  const settings = { settings: defaultSettings('/fixtures') };
  const opened = new WorkspaceSessions();
  const { records, dispatches } = windowRecords(opened);
  records.add(stubWindow(1).window, 'viewer');
  const prepared = vi.fn();
  const folders = new RememberedFolders({
    checks: { check, paths: cached, clear: () => {}, remap: () => {}, close: async () => {} },
    sessions: opened,
    prepared,
  });
  const shared = {
    sessions: opened,
    records,
    folders,
    storage: { load: async () => ({ state }), save: async () => {}, layoutProtected: false },
    settings: { load: async () => {}, seedFolders: async () => {}, snapshot: () => settings },
    settingsChanged: () => {},
    diagnoseFailure: () => {},
  };
  const startup = new WorkspaceStartup({
    ...shared,
    home: '/fixtures',
    sampleHome: false,
    serversAvailable: false,
    dispatches,
    saves: { withPreferences: (value: unknown) => value },
    fileAccess: { load: async () => {} },
    definitions: {
      load: async () => {},
      snapshot: (): DefinitionCatalog => ({
        revision: 0,
        file: { path: '/fixtures/workspaces.jsonc', state: 'absent' },
        projectManager: {
          path: '/fixtures/projects.json',
          state: 'absent',
          projects: 0,
          missing: 0,
          disabled: 0,
          remote: 0,
          duplicateKeys: 0,
        },
        definitions: [],
        diagnostics: [],
      }),
    },
    credentials: { load: async () => {}, ids: () => [] },
    initialFolder: () => '/fixtures',
    index: { reconfigure: async () => {} },
    files: { warmPreviews: async () => {} },
    actions: { load: async () => {} },
    watchRules: { start: async () => {} },
    agentAccess: { configure: async () => {} },
  } as unknown as ConstructorParameters<typeof WorkspaceStartup>[0]);
  return Object.assign(() => startup.bootstrap(1), {
    stop: () => folders.cancel(),
    prepared,
    shared,
  });
}

it('returns the real bootstrap before a remembered folder check can answer', async () => {
  vi.useFakeTimers();
  const check = vi.fn(() => new Promise<{ directory: boolean }>(() => {}));
  const launch = launchFixture(check);
  const result = await launch();
  expect(result.state?.visits).toHaveProperty('/fixtures/never');
  expect(check).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(check).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(151);
});

it('measures bootstrap independently of local and delayed remembered-folder checks', async () => {
  const root = await temporaryRoot('viewer-history-launch-');
  const local = Array.from({ length: 500 }, (_, i) => path.join(root, String(i)));
  for (let start = 0; start < local.length; start += 20)
    await Promise.all(local.slice(start, start + 20).map((file) => mkdir(file)));
  const cases = [
    { label: '500 local', paths: local, delay: 0 },
    {
      label: '400 local plus 100 NAS at 40 ms',
      paths: [
        ...local.slice(0, 400),
        ...Array.from({ length: 100 }, (_, i) => `/Volumes/NAS/${i}`),
      ],
      delay: 40,
    },
    {
      label: '500 network-home folders at 40 ms',
      paths: Array.from({ length: 500 }, (_, i) => `/Volumes/Home/${i}`),
      delay: 40,
    },
    {
      label: '500 folders at 140 ms',
      paths: Array.from({ length: 500 }, (_, i) => `/Volumes/Slow/${i}`),
      delay: 140,
    },
  ];
  const measurements = [];
  for (const scenario of cases) {
    const values = [];
    for (let sample = 0; sample < 7; sample++) {
      const check = vi.fn(async (file: string) => {
        if (!file.startsWith(root))
          await new Promise((resolve) => setTimeout(resolve, scenario.delay));
        return file.startsWith(root) ? checkHistoryFolder(file) : { directory: true };
      });
      const launch = launchFixture(check, scenario.paths);
      const start = performance.now();
      const result = await launch();
      values.push(performance.now() - start);
      expect(Object.keys(result.state?.visits ?? {})).toHaveLength(500);
      expect(check).not.toHaveBeenCalled();
      launch.stop();
    }
    values.sort((a, b) => a - b);
    measurements.push({
      case: scenario.label,
      medianBootstrapMs: Number(values[3]!.toFixed(3)),
      folderChecksWaitedFor: 0,
    });
  }
  console.log(
    JSON.stringify({
      evidence: 'real bootstrap, local fixture folders, injected remote latency',
      measurements,
    }),
  );
});

it('keeps cleared cached paths out of a subsequently bootstrapped window', async () => {
  const launch = launchFixture(async () => ({ directory: true }), [], ['/fixtures/Cleared']);
  expect((await launch()).checkedFolders).toEqual([]);
  launch.stop();
});

it('hands over the background checked folders for windows that are already open', async () => {
  vi.useFakeTimers();
  const launch = launchFixture(
    async (path) => ({ directory: true, path }),
    ['/fixtures/Downloads'],
  );
  expect((await launch()).checkedFolders).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(launch.prepared).toHaveBeenCalledExactlyOnceWith(
    { '/fixtures/Downloads': '/fixtures/Downloads' },
    ['/fixtures/Downloads'],
  );
  launch.stop();
});

it('reports the folder history prepared only after its check completes', async () => {
  vi.useFakeTimers();
  const launch = launchFixture(async () => ({ directory: true }));
  await launch();
  expect(launch.prepared).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(launch.prepared).toHaveBeenCalledOnce();
  launch.stop();
});

it('clears found history at Clear and schedules finding after Undo restores visits', async () => {
  const launch = launchFixture(async () => ({ directory: true }));
  const state = (await launch()).state!;
  const found = { clearHistory: vi.fn(async () => {}), historyChanged: vi.fn() };
  const saves = new WorkspaceSaves({
    ...launch.shared,
    foundWorkspaces: found,
    declaredCommands: { clearHistory: async () => {} },
    definitions: { clearFoundOffers: async () => {} },
    chats: { retain: () => {} },
    activity: {
      at: async (_target: unknown, run: () => Promise<unknown>) => run(),
      run: async (_kind: string, _action: string, run: () => Promise<unknown>) => run(),
    },
    emit: () => {},
  } as unknown as ConstructorParameters<typeof WorkspaceSaves>[0]);
  const cleared = await saves.save({ ...state, visits: {}, recents: [] }, 1, {
    id: 'clear',
    base: state.visits ?? {},
    clear: true,
  });
  expect(cleared.visits).toEqual({});
  expect(found.clearHistory).toHaveBeenCalledOnce();
  expect(found.historyChanged).not.toHaveBeenCalled();
  await saves.save(state, 1, {
    id: 'undo',
    base: {},
    clear: false,
    restored: state.visits,
    revision: cleared.revision,
    clearRevision: cleared.clearRevision,
  });
  expect(found.historyChanged).toHaveBeenCalledOnce();
  launch.stop();
});

/** The desktop's own answer to a prepared history: finding starts, then every window is told. */
it('starts workspace finding and tells the open windows once the history is prepared', () => {
  const desktop = Object.create(Desktop.prototype) as Desktop;
  const sessions = new WorkspaceSessions();
  sessions.open(1, '/fixtures');
  const start = vi.fn();
  const { records } = windowRecords();
  const first = stubWindow(1);
  records.add(first.window, 'viewer');
  Object.assign(desktop, {
    foundWorkspaces: { start },
    workspaceSessions: sessions,
    records,
    options: {},
  });
  Reflect.get(desktop, 'historyPrepared').call(desktop, {}, ['/fixtures/Downloads']);
  expect(start).toHaveBeenCalledOnce();
  expect(first.sent).toMatchObject([
    { type: 'workspaces', checkedFolders: ['/fixtures/Downloads'] },
  ]);
});

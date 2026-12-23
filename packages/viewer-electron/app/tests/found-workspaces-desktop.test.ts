import { afterEach, expect, it, vi } from 'vitest';
import { readFile, writeFile } from 'node:fs/promises';
import { WorkspaceSaves } from '@/desktop/windows/workspace-saves';
import { createFoundWorkspaces } from '@/desktop/workspaces/desktop-workspaces';
import type { FolderFacts } from '@/desktop/workspaces/folder-facts';
import type { SettingsSnapshot } from '@/domain/services';
import { WindowRecords } from '@/desktop/windows/window-records';
import type { FileAccess } from '@/desktop/files/file-access';
import { Desktop } from '@/desktop/bridge';
import { DefinedWorkspaces } from '@/desktop/workspaces/defined-workspaces';
import { WorkspaceSessions } from '@/desktop/windows/workspace-sessions';
import { stateSchema } from '@/desktop/persistence/storage';
import { defaultSettings } from '@/domain/services';
import { temporaryRoot } from '@tools/temporary';
import { sampleWorkspace } from './workspace-definition-fixtures';

vi.mock('electron', () => ({ app: { getPath: () => '/fixtures' } }));
const services: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(services.splice(0).map((service) => service.close()));
  vi.restoreAllMocks();
});

it('the desktop Clear port preserves remembered entries older than ninety days', async () => {
  const directory = await temporaryRoot('viewer-found-desktop-');
  const home = directory + '/home';
  const root = home + '/code/sample';
  const now = 1_800_000_000_000;
  const old = now - 200 * 86_400_000;
  const workspace = sampleWorkspace('remembered', {
    definition: { key: 'code/sample', basis: 'a'.repeat(64), source: 'found' },
  });
  const state = stateSchema.parse({
    version: 13,
    workspaces: [workspace],
    activeWorkspace: workspace.id,
    favorites: [],
    recents: [],
    look: 'dark',
  });
  const memory = new DefinedWorkspaces(directory + '/memory');
  services.push(memory);
  vi.spyOn(Date, 'now').mockReturnValue(old);
  await memory.remember(workspace, state);
  vi.mocked(Date.now).mockReturnValue(now);
  const sessions = new WorkspaceSessions();
  sessions.seed({ ...state, workspaces: [sampleWorkspace()], activeWorkspace: 'open' });
  await writeFile(
    directory + '/found-workspaces-v1.json',
    JSON.stringify({
      version: 1,
      entries: [{ key: 'code/sample', root, realpath: root, identity: '1:2', names: [], at: old }],
      hidden: [],
      probes: [],
    }),
  );
  const found = createFoundWorkspaces({
    directory,
    home,
    facts: {
      pass: () => ({ relaunches: 0, exhausted: false }),
      probe: vi.fn(),
    } as unknown as FolderFacts,
    sessions,
    settings: { snapshot: () => ({ settings: defaultSettings(home) }) as SettingsSnapshot },
    definitions: () => undefined,
    memory,
    fileAccess: {
      historyScope: () => ({}) as ReturnType<FileAccess['historyScope']>,
      historyScopeRoot: () => undefined,
    },
    write: async () => {},
    rekeyed: vi.fn(),
    initialFolder: () => home,
  });
  services.push(found);
  await found.clearHistory();
  const stored = JSON.parse(await readFile(found.store.file, 'utf8'));
  expect(stored.entries).toMatchObject([{ key: 'code/sample', root }]);
});

it('carries dismissed workspace offers through Viewer moves and clears found ones with history', async () => {
  const desktop = Object.create(Desktop.prototype) as Desktop;
  const definitions = {
    remapOffers: vi.fn(async () => {}),
    clearFoundOffers: vi.fn(async () => {}),
  };
  const folders = { remap: vi.fn() };
  Object.assign(desktop, {
    workspaceSessions: { remapFolderHistory: vi.fn(), folderHistoryRevision: 1 },
    foundWorkspaces: { remap: vi.fn(async () => {}) },
    definitions,
    folders,
    records: new WindowRecords({ sessions: new WorkspaceSessions() }),
    options: {},
  });
  const changes = [{ source: '/Users/sample/code/acme', destination: '/Users/sample/code/site' }];
  desktop.emit({ type: 'file-changes', changes } as never);
  expect(definitions.remapOffers).toHaveBeenCalledWith(changes);
  expect(folders.remap).toHaveBeenCalledWith(changes);
  const declaredCommands = { clearHistory: vi.fn(async () => {}) };
  const foundWorkspaces = { clearHistory: vi.fn(async () => {}), historyChanged: vi.fn() };
  await new WorkspaceSaves({
    declaredCommands,
    foundWorkspaces,
    definitions,
  } as unknown as ConstructorParameters<typeof WorkspaceSaves>[0]).clearHistoryRecords();
  expect(declaredCommands.clearHistory).toHaveBeenCalledOnce();
  expect(foundWorkspaces.clearHistory).toHaveBeenCalledOnce();
  expect(definitions.clearFoundOffers).toHaveBeenCalledOnce();
});

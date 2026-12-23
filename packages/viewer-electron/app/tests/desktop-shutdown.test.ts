import { describe, expect, it, vi } from 'vitest';
import { Desktop } from '@/desktop/bridge';
import { AgentAccessChanges } from '@/desktop/agents/access-changes';
import { ServiceShutdown } from '@/desktop/windows/service-shutdown';
import { AgentBroker } from '@/desktop/agents/agent-broker';
import { AgentServiceTools } from '@/desktop/agents/service-tools';
import { Workflows } from '@/desktop/automation/workflows';
import { fileCoordination } from '@/desktop/files/file-coordination';
import { defaultSettings } from '@/domain/services';
import type { ActionPlanner } from '@/desktop/actions/planner';
import type { FileServices } from '@/desktop/files/file-services';
import type { SettingsService } from '@/desktop/preferences/settings';
import type { AgentRequests } from '@/desktop/agents/agent-requests';

vi.mock('electron', () => ({ ipcMain: { removeHandler: vi.fn() } }));
vi.mock('@/desktop/native/macos-files', () => ({
  macFiles: () => ({ dismissFilePanels: () => {} }),
}));

function fixture() {
  const desktop = Object.create(Desktop.prototype) as Desktop;
  const owner = () => ({ close: vi.fn(async () => {}), flush: vi.fn(async () => {}) });
  for (const name of [
    'chats',
    'canvases',
    'reconstructions',
    'agentWork',
    'observation',
    'agentSessions',
    'agentNotices',
    'spokenLines',
    'gitActions',
    'gitReviews',
    'git',
    'worktrees',
    'agentTaskWorkflows',
    'taskRequests',
    'personTaskWorkflows',
    'trash',
    'settings',
    'definitions',
    'definedWorkspaces',
    'foundWorkspaces',
    'definitionRootChecks',
    'folderFacts',
    'declaredCommands',
    'comparisons',
    'comparisonSources',
    'duplicates',
    'watchRules',
    'terminals',
    'externalTerminals',
    'watchers',
    'operations',
    'buffers',
    'notes',
    'modelPermissions',
    'speechModels',
    'speech',
    'fabrication',
    'search',
    'executions',
    'appIcons',
    'webPreviews',
    'thumbnails',
    'information',
    'projects',
    'tours',
    'lenses',
    'checkpoints',
    'operationPlans',
    'relationships',
    'receipts',
    'fileAccess',
    'journal',
  ])
    Reflect.set(desktop, name, owner());
  Reflect.set(desktop, 'resources', { ...owner(), clear: vi.fn() });
  Reflect.set(desktop, 'checksums', { release: vi.fn() });
  Reflect.set(desktop, 'downloads', owner());
  Reflect.set(desktop, 'browsers', { closeAll: vi.fn() });
  Reflect.set(desktop, 'mediaDocuments', { invalidate: vi.fn() });
  Reflect.set(desktop, 'optimizationReviews', { invalidate: vi.fn() });
  Reflect.set(desktop, 'transforms', { quiesce: vi.fn(async () => {}) });
  const files = owner();
  const actions = {
    ...owner(),
    all: vi.fn(async () => {
      expect(actions.close).not.toHaveBeenCalled();
      return [];
    }),
    cancel: vi.fn(),
  };
  const unused = () => {
    throw new Error('This service is outside the shutdown path.');
  };
  const workflows = new Workflows('/fixture/Profile', {
    access: async () => {},
    files: { inspect: unused },
    comparisons: { run: unused, cancel: unused },
    plans: { request: unused },
    operations: { all: unused },
    actions: { start: unused, get: unused, cancel: unused },
  });
  // Empty history is already loaded: this exercises the real close guard without file I/O.
  Reflect.set(workflows, 'loaded', Promise.resolve());
  const services = new AgentServiceTools({
    workflows,
    git: { root: unused, inspectStatus: unused, inspectDiff: unused },
    speech: { status: unused, describe: unused },
    proposals: { speech: unused },
    settings: () => defaultSettings('/fixture'),
    generate: unused,
  });
  const broker = new AgentBroker(
    '/fixture/Profile',
    () => defaultSettings('/fixture'),
    () => undefined,
    files as unknown as FileServices,
    actions as unknown as ActionPlanner,
    {
      catalog: () => undefined,
      requests: { stop: vi.fn() } as unknown as AgentRequests,
      config: {} as SettingsService,
      services,
    },
  );
  Reflect.set(broker, 'clients', { list: async () => [], close: async () => {} });
  vi.spyOn(broker.access, 'flush').mockResolvedValue();
  Reflect.set(desktop, 'files', files);
  Reflect.set(desktop, 'actions', actions);
  Reflect.set(desktop, 'workflows', workflows);
  const agentAccess = new AgentAccessChanges({
    broker,
    settings: { snapshot: vi.fn(), patch: vi.fn() },
    window: () => undefined,
    chooseFolder: async () => null,
  });
  const folders = { cancel: vi.fn(), close: vi.fn(async () => {}) };
  const dispatches = { close: vi.fn() };
  Object.assign(desktop, { shutdown: new ServiceShutdown(), agentAccess, folders, dispatches });
  return { desktop, broker, agentAccess, dispatches, workflows, actions, files };
}

describe('desktop shutdown ownership', () => {
  it('stops agent work before closing its workflow and action owners', async () => {
    const f = fixture();
    const quiesce = vi.spyOn(fileCoordination, 'quiesce').mockResolvedValue();
    try {
      await expect(f.desktop.dispose()).resolves.toBeUndefined();
      expect(f.actions.all).toHaveBeenCalledOnce();
      expect(f.actions.close).toHaveBeenCalledOnce();
      expect(f.files.close).toHaveBeenCalledOnce();
      expect(f.desktop.definitions.close).toHaveBeenCalledOnce();
      await expect(f.workflows.request({ kind: 'list' })).rejects.toThrow('Workflows have closed.');
      await f.desktop.dispose();
      expect(f.actions.close).toHaveBeenCalledOnce();
      expect(f.desktop.definitions.close).toHaveBeenCalledOnce();
    } finally {
      quiesce.mockRestore();
    }
  });

  it('waits for queued agent configuration before retiring service owners', async () => {
    const f = fixture();
    const quiesce = vi.spyOn(fileCoordination, 'quiesce').mockResolvedValue();
    let configure!: () => void;
    vi.spyOn(f.broker.access, 'state').mockResolvedValue({
      enabled: true,
    } as Awaited<ReturnType<typeof f.broker.access.state>>);
    vi.spyOn(f.broker, 'start').mockReturnValue(
      new Promise<void>((resolve) => {
        configure = resolve;
      }),
    );
    void f.agentAccess.configure();
    const closed = f.desktop.dispose();
    try {
      await vi.waitFor(() => expect(f.broker.start).toHaveBeenCalledOnce());
      await new Promise<void>((resolve) => setImmediate(resolve));
      await expect(f.workflows.request({ kind: 'list' })).resolves.toEqual([]);
      expect(f.files.close).not.toHaveBeenCalled();
      configure();
      await expect(closed).resolves.toBeUndefined();
    } finally {
      configure();
      await closed.catch(() => {});
      quiesce.mockRestore();
    }
  });

  it('drains other owners and reports an agent cancellation failure', async () => {
    const f = fixture();
    const quiesce = vi.spyOn(fileCoordination, 'quiesce').mockResolvedValue();
    vi.spyOn(f.broker, 'close').mockRejectedValue(new Error('Agent cancellation failed.'));
    try {
      await expect(f.desktop.dispose()).rejects.toMatchObject({
        message: 'Desktop services failed to stop.',
        errors: [expect.objectContaining({ message: 'Agent cancellation failed.' })],
      });
      expect(f.files.close).toHaveBeenCalledOnce();
      expect(f.actions.close).toHaveBeenCalledOnce();
      await expect(f.workflows.request({ kind: 'list' })).rejects.toThrow('Workflows have closed.');
    } finally {
      quiesce.mockRestore();
    }
  });

  it('still closes agents, workers, stores, fileAccess and journal when an early store flush rejects', async () => {
    const f = fixture();
    const quiesce = vi.spyOn(fileCoordination, 'quiesce').mockResolvedValue();
    const { ipcMain } = await import('electron');
    const removeHandler = vi.mocked(ipcMain.removeHandler);
    removeHandler.mockClear();
    vi.spyOn(f.desktop.canvases, 'flush').mockRejectedValue(new Error('Disk full'));
    const agentsClose = vi.spyOn(f.broker, 'close');
    try {
      await expect(f.desktop.dispose()).rejects.toMatchObject({
        name: 'AggregateError',
        message: 'Desktop services failed to stop.',
        errors: [expect.objectContaining({ message: 'Disk full' })],
      });
      expect(agentsClose).toHaveBeenCalledOnce();
      expect(f.files.close).toHaveBeenCalledOnce();
      expect(f.desktop.notes.close).toHaveBeenCalledOnce();
      expect(f.desktop.receipts.flush).toHaveBeenCalledOnce();
      expect(f.desktop.fileAccess.close).toHaveBeenCalledOnce();
      expect(f.desktop.journal.close).toHaveBeenCalledOnce();
      expect(f.dispatches.close).toHaveBeenCalledOnce();
      expect(removeHandler).toHaveBeenCalledWith('viewer:request');
    } finally {
      quiesce.mockRestore();
    }
  });
});

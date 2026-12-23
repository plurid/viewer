import type { ComparisonRequest } from '@/domain/comparison/folders';
import type { GitRequest } from '@/domain/comparison/git';
import type { TerminalStart } from '@/domain/automation/actions';
import { GitReader } from '@/desktop/comparison/git';
import { GitWorktrees } from '@/desktop/comparison/worktrees';
import { JournalStore } from '@/desktop/journal/store';
import { JournalActivity } from '@/desktop/journal/activity';
import { createJournalHandlers } from '@/desktop/journal/handlers';
import { DefinitionCommands } from '@/desktop/workspaces/definition-commands';
import { definitionCommandLookup } from '@/desktop/workspaces/definition-command-lookup';
import { ExecutionConfirmations } from '@/desktop/actions/execution-confirmations';
import { schemas } from '@/desktop/ipc/schemas';
import type { OperationPlanRequest } from '@/domain/operations/operation-plan';
import type { FileInformationPatch } from '@/domain/files/information';
import type { AgentClientRequest } from '@/domain/agents/clients';
import type { ReadableStream } from 'node:stream/web';
import { createServer } from 'vite';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import type { FileVisibility } from '@/desktop/files/visibility';
import { readFile, rename, mkdir, realpath, writeFile } from 'node:fs/promises';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { License } from '@/desktop/license/license';
import { issueLicenseKey } from '@tools/license-key';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ServerResponse } from 'node:http';
import rendererConfig from '../vite.renderer.config';
import { createFixtures } from './fixtures';
import { finishTestRun, startTestRun } from '@tools/test-cleanup';
import { Resources } from '@/desktop/previews/resources';
import { WebPreviews } from '@/desktop/previews/web/service';
import type { LocalServerAction } from '@/domain/previews/web';
import { Operations } from '@/desktop/operations/operations';
import { TextFiles } from '@/desktop/editing/text-files';
import { TextBuffers, type TextBuffer } from '@/desktop/editing/text-buffers';
import type { TextVersion } from '@/domain/editing/documents';
import { Watchers } from '@/desktop/files/watchers';
import { FolderSizes } from '@/desktop/files/folder-sizes';
import { DiskUsages } from '@/desktop/files/disk-usage';
import type { DiskUsageAction } from '@/domain/files/disk-usage';
import { Search } from '@/desktop/search/search';
import { Storage } from '@/desktop/persistence/storage';
import { Projects } from '@/desktop/workspaces/projects';
import { Tours } from '@/desktop/workspaces/tours';
import { Workflows } from '@/desktop/automation/workflows';
import { WatchRules } from '@/desktop/automation/watch-rules';
import type { WatchRuleRequest } from '@/domain/automation/watch-rules';
import { Relationships } from '@/desktop/workspaces/relationships';
import type { RelationshipsRequest } from '@/domain/files/relationships';
import { inspectFile } from '@/desktop/files/inspection';
import type { WorkflowRequest } from '@/domain/automation/workflows';
import { Checkpoints } from '@/desktop/operations/checkpoints';
import { AgentClients } from '@/desktop/agents/agent-clients';
import { Comparisons } from '@/desktop/comparison/comparison';
import { OperationPlans } from '@/desktop/operations/operation-plans';
import type { CheckpointRequest } from '@/domain/operations/change-plan';
import type { ProjectRequest } from '@/domain/workspaces/project';
import type { TourRequest } from '@/domain/tours/tour';
import { entry, list } from '@/desktop/files/filesystem';
import { SettingsService } from '@/desktop/preferences/settings';
import { WorkspaceDefinitions } from '@/desktop/workspaces/definitions';
import { checkHistoryFolder } from '@/desktop/files/folder-history';
import { WorkspaceSessions } from '@/desktop/windows/workspace-sessions';
import { FileInformationService } from '@/desktop/files/file-information';
import { FileIndex } from '@/desktop/search/index-core';
import { ActionPlanner } from '@/desktop/actions/planner';
import { extractDocument } from '@/desktop/previews/formats';
import { newModelProvider } from '@/domain/models/providers';
import { localSamples } from '@tools/playground/catalog';
import { emptySessionKeys } from '@/domain/preferences/session-keys';
import type {
  SettingsPatch,
  IndexedQuery,
  ActionRequest,
  ActionApproval,
  SettingsSnapshot,
} from '@/domain/services';
import type {
  ApiMethod,
  DesktopEvent,
  OperationRequest,
  SavedState,
  SearchRequest,
  Resource,
} from '@/domain/contracts';

const fixturePort = Number(process.env.VIEWER_TEST_PORT ?? 4173);
if (!Number.isInteger(fixturePort) || fixturePort < 1024 || fixturePort > 65535)
  throw new Error('Choose a valid fixture port.');
const fixtureOrigin = 'http://127.0.0.1:' + fixturePort;
const cleanup = startTestRun();
const fixture = await createFixtures();
const canonicalFixtureRoot = await realpath(fixture.root);
const worktrees = new GitWorktrees({
  available: () => true,
  access: async (paths) => {
    paths.forEach(scoped);
  },
  owner: () => 'browser-fixture',
});
const permissionScenario = process.env.VIEWER_TEST_SCENARIO === 'folder-access';
const settingsPreviewScenario = process.env.VIEWER_TEST_SCENARIO === 'settings-previews';
const networkSharingScenario = process.env.VIEWER_TEST_SCENARIO === 'network-sharing';
const workspaceConsentScenario = process.env.VIEWER_TEST_SCENARIO === 'workspace-consent';
const workspaceDefinitionsScenario =
  process.env.VIEWER_TEST_SCENARIO === 'workspace-definitions' || workspaceConsentScenario;
const networkFolder = path.join(fixture.files, 'Network Drop');
const networkHelper = process.env.VIEWER_TEST_NETWORK_HELPER;
const networkVisibility =
  networkSharingScenario && networkHelper
    ? (createRequire(import.meta.url)(networkHelper) as FileVisibility)
    : undefined;
if (networkSharingScenario) {
  await mkdir(networkFolder);
  await writeFile(path.join(networkFolder, 'desktop.ini'), 'fixture');
  await writeFile(path.join(networkFolder, '.dot-file'), 'fixture');
  await writeFile(path.join(networkFolder, 'Arriving photo.txt'), 'fixture');
  execFileSync('/usr/bin/chflags', ['hidden', path.join(networkFolder, 'desktop.ini')]);
}
const settingsSnapshot = (snapshot: SettingsSnapshot) =>
  settingsPreviewScenario ? { ...snapshot, credentials: ['fixture-gemini'] } : snapshot;
const restrictedFolder = path.join(fixture.files, 'Models');
let permissionGranted = false;
let pickerRequests = 0;
const clients = new Set<ServerResponse>();
const emit = (event: DesktopEvent) => {
  if (event.type === 'job') activity.job(event.job);
  for (const client of clients) client.write(`data: ${JSON.stringify(event)}\n\n`);
};
const journal = new JournalStore(path.join(fixture.root, 'journal'), () =>
  emit({ type: 'journal-changed' }),
);
const activity = new JournalActivity(journal);
const licenseScenario = process.env.VIEWER_TEST_SCENARIO?.startsWith('license-');
let license: License | undefined;
if (licenseScenario) {
  const pair = generateKeyPairSync('ed25519');
  const configuration = {
    publicKey: pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    purchaseURL: 'https://purchase.example.invalid/viewer',
  };
  const file = path.join(fixture.root, 'license-v1.json');
  const now = Date.now();
  const elapsed = process.env.VIEWER_TEST_SCENARIO === 'license-ended' ? 31 : 12;
  await writeFile(
    file,
    JSON.stringify({ version: 1, trial: { started: now - elapsed * 86400000, seen: now } }),
  );
  await writeFile(
    path.join(fixture.root, 'generated-license-key.txt'),
    issueLicenseKey(
      {
        product: 'viewer',
        email: `${crypto.randomUUID()}@buyer.example.invalid`,
        order: crypto.randomUUID(),
        issued: new Date(now).toISOString().slice(0, 10),
      },
      pair.privateKey,
      configuration,
    ),
    { mode: 0o600 },
  );
  license = new License(file, {
    configuration,
    store: false,
    open: async () => {},
    changed: (status) => emit({ type: 'license', status }),
  });
}
const journalHandlers = createJournalHandlers({
  store: journal,
  allowHuman: () => {},
  chooseExport: async () => {
    throw new Error('Save Journal exports in the desktop app.');
  },
  confirmClear: async () => {
    throw new Error('Review Journal history removal in the desktop app.');
  },
  trash: async () => {
    throw new Error('Browser fixtures cannot remove Journal history.');
  },
});
const resources = new Resources();
const webPreviews = new WebPreviews(
  async (files) => {
    files.forEach(scoped);
  },
  (_owner, servers) => emit({ type: 'local-servers', servers }),
);
const information = new FileInformationService(
  async (paths) => {
    paths.forEach(scoped);
  },
  (file) => emit({ type: 'folder-changed', path: path.dirname(file) }),
);
const sizes = new FolderSizes((task) => emit({ type: 'folder-size', task }));
const usages = new DiskUsages();
const diskUsage = (action: DiskUsageAction, folder: string) =>
  action === 'read'
    ? usages.read(folder)
    : action === 'stop'
      ? usages.stop(folder)
      : usages.measure(folder, action === 'again');
const watchers = new Watchers(emit);
const search = new Search(
  (batch) => emit({ type: 'search', batch }),
  undefined,
  undefined,
  async (file) => {
    scoped(file);
  },
  () => settings.snapshot().settings.search.exclusions,
);
const trash = path.join(fixture.root, 'trash');
await mkdir(trash);
const operations = new Operations(
  (file) => rename(file, path.join(trash, path.basename(file) + crypto.randomUUID())),
  (job) => emit({ type: 'job', job }),
  (progress) => emit({ type: 'job-progress', progress }),
);
const storage = new Storage(path.join(fixture.root, 'state.json'));
const texts = new TextFiles(operations, async (paths) => {
  paths.forEach(scoped);
});
const buffers = new TextBuffers(path.join(fixture.root, 'profile'));
const agentClients = new AgentClients(path.join(fixture.root, 'agents'), async (paths) => {
  paths.forEach(scoped);
});
const projects = new Projects(async (paths) => {
  paths.forEach(scoped);
});
const tours = new Tours(async (paths) => {
  paths.forEach(scoped);
});
const checkpoints = new Checkpoints(
  path.join(fixture.root, 'checkpoints'),
  async (paths) => {
    paths.forEach(scoped);
  },
  () => settings.snapshot().settings.checkpoints.budgetBytes,
);
const comparisons = new Comparisons(async (paths) => {
  paths.forEach(scoped);
});
const operationPlans = new OperationPlans(
  path.join(fixture.root, 'plans'),
  operations,
  checkpoints,
  async (paths) => {
    paths.forEach(scoped);
  },
);
await storage.save(fixture.state);
const index = await FileIndex.open(
  path.join(fixture.root, 'files.sqlite'),
  (status) => emit({ type: 'index', status }),
  async (file) => extractDocument(file),
);
let indexSettings = '';
const settings = new SettingsService(
  fixture.root,
  fixture.files,
  () => true,
  (snapshot) => {
    emit({ type: 'settings', snapshot: settingsSnapshot(snapshot) });
    const next = JSON.stringify(snapshot.settings.search);
    if (next !== indexSettings) {
      indexSettings = next;
      index.configure(snapshot.settings.search);
    }
  },
);
await settings.load(fixture.state);
const definitionSessions = new WorkspaceSessions();
if (workspaceDefinitionsScenario) {
  const source = path.join(fixture.root, 'projects.json');
  await writeFile(
    source,
    JSON.stringify(
      [
        {
          name: 'Sample > technologies > tools > sample-cli',
          rootPath: path.join(fixture.files, 'Source'),
        },
        ...Array.from({ length: 323 }, (_, index) => ({
          name: `Studio > group-${index} > project-${index}`,
          rootPath: path.join(fixture.files, 'Documents'),
        })),
      ],
      null,
      2,
    ),
    { flag: 'wx' },
  );
  await writeFile(
    path.join(fixture.root, 'workspaces.jsonc'),
    JSON.stringify(
      {
        version: 1,
        sources: {
          projectManager: { path: source, ...(workspaceConsentScenario ? {} : { enabled: true }) },
        },
        workspaces: {
          'Sample/technologies/tools/sample-cli': {
            name: 'Sample CLI',
            aliases: ['plcli'],
            planes: [
              { kind: 'folder', path: '{{ROOT}}' },
              { kind: 'terminal', path: '{{ROOT}}', command: 'echo sample' },
            ],
            tiling: { layout: 'main-vertical', main: 0.4 },
          },
          'Studio/group-0/project-0': { hidden: true },
          missing: { root: path.join(fixture.root, 'missing'), name: 'Missing sample' },
        },
      },
      null,
      2,
    ),
    { flag: 'wx' },
  );
}
const definitions = new WorkspaceDefinitions(fixture.root, fixture.files, {
  access: async (files) => {
    files.forEach(scoped);
  },
  checkRoot: async (root) => {
    scoped(root);
    return checkHistoryFolder(root);
  },
  settings: () => settings.snapshot().settings,
  emit: (catalog) => emit({ type: 'workspace-definitions', catalog }),
});
await definitions.load();
// Browser fixtures show the handoff without running programs or presenting native dialogs.
const fixtureTerminals = new Map<string, TerminalStart>();
const definitionCommandFixtures = new DefinitionCommands({
  lookup: definitionCommandLookup({
    window: () => ({
      workspaceID: definitionSessions.snapshot()?.activeWorkspace,
      workspaces: definitionSessions.snapshot()?.workspaces ?? [],
    }),
    definition: (key) => definitions.entry(key),
    defaultProfile: () => settings.snapshot().settings.terminals.profileID,
  }),
  terminals: {
    profile: (id) =>
      settings.snapshot().settings.terminals.profiles.find((profile) => profile.id === id),
    running: async (request) => fixtureTerminals.has(request.id),
    start: async (request, _owner, options) => {
      options?.validate?.();
      fixtureTerminals.set(request.id, request);
      emit({
        type: 'terminal',
        event: {
          type: 'data',
          id: request.id,
          data: 'Browser fixture received Run: ' + options?.initialInput + '\r\n',
        },
      });
    },
  },
  confirmations: new ExecutionConfirmations(fixture.root, async () => true),
  ownsWorkspace: () => true,
  isAgentDriven: () => false,
  window: () => undefined,
});

if (settingsPreviewScenario) {
  // UI-only provider fixtures: no real credentials, grants or external requests.
  await settings.patch(
    [
      {
        path: 'settings.providers',
        value: [
          {
            ...newModelProvider('gemini', 'fixture-gemini'),
            name: 'Research model',
            model: 'example-long-model-name-for-layout-verification',
          },
          {
            ...newModelProvider('local', 'fixture-local'),
            name: 'Local work',
            model: 'local-example',
          },
        ],
      },
      { path: 'settings.prompts', value: { providerID: 'fixture-gemini' } },
    ],
    settings.snapshot().revision,
  );
  const samples = await localSamples();
  const workbook = samples.find((sample) => sample.formats.includes('xlsx'));
  if (!workbook) throw new Error('Workbook fixture is required.');
  await writeFile(path.join(fixture.files, 'Documents', 'Materials.xlsx'), workbook.bytes, {
    flag: 'wx',
  });
  await writeFile(
    path.join(fixture.files, 'Documents', 'Invoice.xml'),
    '<Invoice xmlns="urn:example:invoice" currency="RON"><Supplier>Example studio</Supplier><Line id="1"><Description>Panel</Description><Amount>102</Amount></Line><Line id="2"><Description>Spacer</Description><Amount>30</Amount></Line><Total>132</Total></Invoice>',
    { flag: 'wx' },
  );
}
index.configure(settings.snapshot().settings.search);
const git = new GitReader(
  () => settings.snapshot().settings.git.enabled,
  async (paths) => {
    paths.forEach(scoped);
  },
);
const actions = new ActionPlanner(fixture.root, {
  snapshot: async (title, sources, signal) => (await checkpoints.create(title, sources, signal)).id,
  recipes: () => settings.snapshot().settings.recipes,
  providers: () => [],
  extract: (file, signal) => extractDocument(scoped(file), { signal }),
  generate: async () => {
    throw new Error('External providers are disabled in the synthetic browser fixture.');
  },
  operations,
  emit: (plan) => emit({ type: 'action', plan }),
  changed: (changes) => {
    emit({ type: 'file-changes', changes });
    for (const change of changes) {
      void index.update(change.source, true);
      void index.update(change.destination);
    }
  },
});
const workflows: Workflows = new Workflows(path.join(fixture.root, 'workflows'), {
  access: async (paths) => {
    paths.forEach(scoped);
  },
  files: {
    inspect: (file, content, ocr, signal) =>
      inspectFile(scoped(file), { content, signal, ...(ocr ? { ocr: '' } : {}) }),
  },
  comparisons,
  plans: operationPlans,
  operations,
  actions,
  authorizeRun: (run) => watchRules.authorize(run),
  recipeForRun: (run, id) => watchRules.recipeForRun(run, id),
});
const watchRules: WatchRules = new WatchRules(path.join(fixture.root, 'workflows'), {
  access: async (paths) => {
    paths.forEach(scoped);
  },
  workflows,
  recipes: () => settings.snapshot().settings.recipes,
  changed: (rule) => emit({ type: 'watch-rule', rule }),
});
const relationships = new Relationships(path.join(fixture.root, 'relationships'), {
  access: async (paths) => {
    paths.forEach(scoped);
  },
  operations: async () => {
    await operations.load();
    return operations.observedLinks();
  },
  recipes: () => actions.all(),
  workflows: async () => {
    const result = await workflows.request({ kind: 'list' });
    return Array.isArray(result) ? result : [];
  },
});
let clipboard: { paths: string[]; cut: boolean } | null = null;
const trashFixturePaths = new Map<string, string>();
const trashFixtureID = (file: string) => {
  const id = createHash('sha256').update(file).digest('hex');
  trashFixturePaths.set(id, file);
  return id;
};
const trashFixturePath = (id: string) => {
  const file = trashFixturePaths.get(id);
  if (!file) throw new Error('This fixture item is unavailable. Refresh Trash.');
  return scoped(file);
};
const resourceURL = (value: Resource) => ({
  ...value,
  url: value.url.replace('viewer-resource://', fixtureOrigin + '/__test/resource/'),
});
function scoped(file: string): string {
  const resolved = path.resolve(file);
  if (
    !resolved.startsWith(fixture.root + path.sep) &&
    !resolved.startsWith(canonicalFixtureRoot + path.sep)
  )
    throw new Error('Verification is limited to the synthetic fixture folder.');
  return resolved;
}
async function invoke(method: ApiMethod, args: unknown[]): Promise<unknown> {
  switch (method) {
    case 'journalQuery':
      return journalHandlers.journalQuery(schemas.journalQuery.parse(args), 1);
    case 'journalExportPreview':
      return journalHandlers.journalExportPreview(schemas.journalExportPreview.parse(args), 1);
    case 'journalExport':
      return journalHandlers.journalExport(schemas.journalExport.parse(args), 1);
    case 'journalClear':
      return journalHandlers.journalClear([], 1);
    case 'htmlPreview':
      throw new Error('Rendered HTML previews use the desktop’s isolated browser.');
    case 'htmlPreviewClose':
      return;
    case 'localServerStart':
      return webPreviews.start(
        1,
        scoped(args[0] as string),
        args[1] as string,
        args[2] as string | undefined,
      );
    case 'localServers':
      return webPreviews.list(1);
    case 'localServerInspect':
      return webPreviews.inspect(1, args[0] as string);
    case 'localServerAction': {
      const id = args[0] as string;
      const action = args[1] as LocalServerAction;
      if (action === 'stop') await webPreviews.stop(1, id);
      else if (action === 'restart') await webPreviews.restart(1, id);
      else if (action === 'clear-log') webPreviews.clearLog(1, id);
      else if (action === 'close') await webPreviews.dispose(1, id);
      else if (action === 'open-browser' || action === 'copy-url') webPreviews.get(1, id);
      return;
    }
    case 'git': {
      const request = args[0] as GitRequest;
      const file = scoped(request.path);
      return request.kind === 'head' ? git.head(file) : git.status(file, request.refresh);
    }
    case 'gitWorktrees':
      return worktrees.request(schemas.gitWorktrees.parse(args)[0], 1);
    case 'hotkeyStatus':
      return {
        registered: false,
        shortcut: 'Alt+Space',
        problem: 'Global shortcuts require the desktop build.',
      };
    case 'shellCommand':
      return {
        installed: false,
        path: '~/.local/bin/viewer',
        problem: 'Shell installation requires the desktop build.',
      };
    case 'terminalStart': {
      const [request, reference] = schemas.terminalStart.parse(args);
      if (reference) return definitionCommandFixtures.start(1, request, reference);
      fixtureTerminals.set(request.id, request);
      emit({
        type: 'terminal',
        event: { type: 'data', id: request.id, data: 'Browser fixture received Shell only.\r\n' },
      });
      return;
    }
    case 'terminalStartAll':
      return definitionCommandFixtures.startAll(1, schemas.terminalStartAll.parse(args)[0]);
    case 'terminalStatus': {
      const [request, wait] = schemas.terminalStatus.parse(args);
      return (
        (await definitionCommandFixtures.pending(request, 1, wait)) ?? {
          kind: fixtureTerminals.has(request.id) ? 'running' : 'stopped',
        }
      );
    }
    case 'terminalDefinitionCommand': {
      const [request, reference] = schemas.terminalDefinitionCommand.parse(args);
      return definitionCommandFixtures.inspect(1, request, reference);
    }
    case 'terminalRunning': {
      const [request] = schemas.terminalRunning.parse(args);
      const running = fixtureTerminals.get(request.id);
      return Boolean(
        running &&
        running.workspaceID === request.workspaceID &&
        running.rootID === request.rootID &&
        running.profileID === request.profileID &&
        running.cwd === request.cwd,
      );
    }
    case 'terminalCount': {
      const [workspaceID] = schemas.terminalCount.parse(args);
      return [...fixtureTerminals.values()].filter((request) => request.workspaceID === workspaceID)
        .length;
    }
    case 'declaredCommands':
      schemas.declaredCommands.parse(args);
      return { commands: [] };
    case 'terminalClose':
      fixtureTerminals.delete(schemas.terminalClose.parse(args)[0]);
      return;
    case 'terminalAck':
    case 'terminalWrite':
    case 'terminalResize':
      return;
    case 'workspaceClaim':
      return workspaceDefinitionsScenario ? definitionSessions.claim(1, args[0] as string) : true;
    case 'workspaceDefinitions': {
      const [request] = schemas.workspaceDefinitions.parse(args);
      if (request.kind !== 'open')
        throw new Error('This workspace action needs the desktop service.');
      const definition = definitions.entry(request.key);
      if (!definition || definition.hidden || definition.rootState === 'missing')
        throw new Error(
          'Viewer can’t find this workspace’s definition. It may have been removed from its file.',
        );
      const open = definitionSessions.findByDefinition(request.key);
      if (open) return { kind: 'active', workspaceID: open.id };
      definitionSessions.reserveDefinition(1, request.key);
      definitions.opened(request.key);
      return { kind: 'build', definition };
    }
    case 'workspaceDefinitionFile': {
      const [request] = schemas.workspaceDefinitionFile.parse(args);
      if (request.kind === 'edit') await definitions.edit();
      else if (request.kind === 'validate') await definitions.reload();
      else if (request.kind === 'project-manager')
        await definitions.setProjectManager(request.enabled);
      else if (request.kind === 'catalog') {
        await definitions.refreshSourceOffer();
        definitions.refreshRoots();
      }
      return definitions.snapshot();
    }
    case 'watchRules':
      return watchRules.request(args[0] as WatchRuleRequest);
    case 'relationships':
      return relationships.request(args[0] as RelationshipsRequest);
    case 'workflow': {
      const request = args[0] as WorkflowRequest;
      if (request.kind === 'choose') return path.join(fixture.files, 'viewer.workflow.jsonc');
      return workflows.request(request);
    }
    case 'querySnapshot': {
      const query = args[0] as IndexedQuery;
      if (query.root) scoped(query.root);
      return index.snapshot(query);
    }
    case 'compare': {
      const request = args[0] as ComparisonRequest;
      if (request.kind === 'cancel') comparisons.cancel(request.id);
      if (request.kind !== 'run') return null;
      return comparisons.run(
        request.id,
        scoped(request.left),
        scoped(request.right),
        request.hashes,
      );
    }
    case 'operationPlan':
      return operationPlans.request(args[0] as OperationPlanRequest);
    case 'checkpoints': {
      const request = args[0] as CheckpointRequest;
      if (request.kind === 'list') return checkpoints.list();
      if (request.kind === 'estimate') return checkpoints.estimate(request.paths.map(scoped));
      if (request.kind === 'remove') {
        await checkpoints.remove(request.id);
        return null;
      }
      return checkpoints.restore(request.id, scoped(request.destination), operations);
    }
    case 'inspect':
      return inspectFile(scoped(args[0] as string), { content: args[1] === true });
    case 'project': {
      const request = args[0] as ProjectRequest;
      if (request.kind === 'choose') return path.join(fixture.files, 'viewer.project.jsonc');
      if (request.kind === 'read') return projects.read(scoped(request.file));
      return projects.save(scoped(request.file), request.revision, request.definition);
    }
    case 'tour': {
      const request = args[0] as TourRequest;
      if (request.kind === 'read') return tours.read(scoped(request.file));
      if (request.kind === 'stat')
        return tours.stat(scoped(request.root), request.path, request.hash);
      return tours.save(scoped(request.file), request.revision, request.definition);
    }
    case 'bootstrap': {
      const stored = await storage.load();
      if (workspaceDefinitionsScenario) definitionSessions.seed(stored.state);
      return {
        definitions: definitions.snapshot(),
        networkSharingAvailable: networkSharingScenario,
        license: await license?.status(),
        home: fixture.files,
        platform: 'darwin',
        locations: [
          { name: 'Studio', path: fixture.files },
          { name: 'Applications', path: path.join(fixture.files, 'Applications') },
          { name: 'Trash', path: 'viewer://trash' },
          ...['Models', 'Documents', 'Images', 'Data', 'Source', 'Transfers'].map((name) => ({
            name: permissionScenario && name === 'Models' ? 'Volumes' : name,
            path: path.join(fixture.files, name),
          })),
        ],
        ...stored,
        ...(workspaceDefinitionsScenario
          ? { state: definitionSessions.open(1, fixture.files) }
          : {}),
        settings: settingsSnapshot(settings.snapshot()),
        openPaths: [],
      };
    }
    case 'license': {
      const [request] = schemas.license.parse(args);
      switch (request.kind) {
        case 'status':
          return license?.status(request.hideReminder);
        case 'enter':
          return license?.enter(request.key);
        case 'remove':
          return license?.remove();
        case 'buy':
          await license?.buy();
          return license?.status();
      }
    }
    case 'camera':
      return undefined;
    case 'networkSharing': {
      const [request] = schemas.networkSharing.parse(args);
      const share = {
        path: networkFolder,
        name: 'Network Drop 日本',
        guests: true,
        readOnly: false,
        guestWritable: true,
      };
      return {
        status: networkSharingScenario ? 'ready' : 'unavailable',
        shares: networkSharingScenario ? [share] : [],
        folders:
          request.kind === 'refresh'
            ? (request.paths ?? []).map((file) => ({
                path: file,
                status: 'ready',
                shares: networkSharingScenario && file === networkFolder ? [share] : [],
              }))
            : [],
        service: 'running',
        host: 'Studio-Mac',
        ipv4: ['192.168.1.12', '10.0.0.3'],
      };
    }
    case 'fileInformation':
      return information.get(scoped(args[0] as string));
    case 'fileInformationUpdate':
      return information.update(
        scoped(args[0] as string),
        args[1] as string,
        args[2] as FileInformationPatch,
      );
    case 'openSettings':
      return;
    case 'agentReviewList':
    case 'agentGrants':
    case 'executionList':
      return [];
    case 'agentClients': {
      const request = args[0] as AgentClientRequest;
      if (request.kind === 'list') return agentClients.list();
      if (request.kind === 'create') throw new Error('Connect agent clients in the desktop app.');
      if (request.kind === 'remove') return agentClients.remove(request.id, request.revision);
      return agentClients.update(
        request.id,
        request.revision,
        request.kind === 'update' ? request.client : undefined,
      );
    }
    case 'agentAudit':
      return agentClients.history(args[0] as string | undefined);
    case 'agentStop':
      return;
    case 'settingsGet':
      return settingsSnapshot(settings.snapshot());
    case 'sessionKeys':
      return emptySessionKeys;
    case 'settingsPatch': {
      const patches = args[0] as SettingsPatch[];
      for (const patch of patches)
        if (
          [
            'settings.search',
            'settings.search.roots',
            'settings.search.contentRoots',
            'settings.search.scanRoots',
            'settings.agents.roots',
          ].includes(patch.path)
        ) {
          const value = patch.value as string[] | { roots: string[]; contentRoots: string[] };
          const paths = Array.isArray(value) ? value : [...value.roots, ...value.contentRoots];
          paths.forEach(scoped);
        }
      return settings.patch(patches, args[1] as number);
    }
    case 'indexStatus':
      return index.status();
    case 'indexedQuery': {
      const query = args[0] as IndexedQuery;
      if (query.root) scoped(query.root);
      return index.query(query);
    }
    case 'indexRebuild':
      return index.configure(settings.snapshot().settings.search);
    case 'actionStart': {
      const request = args[0] as ActionRequest;
      request.context.sources.forEach(scoped);
      return actions.start(request);
    }
    case 'actionGet':
      return actions.get(args[0] as string);
    case 'actionList':
      return actions.all();
    case 'actionApply': {
      const approval = args[0] as ActionApproval;
      approval.rows.forEach((row) => scoped(row.destination));
      return actions.apply(approval);
    }
    case 'actionCancel':
      return actions.cancel(args[0] as string);
    case 'actionUndo':
      return actions.undo(args[0] as string);
    case 'actionRecover':
      return actions.recovery(args[0] as string);
    case 'actionExportSummary':
      return actions.exportSummary(args[0] as string, scoped(args[1] as string));
    case 'document':
      if (args[1]) {
        const request = schemas.document.parse(args)[1]!;
        if ('message' in request)
          return resources.documentRead(
            args[0] as string,
            request.requestID,
            (file, signal, format) =>
              extractDocument(file, { signal, format, message: request.message }),
          );
        if ('fromRow' in request) {
          const { requestID, ...worksheet } = request;
          return resources.documentRead(args[0] as string, requestID, (file, signal, format) =>
            extractDocument(file, { signal, worksheet, format }),
          );
        }
        return resources.documentRead(
          args[0] as string,
          request.requestID,
          (file, signal, format) => extractDocument(file, { signal, format }),
        );
      }
      return extractDocument(resources.documentSource(args[0] as string), {
        format: await resources.documentFormat(args[0] as string),
      });
    case 'cancelDocument':
      return resources.cancelDocument(args[0] as string, args[1] as string);
    case 'resourceFormat':
      return resourceURL(await resources.confirmFormat(...schemas.resourceFormat.parse(args)));
    case 'inspectPostscript': {
      const document = await resources.inspectPostscript(...schemas.inspectPostscript.parse(args));
      return { ...document, preview: document.preview ? resourceURL(document.preview) : undefined };
    }
    case 'zotero':
      throw new Error('Zotero is available in the desktop app.');
    case 'lookupMetadata':
      throw new Error('Metadata lookup is tested in the desktop service.');
    case 'cancelMetadata':
      return;
    case 'postscriptStatus':
      return resources.postscriptStatus();
    case 'renderPostscript':
      throw new Error('Ghostscript rendering is tested in the desktop service.');
    case 'thumbnail':
      return '';
    case 'contextPublish':
      return;
    case 'providerModels':
      return settingsPreviewScenario
        ? ['example-long-model-name-for-layout-verification', 'example-second-model']
        : [];
    case 'identifyFile':
      throw new Error('Ask a model about a file in the desktop app.');
    case 'providerPermissionGet':
      if (settingsPreviewScenario && args[0] === 'fixture-gemini') {
        const provider = settings
          .snapshot()
          .settings.providers.find((provider) => provider.id === args[0])!;
        return {
          providerID: provider.id,
          kind: provider.kind,
          endpoint: provider.endpoint,
          level: 'names',
          agents: false,
        };
      }
      return null;
    case 'trashList': {
      const folder = args[0] ? trashFixturePath(args[0] as string) : undefined;
      const entries = folder
        ? (await list(folder)).entries
        : await Promise.all(
            [
              path.join(fixture.files, 'Documents'),
              path.join(fixture.files, 'Documents/Project brief.pdf'),
              path.join(fixture.files, 'Documents/Project notes.md'),
            ].map(entry),
          );
      const item = (value: (typeof entries)[number]) => ({
        id: trashFixtureID(value.path),
        name: value.name,
        directory: value.directory,
        size: value.size,
        modified: value.modified,
        location: 'Home',
        originalPath: value.path,
        previewable: value.kind === 'file',
        symbolicLink: value.kind === 'symlink',
      });
      return {
        revision: 'fixture-read-only',
        truncated: false,
        canEmpty: false,
        locations: [{ id: 'home', name: 'Home', state: 'ready' }],
        ancestors: folder ? [item(await entry(folder))] : [],
        items: entries.map(item),
      };
    }
    case 'trashPreview':
      return resourceURL(await resources.grant(trashFixturePath(args[0] as string)));
    case 'trashCopyPaths':
      return (args[0] as string[]).map(trashFixturePath);
    case 'volumesList':
      return [
        {
          path: fixture.files,
          name: 'Test volume',
          total: 1000000000,
          available: 750000000,
          removable: false,
          ejectable: false,
          readOnly: false,
        },
      ];
    case 'fileAccessList':
      return [];
    case 'fileAccessRevoke':
    case 'fileAccessPrivacySettings':
    case 'volumeEject':
      throw new Error(
        'Native volume and permission changes are only available in the installed app.',
      );
    case 'providerPermissionSet':
      throw new Error('Model data permissions are only available in the native app.');
    case 'providerCredential':
    case 'agentToken':
      throw new Error('Credentials and agents are only available in the native app.');
    case 'applications':
      return { applications: [], supported: false };
    case 'applicationIcon':
      return '';
    case 'fileViewer':
      return { available: false, active: false };
    case 'windowButtons':
      return undefined;
    case 'chooseApplication':
      return null;
    case 'openWith':
      return;
    case 'alwaysOpenWith':
      return null;
    case 'folderSizeStart':
      return sizes.start((args[0] as string[]).map(scoped));
    case 'folderSizeGet':
      return sizes.get(args[0] as string);
    case 'diskUsage':
      return diskUsage(args[0] as DiskUsageAction, scoped(args[1] as string));
    case 'folderSizeCancel':
      return sizes.cancel(args[0] as string);
    case 'chooseFolder':
      if (permissionScenario && args[0] === restrictedFolder) {
        // The first simulated native picker is cancelled; the second authorizes
        // only the generated folder. No real volume or native grant is touched.
        if (++pickerRequests === 1) return null;
        permissionGranted = true;
        return restrictedFolder;
      }
      return fixture.files;
    case 'list':
      if (permissionScenario && args[0] === restrictedFolder && !permissionGranted)
        throw Object.assign(new Error('Choose this folder to allow access.'), {
          code: 'FILE_ACCESS_REQUIRED',
        });
      return list(scoped(args[0] as string), networkVisibility);
    case 'folderCheck':
      return entry(scoped(args[0] as string));
    case 'stat':
      if (permissionScenario && args[0] === restrictedFolder && !permissionGranted)
        throw Object.assign(new Error('Choose this folder to allow access.'), {
          code: 'FILE_ACCESS_REQUIRED',
        });
      return entry(scoped(args[0] as string));
    case 'watch':
      return watchers.add(scoped(args[0] as string), args[1] as string);
    case 'unwatch':
      return watchers.remove(args[0] as string);
    case 'search': {
      const request = args[0] as SearchRequest;
      return search.start({ ...request, root: scoped(request.root) });
    }
    case 'cancelSearch':
      return search.cancel(args[0] as string);
    case 'operate': {
      const request = args[0] as OperationRequest;
      request.sources.forEach(scoped);
      if (request.destination) scoped(request.destination);
      return operations.start(request);
    }
    case 'pdfFill':
      throw new Error('Filled copies are saved in the native app.');
    case 'jobs':
      return operations.all();
    case 'cancelJob':
      return operations.cancel(args[0] as string);
    case 'pauseJob':
      return operations.pause(args[0] as string, args[1] as boolean);
    case 'resolveCollision':
      return operations.resolve(
        args[0] as string,
        args[1] as 'skip',
        args[2] as boolean,
        args[3] as number,
      );
    case 'undo':
      return operations.undo(args[0] as string);
    case 'redo':
      return operations.redo(args[0] as string);
    case 'resource':
      return resourceURL(await resources.grant(scoped(args[0] as string)));
    case 'read':
      return resources.read(args[0] as string, args[1] as number | undefined);
    case 'release':
      return resources.release(args[0] as string);
    case 'archive':
      return resources.archive(args[0] as string);
    case 'archiveEntry':
      return resourceURL(await resources.archiveEntry(args[0] as string, args[1] as string));
    case 'sqlite':
      return resources.sqlite(...schemas.sqlite.parse(args));
    case 'save':
      if (workspaceDefinitionsScenario) {
        await definitionSessions.persist(1, args[0] as SavedState, (state) => storage.save(state));
        return;
      }
      return storage.save(args[0] as SavedState);
    case 'flushed':
    case 'textEdit':
      return;
    case 'textOpen':
      return texts.open(resources.editableFile(args[0] as string));
    case 'textSave':
      return texts.save(
        scoped(args[0] as string),
        args[1] as string,
        args[2] as TextVersion,
        args[3] as string,
        args[4] as boolean,
      );
    case 'textSaveAs': {
      // the save panel's answer: a file in the fixture's own folder
      const file = scoped(path.join(fixture.files, path.basename(args[1] as string)));
      return { file, version: await texts.saveAs(file, args[0] as string, args[2] as string) };
    }
    case 'textEditEnd':
      return texts.end(args[0] as string);
    case 'unsavedWork':
      return;
    case 'textPrompt':
      // no native dialog here: closing keeps the text, as Cancel does
      return 'cancel';
    case 'bufferList':
      return { buffers: await buffers.list(), problems: buffers.problems() };
    case 'bufferRead':
      return buffers.read(args[0] as string);
    case 'bufferWrite':
      return buffers.write(args[0] as TextBuffer);
    case 'bufferDiscard':
      return buffers.discard(args[0] as string);
    case 'clipboardWrite':
      clipboard = { paths: args[0] as string[], cut: args[1] as boolean };
      return;
    case 'clipboardRead':
      return clipboard;
    case 'clipboardPaste':
      return clipboard
        ? {
            id: operations.start({
              kind: clipboard.cut ? 'move' : 'copy',
              sources: clipboard.paths.map(scoped),
              destination: scoped(args[0] as string),
            }),
            image: false,
          }
        : null;
    case 'copyPaths':
      (args[0] as string[]).forEach(scoped);
      clipboard = null;
      return;
    case 'nativeFilePanel':
      throw new Error('macOS Quick Look and sharing are available in the installed Viewer app.');
    case 'reveal':
    case 'openExternal':
    case 'openAddress':
      return;
    case 'fileIdentity':
      return null;
    case 'checksum':
      return createHash('sha256')
        .update(await readFile(scoped(args[0] as string)))
        .digest('hex');
    case 'checksumCancel':
    case 'download':
    case 'downloadCancel':
      return;
  }
}
const server = await createServer({
  ...rendererConfig,
  configFile: false,
  // Each preserved fixture keeps its own dependency build, including locally synced Plurid.
  cacheDir: path.join(fixture.root, 'vite-cache'),
  optimizeDeps: { ...rendererConfig.optimizeDeps, entries: ['tests/browser.html'] },
  server: { ...rendererConfig.server, host: '127.0.0.1', port: fixturePort, strictPort: true },
  plugins: [
    ...(rendererConfig.plugins || []),
    {
      name: 'viewer-fixture-bridge',
      configureServer(server) {
        server.middlewares.use(async (request, response, next) => {
          const url = new URL(request.url || '/', fixtureOrigin);
          if (url.pathname === '/__test/events') {
            response.writeHead(200, {
              'Content-Type': 'text/event-stream',
              'Cache-Control': 'no-cache',
            });
            response.write(': connected\n\n');
            clients.add(response);
            request.on('close', () => clients.delete(response));
            return;
          }
          if (url.pathname.startsWith('/__test/resource/')) {
            const relative = url.pathname.slice('/__test/resource/'.length);
            const result = await resources.response(
              new Request(`viewer-resource://${relative}`, {
                headers: request.headers as Record<string, string>,
              }),
            );
            response.writeHead(result.status, Object.fromEntries(result.headers));
            if (result.body) Readable.fromWeb(result.body as ReadableStream).pipe(response);
            else response.end();
            return;
          }
          if (url.pathname === '/__test/api' && request.method === 'POST') {
            response.setHeader('Content-Type', 'application/json');
            let text = '';
            for await (const chunk of request) {
              text += chunk;
              if (text.length > 8 * 1024 * 1024) {
                response.writeHead(413);
                response.end();
                return;
              }
            }
            try {
              const { method, args } = JSON.parse(text);
              response.end(JSON.stringify({ ok: true, value: await invoke(method, args) }));
            } catch (error) {
              response.end(
                JSON.stringify({
                  ok: false,
                  error: (error as Error).message,
                  code: (error as NodeJS.ErrnoException).code,
                }),
              );
            }
            return;
          }
          next();
        });
      },
    },
  ],
});
await server.listen();
console.log(
  `Viewer synthetic workspace: ${fixtureOrigin}/tests/browser.html\nFixtures: ${fixture.files}`,
);
async function close() {
  git.close();
  worktrees.close();
  await webPreviews.close();
  sizes.close();
  usages.close();
  resources.clear();
  search.close();
  await actions.close();
  await watchRules.close();
  await definitions.close();
  await Promise.all([watchers.close(), operations.close(), index.close(), settings.flush()]);
  await journal.close();
  for (const client of clients) client.end();
  await server.close();
  await finishTestRun(cleanup, true);
  process.exit(0);
}
process.on('SIGINT', () => {
  void close();
});
process.on('SIGTERM', () => {
  void close();
});

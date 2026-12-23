/**
 * A scene's starting state as an app data profile: settings and saved state on disk.
 *
 * The packaged app under review can be older or newer than this source, and its configuration
 * refuses keys it does not know. So the profile starts from the settings the app itself reports on
 * a first launch (its template) and changes only keys that template has.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sampleFolders, sampleProject, sampleServers, workspaceName } from './samples';
import type { SceneSetup, Variant } from './types';

type JSONObject = Record<string, unknown>;

/** The binary's own defaults, read once a run. */
export interface ProfileTemplate {
  settings: JSONObject;
  ui: JSONObject;
  /** The saved-state version the binary writes. */
  stateVersion: number;
}

/** Sets `object.a.b.c` only when the binary knows that key, so its configuration stays valid. */
function setKnown(object: JSONObject, keys: readonly string[], value: unknown): void {
  let target = object;
  for (const key of keys.slice(0, -1)) {
    const next = target[key];
    if (!next || typeof next !== 'object' || Array.isArray(next)) return;
    target = next as JSONObject;
  }
  const last = keys.at(-1)!;
  if (Object.hasOwn(target, last)) target[last] = value;
}

function folderWorkspace(id: string, name: string, folder: string, view: string, sidebar: boolean) {
  return {
    id,
    name,
    roots: ['folder'],
    activePane: 'folder',
    arrangement: {},
    panes: [
      {
        id: 'folder',
        type: 'folder',
        path: folder,
        mode: view,
        sort: 'name',
        descending: false,
        showHidden: false,
        history: [folder],
        historyIndex: 0,
        sidebar: { visible: sidebar, width: 210 },
      },
    ],
    layout: {
      active: 'folder',
      docked: 'folder',
      placements: [
        {
          id: 'folder',
          width: 1120,
          height: 720,
          show: true,
          location: { translateX: 0, translateY: 0, translateZ: 0, rotateX: 0, rotateY: 0 },
        },
      ],
    },
  };
}

/** Writes a new profile in `directory` for this scene and variant. */
export async function writeProfile(
  directory: string,
  home: string,
  setup: SceneSetup,
  variant: Variant,
  template: ProfileTemplate,
): Promise<void> {
  await mkdir(directory, { recursive: true });
  const folder = path.join(home, setup.folderFor?.(variant) ?? setup.folder);
  const view = setup.view ?? 'list';
  const settings = structuredClone(template.settings);
  setKnown(settings, ['language'], variant.language ?? 'en');
  setKnown(settings, ['appearance'], variant.look);
  setKnown(settings, ['hotkey', 'enabled'], false);
  setKnown(settings, ['providers'], []);
  if (setup.customActions) setKnown(settings, ['customActions'], setup.customActions);
  setKnown(settings, ['updates', 'checkAtLaunch'], false);
  setKnown(settings, ['browsing', 'findWorkspaces'], setup.spatial === 'resume');
  setKnown(settings, ['browsing', 'confirmTrash'], true);
  setKnown(settings, ['search', 'roots'], [home]);
  const scans = setup.readScans === undefined ? [] : [path.join(home, setup.readScans)];
  setKnown(settings, ['search', 'contentRoots'], scans);
  setKnown(settings, ['search', 'scanRoots'], scans);
  // a folder's view is kept by its path
  setKnown(settings, ['folders'], { [folder]: { mode: view } });
  const ui = structuredClone(template.ui);
  setKnown(ui, ['space', 'opening'], 'dock');
  // the window's own navigation column stays closed; the plane's sidebar is the one scenes show
  setKnown(ui, ['sidebar', 'visible'], false);
  setKnown(ui, ['sidebar', 'inNewPlanes'], setup.sidebar ?? false);
  setKnown(ui, ['sidebar', 'collapsed'], setup.recentFolded ? ['recents'] : []);
  setKnown(ui, ['titlebar', 'visible'], setup.titlebar ?? true);
  // a returning person's profile: the first-run card has been seen
  setKnown(ui, ['firstRunHint'], 'retired');
  const workspaces: Record<string, unknown>[] = [
    folderWorkspace('review', workspaceName, folder, view, !!setup.sidebar),
  ];
  if (setup.project) {
    const root = path.join(home, setup.project.root);
    // an unsaved project draft, as Create project leaves it before its first save
    workspaces[0]!.project = {
      file: path.join(root, workspaceName + '.viewer-project'),
      root,
      revision: '',
      bindings: Object.fromEntries(
        Object.entries(setup.project.bindings).map(([name, relative]) => [
          name,
          path.join(home, relative),
        ]),
      ),
      folders: {},
      dirty: true,
      definition: sampleProject(setup.project.bindings),
    };
  }
  for (let index = 1; index <= (setup.extraWorkspaces ?? 0); index++)
    workspaces.push(
      folderWorkspace(
        'project-' + index,
        'Project ' + index + ' for the north workshop',
        path.join(home, sampleFolders.projects),
        'list',
        false,
      ),
    );
  if (setup.otherWorkspace)
    workspaces.push(
      folderWorkspace(
        'other',
        setup.otherWorkspace,
        path.join(home, sampleFolders.projects),
        'list',
        false,
      ),
    );
  if (setup.unfinishedSpeech) {
    const file = 'whisper-tiny-' + randomUUID() + '.bin';
    await mkdir(path.join(directory, 'speech-models'), { mode: 0o700 });
    await writeFile(path.join(directory, 'speech-models', file), Buffer.alloc(4096), {
      flag: 'wx',
      mode: 0o600,
    });
    await writeFile(
      path.join(directory, 'speech-models-v1.json'),
      JSON.stringify({
        version: 1,
        records: [
          { id: randomUUID(), model: 'whisper-tiny', file, status: 'failed', received: 4096 },
        ],
      }),
      { flag: 'wx', mode: 0o600 },
    );
  }
  if (setup.servers) {
    await writeFile(
      path.join(directory, 'remote-connections-v1.json'),
      JSON.stringify({ version: 1, connections: sampleServers }),
      { flag: 'wx', mode: 0o600 },
    );
  }
  if (setup.workReport) {
    const retry = setup.workReport === 'retry';
    const { WorkRecords } = await import('@/desktop/agents/work-records');
    const { defaultPolicy } = await import('@/domain/agents/delegation');
    const { randomUUID } = await import('node:crypto');
    const goal = 'Compare quantities in the delivery and the purchase order';
    const started = Date.UTC(2026, 10, 9, 10);
    const records = new WorkRecords(directory);
    await records.save({
      id: randomUUID(),
      directory: folder,
      goal,
      started,
      updated: started + 20000,
      state: retry ? 'failed' : 'question',
      projectIdentity: 'fixture',
      mode: 'batch',
      calls: 1,
      round: 1,
      retained: true,
      finishing: false,
      picture: false,
      detail: retry ? 'A provider is offline.' : 'A decision or more evidence is needed.',
      plan: {
        goal,
        directory: folder,
        policy: defaultPolicy,
        assignments: [
          {
            id: 'step1',
            role: 'work',
            brief: 'Check the delivery quantities.',
            provider: 'fixture',
            after: [],
          },
          ...(retry
            ? [
                {
                  id: 'step2',
                  role: 'review' as const,
                  brief: 'Check the discrepancy.',
                  provider: 'reviewer',
                  after: ['step1'],
                },
              ]
            : []),
        ],
        evidence: [
          { name: 'Order', text: 'Four cartons of hinges.' },
          { name: 'Delivery', text: 'Three cartons of hinges.' },
        ],
      },
      attempts: [
        {
          assignment: 'step1',
          role: 'work',
          provider: 'fixture',
          name: 'Review',
          providerKey: 'a'.repeat(64),
          state: 'completed',
          started,
          ended: started + 20000,
          round: 1,
          answer: {
            outcome: retry ? 'complete' : 'question',
            text: retry
              ? 'One carton of hinges is missing.'
              : 'One carton of hinges is missing. Is another delivery due?',
            citations: [1, 2],
          },
          usage: { inputTokens: 154, outputTokens: 24 },
        },
      ],
    });
  }
  if (setup.reportedSessions) {
    const { AgentSessions } = await import('@/desktop/agents/sessions');
    const { DocumentStore } = await import('@/desktop/persistence/document-store');
    const { seenSessionsSchema } = await import('@/domain/agents/seen-sessions');
    const { realpath } = await import('node:fs/promises');
    const sessions = new AgentSessions(directory, () => {});
    for (const [status, title, name] of [
      ['waiting', 'Check the units on the base plate', 'Assembly review'],
      ['working', 'Compare the delivery sheets', 'Production'],
      ['done', 'Find the source drawings', 'Production'],
    ] as const) {
      await sessions.report(
        name,
        name,
        {
          sessionID: status,
          title,
          directory: name === 'Production' ? path.join(home, sampleFolders.projects) : folder,
          status,
          sequence: 1,
          entries: [
            {
              role: 'user',
              text:
                name === 'Production'
                  ? 'Match the deliveries against the drawings.'
                  : 'Check the assembly drawing against the parts list.',
              id: 'start',
            },
            {
              role: 'assistant',
              id: 'review',
              text:
                name === 'Production'
                  ? 'I located the source drawings.'
                  : 'The base plate is labeled in millimeters, but the parts list has no unit. Which unit should I use for the comparison?',
            },
          ],
        },
        realpath,
      );
    }
    if (setup.reportedSessions === 'seen') {
      const reply = await sessions.request({ kind: 'list' });
      if (reply.kind !== 'list') throw new Error('Expected the reported sessions.');
      // the last look, long before two of the reports, showed only the third
      const looked = Date.UTC(2026, 9, 12, 9, 5);
      const store = new DocumentStore(path.join(directory, 'agent-seen-v1.json'), (value) =>
        seenSessionsSchema.parse(value),
      );
      await store.save({
        since: looked,
        looked,
        sessions: reply.sessions
          .filter((session) => session.status === 'done')
          .map(({ id, updated }) => ({ id, updated, looked })),
      });
    }
  }
  if (setup.commandReceipt) {
    const { CommandReceipts } = await import('@/desktop/actions/receipts');
    const history = new CommandReceipts(directory);
    await history.record({
      id: randomUUID(),
      title: 'Review project files',
      command: 'git status --short',
      output: ' M Notes/Assembly.md\n?? Drawings/Plate.dxf',
      directory: folder,
      workspaceID: 'review',
      paneID: 'folder',
      started: 1793293500000,
      ended: 1793293500700,
      status: 'completed',
      exitCode: 0,
    });
  }
  if (setup.cutSheetReview) {
    const { savedCutSheetReview } = await import('./fabrication');
    await savedCutSheetReview(directory, folder);
  }
  if (setup.stoppedTerminal || setup.serverTerminal) {
    const workspace = workspaces[0]!;
    workspace.roots = ['terminal'];
    workspace.activePane = 'terminal';
    workspace.panes = [
      setup.serverTerminal
        ? {
            id: 'terminal',
            type: 'terminal',
            path: `viewer-sftp://${sampleServers[0]!.id}${sampleServers[0]!.startPath}`,
            profileID: '@viewer-server',
          }
        : {
            id: 'terminal',
            type: 'terminal',
            path: folder,
            profileID: 'login',
            startOnOpen: false,
            ...(setup.stoppedTerminal === 'remembered'
              ? { declared: { source: 'package.json', name: 'dev' } }
              : {}),
          },
    ];
    workspace.layout = {
      active: 'terminal',
      docked: 'terminal',
      placements: [
        {
          id: 'terminal',
          width: 1120,
          height: 720,
          show: true,
          location: { translateX: 0, translateY: 0, translateZ: 0, rotateX: 0, rotateY: 0 },
        },
      ],
    };
  }
  if (setup.spatial === 'fifty') {
    const planes = Array.from({ length: 49 }, (_, index) => ({
      id: 'drawing-' + index,
      type: 'preview',
      path: path.join(directory, 'Drawing ' + (index + 1) + '.txt'),
    }));
    for (const plane of planes)
      await writeFile(plane.path, 'Drawing ' + plane.id + '\\nProduction notes', { flag: 'wx' });
    const workspace = workspaces[0]!;
    workspace.panes = [...(workspace.panes as unknown[]), ...planes];
    workspace.layout = {
      active: 'folder',
      placements: ['folder', ...planes.map((p) => p.id)].map((id, index) => ({
        id,
        parent:
          index === 0
            ? undefined
            : index % 7 === 1
              ? 'folder'
              : 'drawing-' + Math.floor((index - 1) / 7) * 7,
        width: 640,
        height: 420,
        show: true,
        location: {
          translateX: (index % 7) * 680,
          translateY: Math.floor(index / 7) * 460,
          translateZ: 0,
          rotateX: 0,
          rotateY: 0,
        },
      })),
    };
  }
  if (setup.spatial === 'resume') {
    const next = folderWorkspace('return', 'Return', folder, view, false);
    workspaces.push(next);
    await writeFile(
      path.join(directory, 'workspaces.jsonc'),
      JSON.stringify({
        version: 1,
        sources: { projectManager: { enabled: false } },
        workspaces: { drawings: { name: 'Drawings', root: folder } },
      }),
      { flag: 'wx' },
    );
  }
  const state = {
    version: template.stateVersion,
    look: variant.look,
    ui,
    favorites: [],
    recents: (setup.recents ?? []).map((relative) => path.join(home, relative)),
    ...(setup.recentFiles
      ? { recentFiles: setup.recentFiles.map((relative) => path.join(home, relative)) }
      : {}),
    activeWorkspace: 'review',
    workspaces,
  };
  await writeFile(
    path.join(directory, 'config.jsonc'),
    JSON.stringify({ version: 1, settings, ui }, null, 2),
    { flag: 'wx' },
  );
  if (setup.missingTerminalFolder) {
    const definitions = {
      version: 1,
      sources: { projectManager: { enabled: false } },
      workspaces: {
        service: {
          name: 'Review service',
          root: folder,
          planes: [{ kind: 'terminal', path: 'not-created', command: 'npm test' }],
        },
      },
    };
    await writeFile(path.join(directory, 'workspaces.jsonc'), JSON.stringify(definitions), {
      flag: 'wx',
    });
  }
  await writeFile(path.join(directory, 'viewer-state-v1.json'), JSON.stringify(state), {
    flag: 'wx',
  });
}

import type { SavedState } from '@/domain/contracts';
import { foundRecentAge } from '@/domain/workspaces/found/candidates';
import { foundVolumeRoots } from '@/domain/workspaces/found/roots';
import type { FileAccess } from '@/desktop/files/file-access';
import { watchSharingVolumes } from '@/desktop/files/network-sharing';
import { macFiles } from '@/desktop/native/macos-files';
import type { SettingsService } from '@/desktop/preferences/settings';
import type { FolderHistoryChecks } from '@/desktop/windows/folder-history-checks';
import type { WorkspaceSessions } from '@/desktop/windows/workspace-sessions';
import type { DefinedWorkspaces } from './defined-workspaces';
import type { WorkspaceDefinitionsPorts } from './definitions';
import { WorkspaceDefinitions } from './definitions';
import type { FolderFacts } from './folder-facts';
import { FoundWorkspaces } from './found-workspaces';

interface FoundPorts {
  directory: string;
  home: string;
  facts: FolderFacts;
  sessions: Pick<
    WorkspaceSessions,
    'snapshot' | 'folderHistory' | 'findByDefinition' | 'rekeyFound'
  >;
  settings: Pick<SettingsService, 'snapshot'>;
  /** Undefined until they exist: they are made from the found workspaces. */
  definitions(): Pick<WorkspaceDefinitions, 'snapshot'> | undefined;
  memory: Pick<DefinedWorkspaces, 'summary' | 'openedAt' | 'rekeyFound'>;
  fileAccess: Pick<FileAccess, 'historyScope' | 'historyScopeRoot'>;
  write(state: SavedState): Promise<void>;
  rekeyed(state: SavedState): void;
  initialFolder(): string;
}

/** Workspaces found from the folder history, for the windows this desktop has open. */
export function createFoundWorkspaces(ports: FoundPorts): FoundWorkspaces {
  const foundMounts = () => {
    try {
      return macFiles().sharingMounts?.();
    } catch {
      return undefined;
    }
  };
  return new FoundWorkspaces(ports.directory, ports.home, {
    facts: ports.facts,
    state: () => ports.sessions.snapshot(),
    enabled: () => ports.settings.snapshot().settings.browsing.findWorkspaces,
    explicit: () =>
      ports
        .definitions()
        ?.snapshot()
        .definitions.filter((entry) => entry.source !== 'found') ?? [],
    aliases: () => ports.sessions.folderHistory().aliases,
    keepOnClear: (key) => !!ports.sessions.findByDefinition(key) || !!ports.memory.summary(key),
    rekey: async (changes) => {
      await ports.memory.rekeyFound(changes);
      const state = await ports.sessions.rekeyFound(changes, (value) => ports.write(value));
      if (state) ports.rekeyed(state);
    },
    retained: (key) =>
      !!ports.sessions.findByDefinition(key) ||
      Math.max(ports.memory.openedAt(key) ?? 0, ports.memory.summary(key)?.at ?? 0) >=
        Date.now() - foundRecentAge,
    localVolumes: () => foundVolumeRoots(foundMounts()).localVolumes,
    nonLocalRoots: () => foundVolumeRoots(foundMounts()).nonLocalRoots,
    access: (folder) => !!ports.fileAccess.historyScope(folder),
    scopeRoot: (folder) => ports.fileAccess.historyScopeRoot(folder),
    emptyLocation: () => ports.initialFolder(),
  });
}

interface DefinitionPorts extends Pick<WorkspaceDefinitionsPorts, 'access' | 'emit'> {
  directory: string;
  home: string;
  memory: DefinedWorkspaces;
  found: FoundWorkspaces;
  /** Apart from the folder history's, so that a sleeping disk in one holds up neither. */
  rootChecks: Pick<FolderHistoryChecks, 'check'>;
  settings: Pick<SettingsService, 'snapshot'>;
}

/** The defined workspaces, with the found ones among them. */
export function createWorkspaceDefinitions(ports: DefinitionPorts): WorkspaceDefinitions {
  return new WorkspaceDefinitions(ports.directory, ports.home, {
    memory: ports.memory,
    found: ports.found,
    access: ports.access,
    checkRoot: (root) => ports.rootChecks.check(root),
    watchVolumes: watchSharingVolumes,
    settings: () => ports.settings.snapshot().settings,
    emit: ports.emit,
  });
}

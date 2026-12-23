import type { Bootstrap } from '@/domain/contracts';
import type { DesktopPlatform } from '@/domain/files/trash';
import type { InstalledRelease } from '@/domain/updates/feed';
import { withDefinitionOrigins } from '@/domain/workspaces/catalog';
import type { ActionPlanner } from '@/desktop/actions/planner';
import type { AgentAccessChanges } from '@/desktop/agents/access-changes';
import type { WatchRules } from '@/desktop/automation/watch-rules';
import { performanceMeter } from '@/desktop/diagnostics/performance';
import type { FileAccess } from '@/desktop/files/file-access';
import type { FileServices } from '@/desktop/files/file-services';
import { networkSharingAvailable } from '@/desktop/files/network-sharing';
import { personLocations } from '@/desktop/files/person-places';
import type { License } from '@/desktop/license/license';
import type { Credentials } from '@/desktop/models/providers';
import type { Storage } from '@/desktop/persistence/storage';
import { planLegacyProfileRestoration } from '@/desktop/preferences/profile-migration';
import type { SettingsService } from '@/desktop/preferences/settings';
import type { IndexConfiguration } from '@/desktop/search/index-configuration';
import { liveInputEnabled } from '@/desktop/speech/live-input-switch';
import type { WorkspaceDefinitions } from '@/desktop/workspaces/definitions';
import type { AgentDispatches } from './agent-dispatch';
import type { RememberedFolders } from './remembered-folders';
import type { WindowRecords } from './window-records';
import type { WorkspaceSaves } from './workspace-saves';
import type { WorkspaceSessions } from './workspace-sessions';

type StoredState = Awaited<ReturnType<Storage['load']>>;

interface StartupPorts {
  home: string;
  /** This app runs on a generated home, whose own folders are its places. */
  sampleHome: boolean;
  release?: InstalledRelease;
  license?: Pick<License, 'status'>;
  serversAvailable: boolean;
  storage: Pick<Storage, 'load'>;
  settings: Pick<SettingsService, 'load' | 'snapshot' | 'patch' | 'seedFolders'>;
  definitions: Pick<WorkspaceDefinitions, 'load' | 'snapshot'>;
  credentials: Pick<Credentials, 'load' | 'ids'>;
  fileAccess: Pick<FileAccess, 'load'>;
  sessions: Pick<WorkspaceSessions, 'seed' | 'open' | 'folderHistory'>;
  records: Pick<WindowRecords, 'get' | 'assignWorkspace' | 'takeWaiting' | 'refreshFront'>;
  dispatches: Pick<AgentDispatches, 'hasPending'>;
  saves: Pick<WorkspaceSaves, 'withPreferences'>;
  folders: Pick<RememberedFolders, 'prepare' | 'checkedAmong'>;
  index: Pick<IndexConfiguration, 'reconfigure'>;
  files: Pick<FileServices, 'warmPreviews'>;
  actions: Pick<ActionPlanner, 'load'>;
  watchRules: Pick<WatchRules, 'start'>;
  agentAccess: Pick<AgentAccessChanges, 'configure'>;
  initialFolder(): string;
  settingsChanged(): void;
  diagnoseFailure(error: unknown): void;
}

/** The start of the desktop's state, and of each workspace window on it. */
export class WorkspaceStartup {
  /** Saved state read early for the window's settings, handed to the first bootstrap unread again:
   * reading it moves a damaged file aside, and a second read would lose that notice. */
  private storedEarly?: Promise<StoredState>;
  private settingsPrepared?: Promise<void>;
  private started = false;

  constructor(private readonly ports: StartupPorts) {}

  /** Settings loaded as bootstrap loads them (seeded from saved state on a first configuration), so
   * the window is made with its backdrop (backdrop.ts). */
  prepareSettings(): Promise<void> {
    return (this.settingsPrepared ??= this.loadSettings());
  }
  private async loadSettings(): Promise<void> {
    const { storage, settings, definitions, sessions } = this.ports;
    this.storedEarly = storage.load();
    const stored = await this.storedEarly;
    await settings.load(stored.state || undefined);
    await definitions.load();
    if (stored.state) {
      const snapshot = settings.snapshot();
      const restoration = planLegacyProfileRestoration(stored.state, snapshot);
      try {
        if (restoration.patches.length)
          await settings.patch(restoration.patches, snapshot.revision, 'workspace');
        stored.state = restoration.state;
      } catch (error) {
        restoration.warnings.push(
          'Viewer couldn’t save the restored profile preferences, so the earlier ones stay. Set them again in Settings.',
        );
        this.ports.diagnoseFailure(error);
      }
      if (restoration.warnings.length)
        stored.recovery = [stored.recovery, ...restoration.warnings].filter(Boolean).join('\n');
    }
    sessions.seed(stored.state);
  }

  /** A workspace window's start: its saved state, settings and the paths it opens with. */
  async bootstrap(sender: number): Promise<Bootstrap> {
    const { settings, definitions, credentials, sessions, records, folders } = this.ports;
    performanceMeter.mark('bootstrap:start');
    await this.ports.fileAccess.load();
    const early = this.storedEarly;
    this.storedEarly = undefined;
    const stored = await (early ?? this.ports.storage.load());
    performanceMeter.mark('bootstrap:state');
    await settings.load(stored.state || undefined);
    await definitions.load();
    this.settingsPrepared ??= Promise.resolve();
    if (stored.state) await this.seedFolders(stored.state);
    await credentials.load();
    performanceMeter.mark('bootstrap:settings');
    if (stored.state)
      stored.state.workspaces = withDefinitionOrigins(
        stored.state.workspaces,
        definitions.snapshot(),
      );
    sessions.seed(stored.state);
    stored.state = sessions.open(
      sender,
      this.ports.initialFolder(),
      records.get(sender)?.workspaceID,
    );
    records.assignWorkspace(sender, stored.state.activeWorkspace);
    stored.state = this.ports.saves.withPreferences(stored.state);
    void this.ports.index.reconfigure();
    // the preview worker starts now, so the first preview finds it running
    void this.ports.files.warmPreviews().catch(() => {});
    await this.ports.actions.load();
    await this.ports.watchRules.start();
    this.ports.settingsChanged();
    await this.ports.agentAccess.configure();
    performanceMeter.mark('bootstrap:services');
    const waiting = records.takeWaiting(sender);
    records.refreshFront(sender);
    const freshSession = !this.started && !settings.snapshot().settings.browsing.restoreSession;
    this.started = true;
    performanceMeter.mark('bootstrap:done');
    const visits = stored.state.visits ?? {};
    folders.prepare(visits);
    const history = sessions.folderHistory();
    return {
      ...stored,
      launches: waiting.launches,
      definitions: definitions.snapshot(),
      agentDriven: this.ports.dispatches.hasPending(sender),
      folderHistoryRevision: history.revision,
      checkedFolders: folders.checkedAmong(visits),
      folderClearRevision: history.clearRevision,
      home: this.ports.home,
      freshSession,
      gitActionsAvailable: !process.mas,
      networkSharingAvailable,
      ...(this.ports.serversAvailable ? { serversAvailable: true } : {}),
      ...(liveInputEnabled() ? { liveInputAvailable: true } : {}),
      ...(this.ports.release ? { release: this.ports.release } : {}),
      license: await this.ports.license?.status(),
      settings: settings.snapshot(credentials.ids()),
      platform: process.platform as DesktopPlatform,
      ...(this.ports.sampleHome ? { qaRuntime: true } : {}),
      locations: personLocations(this.ports.home, this.ports.sampleHome),
      openPaths: waiting.paths,
    };
  }
  /** On a first configuration a folder's view starts as the last plane here showed it, so the
   * active workspace and its active plane come last. */
  private async seedFolders(state: NonNullable<StoredState['state']>): Promise<void> {
    const spaces = [...state.workspaces].sort(
      (a, b) => Number(a.id === state.activeWorkspace) - Number(b.id === state.activeWorkspace),
    );
    await this.ports.settings.seedFolders(
      spaces.flatMap((space) =>
        [...space.panes].sort(
          (a, b) => Number(a.id === space.activePane) - Number(b.id === space.activePane),
        ),
      ),
    );
  }
}

import { tr } from '@/domain/language/text';
import type { UnsavedWork } from '@/domain/editing/unsaved-work';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import { nativeRemotePrompt } from './remote/native-prompts';
import { remoteFeatureEnabled } from '@/domain/remote/feature';
import {
  createRemoteHandlers,
  createRemoteOperationHandlers,
  createRemoteInformationHandlers,
  createRemoteTrashHandlers,
  createRemoteSearchHandlers,
  createRemoteTerminalHandlers,
} from './ipc/remote-handlers';
import { createRemoteMountHandlers } from './ipc/webdav-handlers';
import { cameraHelper, Cameras } from './cameras/cameras';
import { createCameraHandlers } from './ipc/camera-handlers';
import { createRemoteClipboardHandlers } from './ipc/remote-clipboard-handlers';
import type { DiagnosticErrorFields } from '@/domain/diagnostics/failure';
import { diagnosticFailure } from '@/domain/diagnostics/failure';
import { createFolderHistoryChecks } from './windows/folder-history-checks';
import { FolderFacts } from './workspaces/folder-facts';
import { FoundWorkspaces } from './workspaces/found-workspaces';
import {
  declinedAdministratorCopy,
  macAdministratorCopy,
  unavailableAdministratorCopy,
} from './operations/administrator-copy';
import { hdiutilDiskImages, unavailableDiskImages } from './operations/disk-images';
import { DeclaredCommands } from './terminals/declared-commands';
import { DeclaredStarts, declaredStartPane } from './terminals/declared-starts';
import type { FolderHistoryChecks } from './windows/folder-history-checks';
import { Reconstructions } from './canvases/reconstruction';
import { reconstructionCredentialID } from '@/domain/canvases/reconstruction';
import { preparePhoto } from './fabrication/inputs';
import { canvasLibraries } from 'virtual:viewer-canvas-libraries';
import { Canvases } from './canvases/service';
import { createGitHandlers } from './ipc/git-handlers';
import { createEditingHandlers } from './ipc/editing-handlers';
import { createModelHandlers } from './ipc/model-handlers';
import { createWebHandlers } from './ipc/web-handlers';
import { createJournalHandlers } from './journal/handlers';
import { createAccessHandlers } from './ipc/access-handlers';
import { createActionHandlers } from './ipc/action-handlers';
import { createAgentHandlers } from './ipc/agent-handlers';
import { createApplicationHandlers } from './ipc/application-handlers';
import { createAutomationHandlers } from './ipc/automation-handlers';
import { createCommandLineHandlers } from './ipc/command-line-handlers';
import { createComparisonHandlers } from './ipc/comparison-handlers';
import { createFileHandlers } from './ipc/file-handlers';
import { createNetworkSharingHandlers } from './ipc/network-sharing-handlers';
import {
  NetworkSharing,
  networkSharingAvailable,
  openSharingSettings,
} from './files/network-sharing';
import { createMediaHandlers } from './ipc/media-handlers';
import { createNoteHandlers } from './ipc/note-handlers';
import { SevenZip } from './operations/seven-zip';
import { createOperationHandlers } from './ipc/operation-handlers';
import { createPasteboardHandlers } from './ipc/pasteboard-handlers';
import { createCodeHandlers } from './ipc/code-handlers';
import { Codes } from './barcodes/codes';
import { createResourceHandlers } from './ipc/resource-handlers';
import { createSearchHandlers } from './ipc/search-handlers';
import { createSettingHandlers } from './ipc/setting-handlers';
import { createTerminalHandlers } from './ipc/terminal-handlers';
import { createWindowHandlers } from './ipc/window-handlers';
import { createDefinitionHandlers } from './ipc/definition-handlers';
import { DefinitionCommands } from './workspaces/definition-commands';
import { definitionCommandLookup } from './workspaces/definition-command-lookup';
import { WorkspaceDefinitions } from './workspaces/definitions';
import { DefinedWorkspaces } from './workspaces/defined-workspaces';
import { createLicenseHandlers } from './ipc/license-handlers';
import type { License } from './license/license';
import { PersonalBackups } from './persistence/backup';
import { sendEvent } from './ipc/events';
import { assetPath, processorFolder } from './native/assets';
import { settleAll } from '@/domain/settle';
import { WebPreviews } from './previews/web/service';
import { BrowserPlanes } from './browser/browser-planes';
import { Transforms } from './transforms/transforms';
import { OptimizationReviews } from './transforms/optimization-reviews';
import { MediaDocuments } from './transforms/media-documents';
import { namedLines } from '@/domain/command-line/prompt';
import { emptySessionKeys, type SessionKeys } from '@/domain/preferences/session-keys';
import type { FileChange } from '@/domain/files/changes';
import { AgentRequests } from './agents/agent-requests';
import { agentCommandID, humanDefinitionCommand } from '@/domain/agents/safety';
import type { InstalledRelease } from '@/domain/updates/feed';
import { Executions } from './actions/executions';
import { validateManualTarget } from './actions/manual-target';
import { CommandReceipts } from './actions/receipts';
import { ExecutionConfirmations } from './actions/execution-confirmations';
import { ProtectedPaths } from './files/protected-paths';
import { Terminals } from './terminals/terminals';
import { ExternalTerminals } from './terminals/terminal-launch';
import { app, nativeTheme, ipcMain, shell, type BrowserWindow } from 'electron';
import { FileServices } from './files/file-services';
import { Applications } from './native/applications';
import { FileViewer } from './native/file-viewer';
import { SettingsService } from './preferences/settings';
import { Credentials, Providers } from './models/providers';
import { ModelPermissions } from './models/model-permissions';
import { macFiles } from './native/macos-files';
import { guardTestTrash } from './native/test-removal-policy';
import { Thumbnails } from './previews/thumbnails';
import { AppIcons } from './native/app-icons';
import { nativeAppIcon } from './native/native-app-icon';
import { ActionPlanner } from './actions/planner';
import { AgentBroker } from './agents/agent-broker';
import { Comparisons } from './comparison/comparison';
import { ComparisonSourceWatches } from './comparison/source-watches';
import { Duplicates } from './comparison/duplicates';
import { OperationPlans } from './operations/operation-plans';
import { sourceVersion } from '@/domain/files/inspection';
import { newPlaneFolder } from '@/domain/services';
import path from 'node:path';
import type { DesktopEvent } from '@/domain/contracts';
import { folderTags } from './files/folder-tags';
import { nativeImageConverter } from './native/native-image-convert';
import { rotatedCopyPlan } from './operations/image-convert';
import { Operations } from './operations/operations';
import { TextFiles } from './editing/text-files';
import { TextBuffers } from './editing/text-buffers';
import { Notes } from './editing/notes';
import { GitReviews } from './comparison/review';
import { ObservationService } from './agents/observation';
import { visibleWindows, captureWindow, capturePlane } from './native/window-observation';
import { AgentCoordinator } from './agents/coordinator';
import { modelWorkers } from './agents/model-worker';
import { harnessWorkers } from './agents/harness/worker';
import { AgentSessions } from './agents/sessions';
import { AgentNotices } from './agents/notices';
import { notificationsSupported, showNotification } from './native/notifications';
import { SpokenLines } from './native/spoken-lines';
import { homedir } from 'node:os';
import { ProjectHistory } from './agents/history';
import { Resources } from './previews/resources';
import { officePDFCopy, warmOffice } from './previews/office-renderer';
import { officeRuntimeName } from './previews/office-runtime-manifest';
import { Search } from './search/search';
import { Storage } from './persistence/storage';
import { Watchers } from './files/watchers';
import { Trash } from './operations/trash';
import { FileAccess } from './files/file-access';
import { NativeSelections } from './native/native-selections';
import { Pasteboard } from './native/pasteboard';
import type { ReviewedFile } from './native/reviewed-file';
import { confirmAgentProposal, confirmNatively } from './native/native-confirmation';
import { chooseRemembered, chooseRememberedFiles, openOnce, saveOnce } from './native/dialogs';
import { attachWindowDialogs, windowDialogs, WindowDialogs } from './native/window-dialogs';
import { AgentAccess } from './agents/agent-access';
import { fileCoordination } from './files/file-coordination';
import { Checksums } from './files/checksums';
import { Downloads } from './files/downloads';
import { FileInformationService } from './files/file-information';
import { Projects } from './workspaces/projects';
import { Tours } from './workspaces/tours';
import { FabricationChecks } from './fabrication/service';
import { samSegmenter } from './models/segmentation';
import { photoPlan } from './fabrication/inputs';
import { checkLimits } from '@/domain/fabrication/check';
import { providerPresets, providerSegmentation } from '@/domain/models/providers';
import { Lenses } from './workspaces/lenses';
import { Checkpoints } from './operations/checkpoints';
import { Workflows } from './automation/workflows';
import { WatchRules } from './automation/watch-rules';
import { Relationships } from './workspaces/relationships';
import { boundedRename } from './actions/rename-preview';
import { settingsEvents, type ApiHandlers } from './ipc/schemas';
import { GitReader } from './comparison/git';
import { GitWorktrees } from './comparison/worktrees';
import { GitActions } from './comparison/git-actions';
import { validateGitTarget } from './comparison/git-target';
import { WorkspaceSessions } from './windows/workspace-sessions';
import { ShellCommand } from './windows/shell-command';
import { SpeechModels } from './speech/models';
import { Speech } from './speech/service';
import { AgentTaskWorkflows } from './agents/task-workflow';
import { TaskRequests } from './workspaces/task-requests';
import { AgentServiceTools } from './agents/service-tools';
import type { HotkeyStatus } from './windows/hotkey-window';
import type { LaunchRequest } from '@/domain/workspaces/launch';
import { Chats } from './chat/service';
import { resolveWindowPreferences } from '@/domain/preferences/presentation/resolver';
import type { RendererStop } from './windows/window-health';
import { journalFolder } from './journal/location';
import { JournalStore } from './journal/store';
import { JournalActivity } from './journal/activity';
import { realHome } from './native/home';
import { createDesktopPreviews } from './previews/desktop-previews';
import { createImageTools } from './transforms/image-tools';
import { ServerServices } from './remote/server-services';
import { createDesktopSpeech } from './speech/desktop-speech';
import { MicrophoneAccess } from './speech/microphone';
import { keychainCipher } from './native/secrets';
import {
  askToClearJournal,
  askToCreateTask,
  askToGenerateModel,
  askToRemoveCheckpoint,
  askToRemoveShellCommand,
  askToSendSavedKey,
  askToSendWork,
  askToShowHistory,
  askToWatchConversations,
} from './native/service-questions';
import { createFoundWorkspaces, createWorkspaceDefinitions } from './workspaces/desktop-workspaces';
import { dialogPlaces, personLocations } from './files/person-places';
import { AgentAccessChanges } from './agents/access-changes';
import { ProposalAudit } from './agents/proposal-audit';
import { IndexConfiguration } from './search/index-configuration';
import { RequestGate } from './ipc/request-gate';
import { createCanvasHandlers } from './ipc/canvas-handlers';
import type { WindowRole } from './windows/window-records';
import { WindowRecords } from './windows/window-records';
import { AgentDispatches } from './windows/agent-dispatch';
import { WindowLifetime } from './windows/window-lifetime';
import { WindowSaves } from './windows/window-saves';
import { WorkspaceSaves } from './windows/workspace-saves';
import { WorkspaceStartup } from './windows/workspace-startup';
import { RememberedFolders } from './windows/remembered-folders';
import { ServiceShutdown } from './windows/service-shutdown';
import { reviewPrivateTrash } from './windows/private-trash-review';

type DefinitionApprovalParent = [] | [BrowserWindow | undefined];

/** News of a server or of a folder on one, which an agent-driven window never hears. */
const serverEvent = (event: DesktopEvent): boolean =>
  event.type === 'remote' ||
  event.type === 'remote-preview-ended' ||
  event.type === 'remote-preview-progress' ||
  ((event.type === 'folder-changed' || event.type === 'watch-error') &&
    hasRemoteLocationScheme(event.path));

export class Desktop {
  readonly workspaceSessions = new WorkspaceSessions();
  /** The open windows and which one is in front. */
  private readonly records = new WindowRecords({
    sessions: this.workspaceSessions,
    workspaceChanged: (window, workspaceID) => this.options.workspaceChanged?.(window, workspaceID),
  });
  /** Agent work in the windows, and whose authority each request has. */
  private readonly dispatches = new AgentDispatches({
    records: this.records,
    sessions: this.workspaceSessions,
    customActions: () => this.settings.snapshot().settings.customActions,
  });
  private readonly lifetime: WindowLifetime;
  private readonly saves: WindowSaves;
  private readonly workspaceSaves: WorkspaceSaves;
  private readonly startup: WorkspaceStartup;
  private readonly folders: RememberedFolders;
  private readonly gate: RequestGate;
  private readonly index: IndexConfiguration;
  private readonly agentAccess: AgentAccessChanges;
  private readonly microphone: MicrophoneAccess;
  private readonly shutdown = new ServiceShutdown();
  private disposal?: Promise<void>;
  private readonly networkSharing = new NetworkSharing();
  readonly journal: JournalStore;
  private readonly activity: JournalActivity;
  readonly chats: Chats;
  readonly observation: ObservationService;
  readonly agentWork: AgentCoordinator;
  readonly agentSessions: AgentSessions;
  private readonly agentNotices: AgentNotices;
  private readonly spokenLines = new SpokenLines();
  private shellCommand: ShellCommand;
  readonly speechModels: SpeechModels;
  readonly speech: Speech;
  readonly git: GitReader;
  readonly worktrees: GitWorktrees;
  readonly gitReviews: GitReviews;
  private readonly gitActions: GitActions;
  private gitResources = new Set<string>();
  private nativeSelections = new NativeSelections((source) =>
    macFiles().clipboardVersion(source === 'drag'),
  );
  private pasteboard: Pasteboard;
  private codes: Codes;
  /** `:bind` and `:alias` of this session: in memory only, until quit. */
  private sessionKeys: SessionKeys = emptySessionKeys;
  readonly agentRequests: AgentRequests;
  readonly terminals: Terminals;
  readonly declaredCommands: DeclaredCommands;
  readonly externalTerminals: ExternalTerminals;
  readonly executions: Executions;
  readonly receipts: CommandReceipts;
  readonly resources: Resources;
  readonly webPreviews: WebPreviews;
  readonly canvases: Canvases;
  readonly reconstructions: Reconstructions;
  readonly transforms: Transforms;
  readonly optimizationReviews: OptimizationReviews;
  readonly mediaDocuments: MediaDocuments;
  readonly backups: PersonalBackups;
  readonly browsers = new BrowserPlanes((owner) => this.records.window(owner));
  /** Everything on servers; absent in a build without server connections. */
  readonly servers?: ServerServices;
  private readonly cameras?: Cameras;
  readonly fileAccess: FileAccess;
  readonly information: FileInformationService;
  readonly checksums: Checksums;
  readonly downloads: Downloads;
  readonly projects: Projects;
  readonly tours: Tours;
  readonly fabrication: FabricationChecks;
  readonly lenses: Lenses;
  readonly checkpoints: Checkpoints;
  readonly comparisons: Comparisons;
  private readonly comparisonSources: ComparisonSourceWatches;
  readonly duplicates: Duplicates;
  readonly operationPlans: OperationPlans;
  readonly workflows: Workflows;
  readonly watchRules: WatchRules;
  readonly relationships: Relationships;
  readonly operations: Operations;
  readonly texts: TextFiles;
  readonly buffers: TextBuffers;
  readonly notes: Notes;
  readonly watchers: Watchers;
  readonly search: Search;
  readonly storage: Storage;
  readonly settings: SettingsService;
  readonly definitions: WorkspaceDefinitions;
  readonly definitionCommands: DefinitionCommands;
  readonly declaredStarts: DeclaredStarts;
  readonly definedWorkspaces: DefinedWorkspaces;
  readonly foundWorkspaces: FoundWorkspaces;
  readonly files: FileServices;
  readonly applications: Applications;
  private readonly fileViewer: FileViewer;
  readonly credentials: Credentials;
  readonly providers: Providers;
  readonly modelPermissions: ModelPermissions;
  readonly actions: ActionPlanner;
  readonly agents: AgentBroker;
  readonly agentTaskWorkflows: AgentTaskWorkflows;
  readonly personTaskWorkflows: AgentTaskWorkflows;
  readonly taskRequests: TaskRequests;
  readonly thumbnails: Thumbnails;
  private appIcons = new AppIcons(nativeAppIcon);
  // HOME becomes the container in App Sandbox. Sidebar/default paths describe
  // the actual user's folders; knowing those paths does not confer access.
  private readonly home = realHome();
  private readonly trash: Trash;
  /** What closing still waits for, by its code: a Quit that takes long names it in the log. */
  readonly closing = this.shutdown.waiting;
  private readonly definitionRootChecks: FolderHistoryChecks;
  private readonly folderFacts: FolderFacts;

  /** Settings loaded as bootstrap loads them, so the window is made with its backdrop. */
  prepareSettings(): Promise<void> {
    return this.startup.prepareSettings();
  }
  private diagnoseFailure(error: unknown): void {
    const failure = diagnosticFailure(error);
    // a reader of a server file's copy failed: where the copy is stays out of the log
    const cache = this.servers?.cache;
    if (cache) {
      failure.detail = cache.withoutPaths(failure.detail);
      if (failure.stack) failure.stack = cache.withoutPaths(failure.stack);
    }
    this.options.diagnose?.(failure.detail, failure);
  }
  /** Native chrome uses the same canonical preferences and local overlay as its renderer. */
  windowPreferences(workspaceID?: string) {
    const snapshot = this.settings.snapshot();
    const presentation = this.workspaceSessions.presentation(workspaceID);
    return resolveWindowPreferences({
      settings: snapshot.settings,
      ui: snapshot.ui,
      systemLook: snapshot.systemLook ?? snapshot.look,
      ...presentation,
    });
  }
  workspaceForWindow(window: BrowserWindow): string | undefined {
    return this.records.get(window.webContents.id)?.workspaceID;
  }
  speechMicrophoneAllowed(owner: number): boolean {
    return this.microphone.allowed(owner);
  }
  speechMicrophoneEnumerationAllowed(owner: number): boolean {
    return this.microphone.enumerationAllowed(owner);
  }
  /** A new window starts from general preferences, without another window's profile overlay. */
  createWorkspace(): string {
    return this.workspaceSessions.create(this.initialFolder());
  }
  private initialFolder(): string {
    return newPlaneFolder(this.settings.snapshot().settings.browsing, this.home, undefined, true);
  }
  /** Whether this app runs on a generated home: the hidden QA runtime, or `pnpm try`. */
  private get sampleHome(): boolean {
    return this.options.qaRuntime === true || this.options.visibleTest === true;
  }
  constructor(
    private dataPath: string,
    private allowedURL: (url: string) => boolean,
    private options: {
      openSettings(focus?: string): Promise<void>;
      license?: License;
      newWindow?(workspaceID?: string): Promise<void>;
      workspaceChanged?(window: BrowserWindow, workspaceID: string): void;
      quitting?(): boolean;
      hotkeyStatus?(): HotkeyStatus;
      restoreWindow?(): void;
      worker: string;
      terminalWorker: string;
      ocr: string;
      applications: string;
      fileBackend?: 'process' | 'thread';
      /**
       * A stand-in for `/usr/bin/ssh`, which only the hidden QA runtime and `visibleTest` may name:
       * review scenes show server folders without a server, and `pnpm try` keeps to its own.
       */
      remoteSSH?: string;
      /**
       * A stand-in for `viewer-webdav-mount`, which only those two may name: their scenes show
       * Connect to Server mounting and failing without a server or the network.
       */
      remoteWebDAV?: string;
      /** A stand-in for `viewer-cameras`, which only a hidden or visible test run may name. */
      cameraHelper?: string;
      shellCommandHome?: string;
      /** Show in Finder from other apps; without one, Viewer can't take it over. */
      fileViewer?: FileViewer;
      /**
       * The hidden QA runtime (main.ts `backgroundTest`: VIEWER_RENDER_TEST=1,
       * VIEWER_BACKGROUND_TEST=1 and an isolated VIEWER_DATA_DIRECTORY). Its Trash and places
       * stay inside the generated home, and the renderer lists its commands for review runs.
       */
      qaRuntime?: boolean;
      /**
       * A shown window `pnpm try` started (main.ts `visibleTest`), on an isolated profile. As the
       * hidden runtime's, its Trash and places stay inside the generated home.
       */
      visibleTest?: boolean;
      /** This copy's version and build, which each window is told as it opens. */
      release?: InstalledRelease;
      settingsChanged?(): void;
      /** Remembers the Settings window's category with its frame. */
      settingsCategory?(category: string): void;
      /** Records a renderer failure in the local diagnostic log. */
      diagnose?(detail: string, fields?: DiagnosticErrorFields): void;
      /** Records a service's failure, as the windows are told of it. */
      serviceError?(service: string, message: string): void;
    },
  ) {
    const sampleHome = this.sampleHome;
    this.journal = new JournalStore(journalFolder(dataPath), () =>
      this.emit({ type: 'journal-changed' }),
    );
    this.activity = new JournalActivity(this.journal);
    this.gitReviews = new GitReviews({
      available: () => !process.mas,
      owner: (owner) => {
        const target = this.records.target(owner);
        return target?.alive ? target.originID : undefined;
      },
      access: (paths) => this.fileAccess.require(paths),
      validate: (owner, target) =>
        validateGitTarget(target, this.records.target(owner), undefined, ['folder', 'git-changes']),
      changed: (root) => {
        this.git.invalidate();
        this.emit({ type: 'folder-changed', path: root });
      },
    });
    this.worktrees = new GitWorktrees({
      available: () => !process.mas,
      access: (paths) => this.fileAccess.require(paths),
      validateTarget: (owner, target) => validateGitTarget(target, this.records.target(owner)),
      owner: (owner) =>
        this.records.isOpen(owner) && this.records.hasRole(owner, 'viewer')
          ? this.records.get(owner)?.originID
          : undefined,
    });
    const emit = (event: DesktopEvent) => this.emit(event);
    this.fileAccess = new FileAccess(
      dataPath,
      process.mas
        ? {
            start: (bookmark) => {
              const stop = app.startAccessingSecurityScopedResource(bookmark);
              return () => stop();
            },
          }
        : undefined,
    );
    const worker = (name: string) => path.join(path.dirname(options.worker), name);
    this.folders = new RememberedFolders({
      checks: createFolderHistoryChecks(worker('folder-history-worker.cjs'), this.fileAccess),
      sessions: this.workspaceSessions,
      prepared: (aliases, checked) => this.historyPrepared(aliases, checked),
    });
    this.definitionRootChecks = createFolderHistoryChecks(
      worker('folder-history-worker.cjs'),
      this.fileAccess,
    );
    this.folderFacts = new FolderFacts(worker('folder-facts-worker.cjs'), {
      access: (file) => this.fileAccess.historyScope(file),
      report: (message) => this.options.diagnose?.(message),
      mounts: () => {
        try {
          const mounts = macFiles().sharingMounts?.();
          return mounts?.map((mount) => mount.path) ?? [];
        } catch {
          return [];
        }
      },
    });
    this.pasteboard = new Pasteboard(this.fileAccess, this.nativeSelections);
    this.trash = new Trash(this.home, this.fileAccess, {
      homeOnly: sampleHome,
      origins: () => this.operations.trashOrigins(),
      preview: (file, owner) => this.resources.grant(file, undefined, owner),
      release: (id) => this.resources.release(id),
      changed: (source, destination) => {
        emit({ type: 'folder-changed', path: path.dirname(source) });
        emit({ type: 'folder-changed', path: path.dirname(destination) });
        void this.resources.clear(source);
        // put back from the Trash browser, it takes its Viewer Trash receipt, and its Undo, along
        void this.operations.trashRestored(source);
      },
    });
    const access = (files: readonly string[]) => this.fileAccess.require(files);
    this.git = new GitReader(
      () => !process.mas && this.settings.snapshot().settings.git.enabled,
      access,
    );
    this.shellCommand = new ShellCommand(
      options.shellCommandHome ?? this.home,
      process.execPath,
      (reviewed) => this.operations.trashReviewedFile(reviewed),
      (file) => askToRemoveShellCommand(this.records.settingsWindows()[0], file),
      !process.mas && process.platform === 'darwin',
    );
    this.projects = new Projects(access);
    this.tours = new Tours(access);
    this.comparisons = new Comparisons(access);
    this.comparisonSources = new ComparisonSourceWatches(access, (report) =>
      this.emit({ type: 'comparison-sources', report }),
    );
    this.duplicates = new Duplicates(access);
    this.checkpoints = new Checkpoints(
      path.join(dataPath, 'checkpoints'),
      access,
      () => this.settings.snapshot().settings.checkpoints.budgetBytes,
      fileCoordination,
      () => this.operations.all(),
    );
    this.checksums = new Checksums(access);
    this.downloads = new Downloads(access);
    this.information = new FileInformationService(access, (file) => {
      emit({ type: 'folder-changed', path: path.dirname(file) });
      void this.files.update(file).catch(() => {});
    });
    const imageTools = createImageTools(
      worker('image-worker.cjs'),
      assetPath(processorFolder),
      options.fileBackend,
    );
    const previews = createDesktopPreviews({
      access,
      imageTools,
      sqlite: (file, request, signal) => this.files.sqlite(file, request, signal),
      diagnose: (detail, fields) => this.options.diagnose?.(detail, fields),
      diagnoseFailure: (error) => this.diagnoseFailure(error),
    });
    this.thumbnails = previews.thumbnails;
    this.codes = previews.codes;
    this.resources = previews.resources;
    this.webPreviews = new WebPreviews(access, (owner, servers) =>
      this.records.send(owner, { type: 'local-servers', servers }),
    );
    this.applications = new Applications(options.applications);
    this.fileViewer = options.fileViewer ?? new FileViewer(undefined);
    this.settings = new SettingsService(
      dataPath,
      this.home,
      () => nativeTheme.shouldUseDarkColors,
      (snapshot) => {
        void this.foundWorkspaces?.configure().catch(() => {});
        if (!snapshot.settings.git.enabled) {
          this.git.invalidate();
          for (const id of this.gitResources) this.resources.release(id);
          this.gitResources.clear();
        }
        this.options.settingsChanged?.();
        void this.agentNotices.configure().catch(() => {});
        // On the defaults, which stand in for an unreadable config.jsonc and its last valid copy,
        // or before config.jsonc is read, the providers are not the person's: reconciling deleted
        // every model-data approval. Approvals wait for a readable file.
        if (this.settings.isLoaded() && snapshot.config?.fallback !== 'defaults') {
          void this.modelPermissions.reconcile().catch(() =>
            emit({
              type: 'service-error',
              service: 'models',
              message:
                'Model data access was stopped, but the permission change could not be saved. Try again in Settings → Models.',
            }),
          );
          const retain = new Set([
            reconstructionCredentialID,
            ...snapshot.settings.providers.map((provider) => provider.id),
          ]);
          void this.credentials
            .prune(retain)
            .then((changed) => {
              if (changed) this.settings.announce();
            })
            .catch(() =>
              emit({
                type: 'service-error',
                service: 'models',
                message:
                  'A removed provider’s saved API key could not be cleared. Save Settings again after checking local storage permissions.',
              }),
            );
        }
        emit({ type: 'settings', snapshot: { ...snapshot, credentials: this.credentials.ids() } });
        // config.jsonc narrows the approved access at once; it cannot widen it
        void this.agents.access
          .narrow()
          .then(() => this.agentAccess.configure())
          .catch(() =>
            emit({
              type: 'service-error',
              service: 'agents',
              message: 'Agent server could not start. Check Settings → Agents.',
            }),
          );
        void this.index.reconfigure();
      },
      !!process.mas,
    );
    this.definedWorkspaces = new DefinedWorkspaces(dataPath);
    this.foundWorkspaces = createFoundWorkspaces({
      directory: dataPath,
      home: this.home,
      facts: this.folderFacts,
      sessions: this.workspaceSessions,
      settings: this.settings,
      definitions: () => this.definitions,
      memory: this.definedWorkspaces,
      fileAccess: this.fileAccess,
      write: (state) => this.workspaceSaves.write(state),
      rekeyed: (state) => emit({ type: 'workspaces', state }),
      initialFolder: () => this.initialFolder(),
    });
    this.definitions = createWorkspaceDefinitions({
      directory: dataPath,
      home: this.home,
      memory: this.definedWorkspaces,
      found: this.foundWorkspaces,
      rootChecks: this.definitionRootChecks,
      settings: this.settings,
      access,
      emit: (catalog) => emit({ type: 'workspace-definitions', catalog }),
    });
    this.declaredCommands = new DeclaredCommands({
      facts: this.folderFacts,
      roots: () => this.definitions.snapshot().definitions.map((item) => item.root),
      dataPath,
      home: this.home,
      access: (file) => this.fileAccess.historyScope(file),
    });
    const confirmations = new ExecutionConfirmations(dataPath, (...args) =>
      this.confirmExecution(...args),
    );
    this.terminals = new Terminals(
      options.terminalWorker,
      () => this.settings.snapshot().settings,
      (owner, event) => {
        this.activity.terminal(event);
        this.records.send(owner, { type: 'terminal', event });
      },
      access,
      (profile) => confirmations.requireTerminal(profile),
    );
    this.definitionCommands = new DefinitionCommands({
      lookup: definitionCommandLookup({
        window: (owner) => this.records.savedWorkspace(owner),
        definition: (key) => this.definitions.entry(key),
        defaultProfile: () => this.settings.snapshot().settings.terminals.profileID,
      }),
      terminals: this.terminals,
      confirmations,
      isAgentDriven: (owner) => this.dispatches.isAgentDriven(owner),
      ownsWorkspace: (owner, workspaceID) => this.records.ownsWorkspace(owner, workspaceID),
      window: (owner) => this.records.window(owner),
    });
    this.declaredStarts = new DeclaredStarts({
      declared: this.declaredCommands,
      terminals: this.terminals,
      confirmations,
      isPerson: (owner) =>
        this.records.hasRole(owner, 'viewer') && !this.dispatches.isAgentDriven(owner),
      pane: (owner, request) => declaredStartPane(this.records.savedWorkspace(owner), request),
      window: (owner) => this.records.window(owner),
    });
    this.gitActions = new GitActions({
      direct: !process.mas,
      access,
      validateTarget: (owner, target) => validateGitTarget(target, this.records.target(owner)),
      launch: (program, owner) => this.terminals.startGit(program, owner),
    });
    this.externalTerminals = new ExternalTerminals(
      path.join(dataPath, 'terminal-launches'),
      () => this.settings.snapshot().settings,
      options.applications,
      undefined,
      access,
      {
        profile: (profile) => confirmations.requireTerminal(profile),
        tmux: (executable, socket, env) => confirmations.requireTmux(executable, socket, env),
        application: (application) => confirmations.requireTerminalApplication(application),
      },
    );
    // launchers an earlier session wrote that Terminal never ran
    void this.externalTerminals.sweep(dataPath).catch(() => {});
    this.receipts = new CommandReceipts(dataPath, (id) => emit({ type: 'receipt-changed', id }));
    this.executions = new Executions(
      () => this.settings.snapshot().settings,
      (task, owner) => {
        if (task.command)
          void this.receipts.record(task).catch((error) => this.diagnoseFailure(error));
        if (owner === undefined) emit({ type: 'execution', task });
        else this.records.send(owner, { type: 'execution', task });
        this.agentRequests?.execution(task);
      },
      access,
      (action) => confirmations.require(action),
      (profile) => confirmations.requireTerminal(profile),
      (owner, target) => validateManualTarget(target, this.records.target(owner), this.home),
      this.terminals.runCommand,
    );
    this.credentials = new Credentials(
      dataPath,
      keychainCipher.encrypt,
      keychainCipher.decrypt,
      (provider) => askToSendSavedKey(this.records.focusedWindow() ?? this.records.front, provider),
    );
    this.modelPermissions = new ModelPermissions(
      dataPath,
      () => this.settings.snapshot().settings.providers,
    );
    this.providers = new Providers(this.credentials, fetch, this.modelPermissions);
    this.files = new FileServices(
      dataPath,
      options.worker,
      options.ocr,
      (status) => emit({ type: 'index', status }),
      (task) => emit({ type: 'folder-size', task }),
      { backend: process.mas ? 'thread' : options.fileBackend, access },
    );
    const changed = (changes: FileChange[]) => {
      emit({ type: 'file-changes', changes });
      void this.settings.remapFolders(changes).catch(() => this.settings.announce());
      void this.lenses.remap(changes).catch(() => {});
      for (const change of changes) {
        void this.files.update(change.source, true).catch(() => {});
        void this.files.update(change.destination).catch(() => {});
        // only what changed: every batch cleared every thumbnail, and stopped those being made
        // elsewhere; the cache keys already carry each file's identity and date
        void this.thumbnails.clear(change.source);
        void this.thumbnails.clear(change.destination);
        this.appIcons.forget(change.source);
        this.appIcons.forget(change.destination);
      }
    };
    const fallbackTrash = guardTestTrash((file: string) => shell.trashItem(file));
    this.transforms = new Transforms(
      imageTools.processors,
      access,
      imageTools.transform,
      imageTools.inspect,
      {
        imaging: imageTools.layout,
        decoders: {
          image: assetPath('viewer-image-preview'),
          raw: assetPath(`viewer-raw-v3-darwin-${process.arch}`, 'viewer-raw'),
        },
      },
      (check, plan, sources) => this.fabrication.prepareHandoff(check, plan, sources),
      (plan, sources) => this.fabrication.authorizeCorrection(plan, sources),
    );
    this.fabrication = new FabricationChecks({
      dataPath,
      operate: (request) => this.operations.start(request),
      operations: () => this.operations.all(),
      matchesOutput: (id, file) => this.operations.matchesOutput(id, file),
      extract: (file, signal) => this.files.extract(file, signal),
      settings: () => this.settings.snapshot().settings,
      access,
      permission: (provider) => this.modelPermissions.get(provider),
      generate: (...args) => this.providers.generate(...args),
      // SAM runs on the reading model's provider, under the same `images` approval: Meta's, or
      // a local server that names the SAM model it answers
      segmenter: (provider) => {
        const preset = providerPresets[provider.kind];
        return providerSegmentation(provider)
          ? samSegmenter(
              (picture, prompt, signal) =>
                this.providers.segment(provider, picture, prompt, signal),
              preset.family ?? provider.name,
            )
          : undefined;
      },
      // a check's step goes to the window running it, as speech's events do
      progress: (owner, progress) => this.records.send(owner, { type: 'fabrication', progress }),
      encodePhoto: (bytes, signal) => imageTools.transform(bytes, photoPlan, signal),
      // HEIC and other photos the image processor cannot read, through the preview helper
      renderPhoto: async (file, signal) => {
        const lease = await previews.images.read(file, 'image', signal, checkLimits.photoSide);
        try {
          return Buffer.from(lease.value.data);
        } finally {
          lease.release();
        }
      },
    });
    this.optimizationReviews = new OptimizationReviews(
      path.join(dataPath, 'optimization-candidates'),
      this.transforms,
      this.resources,
      access,
      (request) => this.operations.start(request),
      (file) =>
        process.platform === 'darwin'
          ? macFiles().trash(file, fileCoordination.purpose())
          : fallbackTrash(file),
      (message, fields) => options.diagnose?.(message, fields),
    );
    const officePDF = officePDFCopy(assetPath(officeRuntimeName));
    this.operations = new Operations(
      (file, expected) =>
        process.platform === 'darwin'
          ? macFiles().trash(file, fileCoordination.purpose(), expected)
          : fallbackTrash(file),
      (job) => {
        emit({ type: 'job', job });
        this.optimizationReviews.jobChanged(job);
        this.agentRequests?.operation(job);
      },
      (progress) => emit({ type: 'job-progress', progress }),
      changed,
      access,
      dataPath,
      (receipt, work) => this.fileAccess.withReceipt(receipt, work),
      (message) => emit({ type: 'service-error', service: 'operations', message }),
      new ProtectedPaths(this.home),
      {
        convert: (conversion, sources, output, signal) => {
          if (conversion === 'office-pdf') return officePDF(sources[0]!, output, signal);
          if (
            conversion === 'pdf' ||
            sources.some((source) => /\.(?:bmp|heic|heif)$/i.test(source))
          )
            return nativeImageConverter.convert(conversion, sources, output, signal);
          const plan = rotatedCopyPlan(conversion, output);
          return this.transforms.execute(plan, sources, output, signal, () => {}).then(() => {});
        },
      },
      this.optimizationReviews,
      // The Mac App Store build makes none: whether its sandbox lets hdiutil write an image is
      // unchecked (docs/research/disks.md).
      process.platform === 'darwin' && !process.mas ? hdiutilDiskImages() : unavailableDiskImages,
      // a hidden test run must never show a password prompt on the person's screen
      process.platform !== 'darwin' || process.mas
        ? unavailableAdministratorCopy
        : options.qaRuntime
          ? declinedAdministratorCopy
          : macAdministratorCopy(),
    );
    if (process.platform === 'darwin' && !process.mas)
      this.cameras = new Cameras({
        launch: cameraHelper(
          sampleHome && options.cameraHelper ? options.cameraHelper : assetPath('viewer-cameras'),
        ),
        access,
        operations: this.operations,
        trash: (file) => macFiles().trash(file, fileCoordination.purpose()),
        emit: (owner, event) => this.records.sendReady(owner, { type: 'camera', event }),
      });
    // a window that still answers and is the person's, not an agent's at this moment
    const isPersonWindow = (owner: number) =>
      this.records.isLive(owner, 'viewer') && !this.dispatches.isAgentDriven(owner);
    if (remoteFeatureEnabled(process))
      this.servers = new ServerServices({
        dataPath,
        worker: worker('remote-worker.cjs'),
        askpass: assetPath('viewer-askpass'),
        webdavMount:
          sampleHome && options.remoteWebDAV
            ? options.remoteWebDAV
            : assetPath('viewer-webdav-mount'),
        backend: options.fileBackend,
        sshExecutable: sampleHome ? options.remoteSSH : undefined,
        prompt: nativeRemotePrompt((owner) =>
          this.dispatches.isAgentDriven(owner) || this.records.get(owner)?.stopped
            ? undefined
            : this.records.window(owner),
        ),
        operations: this.operations,
        terminals: this.terminals,
        thumbnails: this.thumbnails,
        pasteboard: this.pasteboard,
        exclusions: () => this.settings.snapshot().settings.search.exclusions,
        allowed: isPersonWindow,
        send: (owner, event) => this.records.send(owner, event),
        emit,
      });
    this.mediaDocuments = new MediaDocuments(
      dataPath,
      this.transforms,
      this.operations,
      this.resources,
      access,
      async (owner, media) =>
        chooseRememberedFiles(
          this.fileAccess,
          this.records.requireWindow(owner),
          {
            title: media === 'audio' ? tr('Choose audio') : tr('Add media'),
            filters: [
              {
                name: 'Media',
                extensions:
                  media === 'audio'
                    ? ['mp3', 'wav', 'm4a', 'flac', 'ogg', 'aif', 'aiff', 'caf', 'mp4', 'mov']
                    : ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'mp3', 'wav', 'm4a', 'flac'],
              },
            ],
          },
          { count: 16, message: 'Choose at most 16 media files.' },
        ),
    );
    this.texts = new TextFiles(this.operations, access);
    this.buffers = new TextBuffers(dataPath, async (reviewed) => {
      if (process.platform === 'darwin')
        await macFiles().trash(reviewed.path, fileCoordination.purpose(), reviewed);
      else await fallbackTrash(reviewed.path);
    });
    this.notes = new Notes(
      dataPath,
      (id, revision) => emit({ type: 'note-changed', id, revision }),
      fallbackTrash,
    );
    this.lenses = new Lenses(dataPath, access, {
      home: this.home,
      trash: async (file) => this.operations.start({ kind: 'trash', sources: [file] }),
      trashOwn: (file) =>
        process.platform === 'darwin'
          ? macFiles()
              .trash(file, fileCoordination.purpose())
              .then(() => {})
          : fallbackTrash(file),
      changed: (folder) => emit({ type: 'lens-changed', folder }),
    });
    this.operationPlans = new OperationPlans(dataPath, this.operations, this.checkpoints, access);
    this.actions = new ActionPlanner(dataPath, {
      access,
      recipes: () => this.settings.snapshot().settings.recipes,
      providers: () => this.settings.snapshot().settings.providers,
      extract: (file, signal) => this.files.extract(file, signal),
      generate: (...args) => this.providers.generate(...args),
      operations: this.operations,
      rename: (input, signal) =>
        boundedRename(worker('rename-worker.cjs'), input, signal, options.fileBackend),
      snapshot: async (title, sources, signal) =>
        (await this.checkpoints.create(title, sources, signal)).id,
      emit: (plan) => emit({ type: 'action', plan }),
      changed,
    });
    this.workflows = new Workflows(dataPath, {
      access,
      files: this.files,
      comparisons: this.comparisons,
      plans: this.operationPlans,
      operations: this.operations,
      actions: this.actions,
      authorizeRun: async (run) => {
        await this.watchRules.authorize(run);
        if (run.context.actor === 'agent') await this.agents.authorizeWorkflow(run);
      },
      recipeForRun: (run, id) => this.watchRules.recipeForRun(run, id),
    });
    this.watchRules = new WatchRules(dataPath, {
      access,
      workflows: this.workflows,
      recipes: () => this.settings.snapshot().settings.recipes,
      changed: (rule) => emit({ type: 'watch-rule', rule }),
    });
    this.relationships = new Relationships(dataPath, {
      access,
      operations: async () => {
        await this.operations.load();
        return this.operations.observedLinks();
      },
      recipes: () => this.actions.all(),
      workflows: async () => {
        const runs = await this.workflows.request({ kind: 'list' });
        return Array.isArray(runs) ? runs : [];
      },
    });
    const speech = createDesktopSpeech({
      dataPath,
      records: this.records,
      dispatches: this.dispatches,
      fileAccess: this.fileAccess,
      transforms: this.transforms,
      cipher: keychainCipher,
      reviewDownload: (owner, file) =>
        this.reviewPrivateTrash(owner, 'unfinished speech download', file),
      emit,
    });
    this.speechModels = speech.models;
    this.speech = speech.speech;
    this.microphone = new MicrophoneAccess({
      records: this.records,
      speech: this.speech,
      allowedURL,
    });
    const taskWorkflows = (authorize: (file: string) => Promise<unknown>, person = false) =>
      new AgentTaskWorkflows({
        available: () => !process.mas,
        requireWorkspaceScope: !person,
        authorize,
        workspaceState: (owner) =>
          person && owner !== undefined
            ? this.records.get(owner)?.workspaceCatalog
            : this.records.workspaceCatalog,
        window: (workspaceID, fallbackOwner) => {
          const owner =
            this.workspaceSessions.owner(workspaceID) ??
            fallbackOwner ??
            this.records.front?.webContents.id;
          const record = owner === undefined ? undefined : this.records.get(owner);
          return record?.role === 'viewer' && !record.window.isDestroyed()
            ? { id: record.window.webContents.id, originID: record.originID }
            : undefined;
        },
        note: async (directory) => {
          const result = await this.notes.request({ kind: 'create', format: 'note', directory });
          if (result.kind !== 'document') throw new Error('The task note could not be created.');
          return result.document;
        },
        flush: (owner) => this.saves.saveForTask(owner),
        present: (bundle, owner) => this.dispatches.send(owner, { type: 'agent-task', bundle }),
        profile: () => this.settings.snapshot().settings.terminals.profileID,
      });
    this.agentTaskWorkflows = taskWorkflows((file) => this.agents.authorize(file));
    const authorizePersonTask = async (file: string) => {
      await this.fileAccess.require([file]);
      return file;
    };
    this.personTaskWorkflows = taskWorkflows(authorizePersonTask, true);
    this.taskRequests = new TaskRequests({
      tasks: this.personTaskWorkflows,
      authorize: authorizePersonTask,
      person: (owner) => {
        const record = this.records.get(owner);
        if (
          !record ||
          record.role !== 'viewer' ||
          record.window.isDestroyed() ||
          !record.workspaceID ||
          !record.workspaceCatalog ||
          this.dispatches.isAgentDriven(owner)
        )
          return;
        return {
          originID: record.originID,
          workspaceID: record.workspaceID,
          state: record.workspaceCatalog,
        };
      },
      confirm: (setup, owner) => askToCreateTask(this.records.window(owner), setup),
    });
    const audit = new ProposalAudit({
      audit: (...record) => this.agents.clients.audit(...record),
      diagnose: (detail, fields) => this.options.diagnose?.(detail, fields),
    });
    this.agentRequests = new AgentRequests(
      dataPath,
      this.settings,
      (proposal) => {
        emit({ type: 'agent-proposal', proposal });
        audit.record(proposal);
      },
      async (command, target, contents) => {
        const resolved = agentCommandID(command, this.settings.snapshot().settings.customActions);
        if (resolved === 'trash') {
          return {
            operationID: this.operations.trashAfterAgentReview(
              target.selection,
              contents ?? new Map(),
            ),
          };
        }
        await this.dispatches.command(resolved, target);
      },
      { read: (id) => this.terminals.agentRead(id) },
      async (request, target) => {
        await this.agents.authorizeNavigation(request, target);
        await this.dispatches.command('workspace-navigation', target, request);
      },
      {
        actor: () => this.chats?.actor() ?? this.agents.clients.actor(),
        actorName: () => (this.chats?.actor() ? 'Chat' : this.agents.clients.nameOf()),
        check: (proposal) =>
          proposal.clientID?.startsWith('chat:')
            ? this.chats.authorizeProposal(proposal)
            : this.agents.authorizeProposal(proposal),
        run: (clientID, work) =>
          clientID.startsWith('chat:')
            ? this.chats.context.run(clientID, work)
            : this.agents.clients.context.run(clientID, work),
        cancelExecution: (id) => this.executions.cancel(id),
        cancelOperation: (id) => this.operations.cancel(id),
        cancelSpeech: (id) => this.speechModels.cancel(id),
        cancelTaskWorkflow: (id) => this.agentTaskWorkflows.cancel(id),
        operation: (id) => this.operations.all().find((job) => job.id === id),
      },
      (proposal) =>
        confirmAgentProposal(
          proposal.taskSetup
            ? this.windowForWorkspace(proposal.taskSetup.workspaceID)
            : proposal.target
              ? this.windowForWorkspace(proposal.target.workspaceID)
              : this.records.front,
          proposal,
        ),
      async (proposal) => ({
        operationID: this.operations.start(
          {
            kind: 'convert',
            sources: proposal.target!.selection.map((file) => file.path),
            destination: proposal.transform!.destination,
            name: proposal.transform!.name,
            transform: proposal.transform!.plan,
            expectedSources: proposal.target!.selection.map((file) => ({
              path: file.path,
              version: sourceVersion(file),
            })),
          },
          'agent',
        ),
      }),
      (setup, operationID) => this.speechModels.request(setup, operationID),
      (setup, progress) => this.agentTaskWorkflows.execute(setup, progress),
    );
    this.agentWork = new AgentCoordinator(dataPath, {
      access,
      currentSession: async (owner, version) => {
        try {
          const result = await this.agentSessions.request({ kind: 'read', id: version.id }, owner);
          return (
            result.kind === 'session' &&
            result.session.id === version.id &&
            result.session.sequence === version.sequence &&
            result.session.updated === version.updated
          );
        } catch {
          return false;
        }
      },
      adapters: async () => [
        ...(await modelWorkers(
          () => this.settings.snapshot().settings.providers,
          this.modelPermissions,
          this.providers,
        )),
        ...(sampleHome ? [] : await harnessWorkers()),
      ],
      person: isPersonWindow,
      confirm: (owner, detail) => askToSendWork(this.records.requireWindow(owner), detail),
      changed: (id) => {
        emit({ type: 'agent-work', id, active: this.agentWork.activeCount });
        if (id !== 'preferences') emit({ type: 'agent-session', id });
      },
      progress: (run) => this.agentNotices.work(run),
      failure: () =>
        emit({
          type: 'service-error',
          service: 'models',
          message:
            'Viewer could not save the latest agent results. Copy the results before quitting.',
        }),
    });
    this.observation = new ObservationService({
      person: isPersonWindow,
      plane: (owner, rect) =>
        capturePlane(this.records.requireWindow(owner), rect, !!options.qaRuntime),
      windows: async () => {
        if (options.qaRuntime)
          throw new Error('External windows are unavailable during automated tests.');
        return visibleWindows();
      },
      capture: captureWindow,
      confirm: (owner, title, detail, action) =>
        confirmNatively(this.records.requireWindow(owner), title, detail, action),
      prepare: (owner, settings, detail, signal) =>
        this.agentWork.prepareWatch(owner, settings, detail, signal),
      changed: (owner, watch) => this.records.sendReady(owner, { type: 'observation', watch }),
    });
    this.agentSessions = new AgentSessions(
      dataPath,
      (id) => emit({ type: 'agent-session', id }),
      process.mas
        ? undefined
        : new ProjectHistory(homedir(), async (owner, source) => {
            const record = this.records.get(owner);
            const valid = () => this.records.get(owner) === record && isPersonWindow(owner);
            if (!record || !valid()) return false;
            return (await askToShowHistory(record.window, source)) && valid();
          }),
      this.agentWork,
      (session, previous) => this.agentNotices.reported(session, previous),
    );
    // An automated run keeps Settings as it ships, and shows, says and reads nothing. The App
    // Store edition cannot read another client's conversations, and its spoken line is not
    // qualified there.
    const quiet = !!options.qaRuntime;
    const notify = process.platform === 'darwin' && (quiet || notificationsSupported());
    this.agentNotices = new AgentNotices(
      dataPath,
      {
        settings: () => {
          const snapshot = this.settings.snapshot();
          return snapshot.config?.fallback === 'defaults'
            ? undefined
            : snapshot.settings.notifications;
        },
        person: (owner) =>
          this.records.isLive(owner, 'settings') && !this.dispatches.isAgentDriven(owner),
        confirm: (owner, source) =>
          askToWatchConversations(this.records.requireWindow(owner), source),
        ...(notify ? { show: quiet ? () => {} : showNotification } : {}),
        ...(notify && !process.mas
          ? { speak: quiet ? () => {} : (line: string) => this.spokenLines.say(line) }
          : {}),
        recording: () => this.speech.recording,
        open: (notice) => {
          const front = this.records.front;
          const target = front && !front.isDestroyed() ? front : this.records.readyWindows()[0];
          if (!target || target.isDestroyed()) return;
          if (target.isMinimized()) target.restore();
          target.show();
          target.focus();
          sendEvent(target.webContents, {
            type: 'agent-notice-opened',
            directory: notice.directory,
            runs: !!notice.work,
          });
        },
        changed: () => emit({ type: 'agent-notices' }),
      },
      process.mas
        ? undefined
        : quiet
          ? { home: this.home, watch: () => ({ close() {} }) }
          : { home: homedir() },
    );
    this.agents = new AgentBroker(
      dataPath,
      () => this.settings.snapshot().settings,
      () => this.records.context,
      this.files,
      this.actions,
      {
        catalog: () => this.records.commandCatalog,
        requests: this.agentRequests,
        config: this.settings,
        probeMedia: (file, signal) => this.transforms.probe(file, signal),
        access,
        workspaceState: async () => this.records.workspaceCatalog,
        authorizeTask: (setup) => this.agentTaskWorkflows.authorize(setup),
        version: app.getVersion(),
        // nothing is requested while config.jsonc and its last valid copy cannot be read
        agentAccess: new AgentAccess(dataPath, () => {
          const snapshot = this.settings.snapshot();
          return snapshot.config?.fallback === 'defaults'
            ? undefined
            : { ...snapshot.settings.agents, revision: snapshot.revision };
        }),
        sessions: this.agentSessions,
        services: new AgentServiceTools({
          git: this.git,
          workflows: this.workflows,
          speech: this.speechModels,
          proposals: this.agentRequests,
          tasks: this.agentTaskWorkflows,
          settings: () => this.settings.snapshot().settings,
          generate: (...args) => this.providers.generate(...args),
        }),
        relationships: async (file, content) => {
          const result = await this.relationships.request({ kind: 'read', file, content });
          if (!result || !('relations' in result))
            throw new Error('Viewer couldn’t read this file’s relationships. Try again.');
          return result;
        },
      },
    );
    this.agentAccess = new AgentAccessChanges({
      broker: this.agents,
      settings: this.settings,
      window: (owner) => this.records.window(owner),
      chooseFolder: (owner) => this.chooseFolder(owner, undefined, true),
    });
    this.watchers = new Watchers(emit);
    this.canvases = new Canvases(dataPath, {
      disabled: (conversationID) => this.chats.cancelTurn(conversationID),
      observe: true,
      action: (owner, event) => this.records.send(owner, { type: 'canvas-action', event }),
      libraries: () => canvasLibraries,
      changed: (owner, document) => this.records.send(owner, { type: 'canvas', document }),
    });
    this.reconstructions = new Reconstructions(dataPath, {
      canvases: this.canvases,
      configured: async () => {
        await this.credentials.load();
        return this.credentials.ids().includes(reconstructionCredentialID);
      },
      secret: () => this.credentials.get(reconstructionCredentialID),
      prepare: (bytes, signal) =>
        preparePhoto(
          'Photo',
          bytes,
          (input, stop) => imageTools.transform(input, photoPlan, stop),
          undefined,
          signal,
        ),
      segment: (id, picture, prompt, signal) => {
        const provider = this.settings.snapshot().settings.providers.find((item) => item.id === id);
        if (!provider || !providerSegmentation(provider))
          throw new Error('Choose a model with SAM segmentation in Settings → Models.');
        return this.providers.segment(provider, picture, prompt, signal);
      },
      confirm: (owner, job) => askToGenerateModel(this.records.window(owner), job.prompt),
    });
    this.chats = new Chats(dataPath, {
      canvases: this.canvases,
      settings: () => this.settings.snapshot().settings,
      access,
      inspect: (file, signal) => this.files.inspect(file, true, false, signal),
      generate: (...args) => this.providers.generate(...args),
      permit: (provider, signal, work, level = 'excerpts') =>
        this.modelPermissions.run(provider, level, signal, work, 'user'),
      command: (id, target, title) => this.agentRequests.command(id, target, title),
      configuration: (patches, target) => this.agentRequests.configuration(patches, target),
      rename: async (title, intents) => {
        const result = await this.operationPlans.request({ kind: 'prepare', title, intents });
        if (Array.isArray(result)) throw new Error('The change review could not be prepared.');
        return result;
      },
      valid: (owner, target) => {
        const record = this.records.get(owner);
        const space = record?.workspaceCatalog?.workspaces.find(
          (space) => space.id === target.workspaceID,
        );
        const pane = space?.panes.find((pane) => pane.id === target.paneID);
        return (
          this.workspaceSessions.owner(target.workspaceID) === owner &&
          !!record &&
          (!target.originID || record.originID === target.originID) &&
          !record.window.isDestroyed() &&
          !!pane &&
          (!target.panePath || pane.path === target.panePath)
        );
      },
      changed: (owner, document) => {
        this.activity.chat(document);
        this.records.send(owner, { type: 'chat', document });
      },
      aliases: () =>
        namedLines(this.settings.snapshot().settings.customActions, this.sessionKeys.aliases),
    });
    this.search = new Search(
      (batch) => emit({ type: 'search', batch }),
      undefined,
      undefined,
      (file) => this.fileAccess.require([file]),
      () => [...this.settings.snapshot().settings.search.exclusions, dataPath],
      () => this.settings.snapshot().settings.search.includeIgnored ?? false,
      folderTags,
    );
    this.index = new IndexConfiguration({
      settings: this.settings,
      search: this.search,
      files: this.files,
      diagnose: (detail, fields) => this.options.diagnose?.(detail, fields),
      emit,
    });
    this.storage = new Storage(path.join(dataPath, 'viewer-state-v1.json'));
    this.saves = new WindowSaves({
      records: this.records,
      stores: {
        storage: this.storage,
        settings: this.settings,
        buffers: this.buffers,
        notes: this.notes,
        chats: this.chats,
        fabrication: this.fabrication,
      },
    });
    this.workspaceSaves = new WorkspaceSaves({
      sessions: this.workspaceSessions,
      storage: this.storage,
      settings: this.settings,
      records: this.records,
      folders: this.folders,
      chats: this.chats,
      activity: this.activity,
      declaredCommands: this.declaredCommands,
      foundWorkspaces: this.foundWorkspaces,
      definitions: this.definitions,
      settingsChanged: () => this.options.settingsChanged?.(),
      diagnoseFailure: (error) => this.diagnoseFailure(error),
      emit: (event, except) => this.emit(event, except),
    });
    this.startup = new WorkspaceStartup({
      home: this.home,
      sampleHome,
      release: options.release,
      license: options.license,
      serversAvailable: !!this.servers,
      storage: this.storage,
      settings: this.settings,
      definitions: this.definitions,
      credentials: this.credentials,
      fileAccess: this.fileAccess,
      sessions: this.workspaceSessions,
      records: this.records,
      dispatches: this.dispatches,
      saves: this.workspaceSaves,
      folders: this.folders,
      index: this.index,
      files: this.files,
      actions: this.actions,
      watchRules: this.watchRules,
      agentAccess: this.agentAccess,
      initialFolder: () => this.initialFolder(),
      settingsChanged: () => this.options.settingsChanged?.(),
      diagnoseFailure: (error) => this.diagnoseFailure(error),
    });
    this.backups = new PersonalBackups(dataPath, {
      flush: async (scope) => {
        await this.saves.saveForBackup(scope);
        // a backup also copies the command receipts
        await Promise.all([
          this.saves.saveStores(scope),
          this.receipts.flush(),
          this.canvases.flush(),
        ]);
      },
      state: async () => (await this.storage.load()).state,
      settings: async (refresh) => ({
        ...(refresh ? await this.settings.reload() : this.settings.snapshot()),
        credentials: this.credentials.ids(),
      }),
      registerCheck: (document) => this.fabrication.registerRestored(document),
      textVersion: async (file) => {
        const result = await this.texts.open(file);
        return result.editable ? result.document.version : undefined;
      },
      imported: () => this.receipts.refreshDocuments(),
      apply: async (patches, revision) => ({
        ...(await this.settings.patch(patches, revision)),
        credentials: this.credentials.ids(),
      }),
      choose: async (owner, kind) => {
        if (kind === 'folder') return this.chooseFolder(owner);
        const window = this.records.window(owner);
        if (!window || window.isDestroyed()) throw new Error('The backup window closed.');
        const file =
          kind === 'export'
            ? await saveOnce(
                this.fileAccess,
                window,
                {
                  title: tr('Save personal backup'),
                  defaultPath: 'Viewer-' + localDateStamp() + '.viewer-backup.json',
                },
                'backup',
              )
            : await openOnce(this.fileAccess, window, {
                title: tr('Open personal backup'),
                filters: [{ name: tr('Viewer backup'), extensions: ['json'] }],
              });
        return file ?? null;
      },
    });
    this.lifetime = new WindowLifetime({
      records: this.records,
      dispatches: this.dispatches,
      flushes: this.saves.requests,
      services: {
        servers: this.servers,
        cameras: this.cameras,
        observation: this.observation,
        agentWork: this.agentWork,
        speech: this.speech,
        fabrication: this.fabrication,
        backups: this.backups,
        browsers: this.browsers,
        mediaDocuments: this.mediaDocuments,
        optimizationReviews: this.optimizationReviews,
        chats: this.chats,
        canvases: this.canvases,
        gitActions: this.gitActions,
        worktrees: this.worktrees,
        agentTaskWorkflows: this.agentTaskWorkflows,
        taskRequests: this.taskRequests,
        personTaskWorkflows: this.personTaskWorkflows,
        gitReviews: this.gitReviews,
        terminals: this.terminals,
        executions: this.executions,
        watchers: this.watchers,
        comparisonSources: this.comparisonSources,
        webPreviews: this.webPreviews,
        checksums: this.checksums,
        downloads: this.downloads,
        previews: {
          stopOwner: (owner) => {
            for (const id of this.resources.stopOwner(owner)) this.gitResources.delete(id);
          },
        },
      },
      workspaceClosed: (owner) => {
        if (this.options.quitting?.()) return;
        this.definitions.clearRootSearch(owner);
        void this.workspaceSaves.windowClosed(owner).catch((error) => this.diagnoseFailure(error));
      },
      lastWorkspaceClosed: () => void this.resources.clear(),
      diagnoseFailure: (error) => this.diagnoseFailure(error),
    });
    this.gate = new RequestGate({
      records: this.records,
      dispatches: this.dispatches,
      activity: this.activity,
      allowedURL,
      handlers: () => this.createHandlers(),
      publicText: (text) => this.servers?.cache.withoutPaths(text) ?? text,
    });
    ipcMain.handle('viewer:request', this.gate.request.bind(this.gate));
  }

  /** The folder history is checked: the windows learn its spellings, and finding can start. */
  private historyPrepared(folderAliases: Record<string, string>, checkedFolders: string[]): void {
    this.foundWorkspaces.start();
    const state = this.workspaceSessions.snapshot();
    if (!state) return;
    const history = this.workspaceSessions.folderHistory();
    this.emit({
      type: 'workspaces',
      state,
      folderAliases,
      checkedFolders,
      folderHistoryRevision: history.revision,
      folderClearRevision: history.clearRevision,
      folderClearID: history.clearID,
    });
  }
  private confirmExecution(
    summary: { title: string; detail: string },
    ...definitionWindow: DefinitionApprovalParent
  ): Promise<boolean> {
    const parent = definitionWindow.length ? definitionWindow[0] : this.records.front;
    if (definitionWindow.length && (!parent || parent.isDestroyed())) return Promise.resolve(false);
    return confirmNatively(parent, summary.title, summary.detail, tr('Run'));
  }
  windowStopped(window: BrowserWindow, stop: RendererStop): void {
    this.lifetime.stopped(window, stop);
  }
  windowResumed(window: BrowserWindow): void {
    this.lifetime.resumed(window);
  }
  private reviewPrivateTrash(
    ...review: [
      owner: number,
      item: 'command receipt' | 'unfinished speech download',
      file: ReviewedFile,
    ]
  ): Promise<boolean> {
    const { records, dispatches } = this;
    const trash = (file: ReviewedFile) => this.operations.trashReviewedFile(file);
    return reviewPrivateTrash({ records, dispatches, trash }, ...review);
  }
  /**
   * Stops everything that holds work, handles or watchers under `root`, before its access is
   * revoked or its volume ejected. One list serves both, so neither can miss a service.
   */
  private async quiesceRoot(root: string): Promise<void> {
    this.mediaDocuments.invalidate(root);
    this.taskRequests.close();
    await settleAll([
      fileCoordination.quiesce(root),
      this.resources.quiesce(root),
      this.webPreviews.quiesce(root),
      this.transforms.quiesce(root),
      this.optimizationReviews.invalidate(root),
      this.thumbnails.quiesce(root),
      this.watchers.revoke(root),
      this.comparisonSources.revoke(root),
      this.watchRules.revoke(root),
      this.search.quiesce(),
      this.actions.quiesce(root),
      this.operations.quiesce(root),
      this.executions.quiesce(root),
      this.gitActions.quiesce(root),
      this.worktrees.quiesce(root),
      this.agentTaskWorkflows.quiesce(),
      this.personTaskWorkflows.quiesce(),
      this.gitReviews.quiesce(root),
      this.terminals.quiesce(root),
      this.externalTerminals.quiesce(),
    ]);
  }
  private async chooseFolder(
    senderID: number,
    defaultPath?: string,
    native = false,
  ): Promise<string | null> {
    const folder = await chooseRemembered(
      this.fileAccess,
      this.records.requireWindow(senderID),
      { properties: ['openDirectory'], defaultPath },
      true,
      native,
    );
    if (!folder) return null;
    await this.fileAccess.require([folder]);
    // Granting a configured index root can unblock its watcher/indexer.
    void this.index.refresh();
    this.emit({ type: 'folder-changed', path: folder });
    return folder;
  }
  /** The file operations Quit would cancel. */
  pendingOperations(): number {
    return this.operations.pendingCount();
  }
  /** Resolves once no file operation is left. */
  operationsDrained(): Promise<void> {
    return this.operations.drained();
  }
  attach(window: BrowserWindow, role: WindowRole, workspaceID?: string): void {
    attachWindowDialogs(
      window,
      new WindowDialogs({
        home: this.home,
        access: (paths) => this.fileAccess.require(paths),
        publish: (prompt) => {
          if (!window.isDestroyed()) sendEvent(window.webContents, { type: 'dialog', prompt });
        },
        places: async () => {
          const saved = (await this.storage.load()).state;
          return dialogPlaces(personLocations(this.home, this.sampleHome), saved);
        },
      }),
    );
    this.lifetime.attach(window, role, workspaceID);
  }

  openIn(sender: number, paths: string[]): void {
    this.records.openIn(sender, paths);
  }
  launchIn(sender: number, request: LaunchRequest): void {
    this.records.launchIn(sender, request);
  }
  windowForWorkspace(id: string): BrowserWindow | undefined {
    return this.records.forWorkspace(id);
  }
  /** Sends a menu command to `target`, or to the front workspace window when no window has focus. */
  sendCommand(command: string, target?: BrowserWindow): void {
    this.records.sendCommand(command, target);
  }
  /** Sends an event to every window that takes it, except the window `except`. */
  emit(event: DesktopEvent, except?: number): void {
    if (event.type === 'file-changes') {
      this.workspaceSessions.remapFolderHistory(event.changes);
      // undefined while the constructor runs: a service can report before all of them exist
      void this.foundWorkspaces?.remap(event.changes).catch(() => {});
      void this.definitions?.remapOffers(event.changes).catch(() => {});
      this.folders.remap(event.changes);
      event = { ...event, folderHistoryRevision: this.workspaceSessions.folderHistoryRevision };
    }
    if (event.type === 'job') this.activity.job(event.job);
    if (event.type === 'service-error') this.options.serviceError?.(event.service, event.message);
    this.records.broadcast(
      event,
      (id, role) =>
        id !== except &&
        (!serverEvent(event) || !this.dispatches.isAgentDriven(id)) &&
        (role === 'viewer' || settingsEvents.includes(event.type)),
    );
  }
  open(paths: string[]): void {
    this.records.open(paths);
  }
  /** Work held only in memory, in one window or in every open one. */
  unsavedWork(window?: BrowserWindow): readonly UnsavedWork[] {
    return this.saves.unsavedWork(window);
  }
  flushSettings(window: BrowserWindow): Promise<void> {
    return this.saves.saveSettingsWindow(window);
  }
  flushWindow(window: BrowserWindow): Promise<void> {
    return this.saves.saveWindow(window);
  }
  flush(): Promise<void> {
    return this.saves.saveAll();
  }
  dispose(): Promise<void> {
    return (this.disposal ??= this.disposeServices());
  }
  private async disposeServices(): Promise<void> {
    const { shutdown } = this;
    try {
      await shutdown.step(() => this.observation.close());
      await shutdown.step(() => this.agentWork.close());
      await shutdown.step(() => this.servers?.folders.close());
      await shutdown.step(() => this.servers?.search.close());
      await shutdown.step(() => this.servers?.folderSizes.close());
      await shutdown.step(() => this.servers?.mounts.close());
      await shutdown.step(() => this.cameras?.close());
      await shutdown.step(() => this.servers?.connections.close());
      await shutdown.step(() => this.chats.close());
      await shutdown.step(() => this.reconstructions.close());
      await shutdown.step(() => this.canvases.flush());
      await shutdown.step(() => this.agentSessions.flush());
      await shutdown.step(() => this.agentNotices.close());
      await shutdown.step(() => this.spokenLines.close());
      await shutdown.step(() => this.gitActions.close());
      await shutdown.step(() => this.gitReviews.close());
      await shutdown.step(() => this.git.close());
      await shutdown.step(() => this.worktrees.close());
      await shutdown.step(() => this.agentTaskWorkflows.close());
      await shutdown.step(() => this.taskRequests.close());
      await shutdown.step(() => this.personTaskWorkflows.close());
      await shutdown.step(() => this.trash.close());
      if (process.platform === 'darwin') await shutdown.step(() => macFiles().dismissFilePanels());
      await shutdown.step(() => this.settings.close());
      await shutdown.step(() => this.definitions.close());
      await shutdown.step(() => this.foundWorkspaces.close());
      await shutdown.step(() => this.definedWorkspaces.close());
      await shutdown.step(() => this.resources.clear());
      // the previews let go of their copies: what is left is unlinked within the Quit budget
      await shutdown.step(() => this.servers?.cache.close());
      await shutdown.step(() => this.comparisons.close());
      await shutdown.step(() => this.comparisonSources.close());
      await shutdown.step(() => this.duplicates.close());
      await shutdown.step(() => this.watchRules.close());
      // Agent cancellation lists workflows and proposals. Keep their owners available
      // until the transport and any queued configuration change have stopped.
      await shutdown.step(() => this.agentAccess.close());
      await shutdown.step(() => this.workflows.close());
      await shutdown.step(() => this.folders.cancel());
      // Cancel the read-only worker before waiting for planners that may be
      // awaiting extraction. File mutations still drain through their journal.
      await shutdown.together([
        () => this.terminals.close(),
        () => this.externalTerminals.close(),
        () => this.files.close(),
        () => this.folders.close(),
        () => this.definitionRootChecks.close(),
        () => this.folderFacts.close(),
        () => this.declaredCommands.close(),
        () => this.actions.close(),
        () => this.watchers.close(),
        () => this.operations.close(),
        () => this.buffers.close(),
        () => this.notes.close(),
        () => this.modelPermissions.close(),
        () => this.speechModels.close(),
        () => this.speech.close(),
        () => this.fabrication.close(),
        () => this.search.close(),
        () => this.executions.close(),
        () => this.resources.close(),
        () => this.appIcons.close(),
        () => this.webPreviews.close(),
        () => this.browsers.closeAll(),
        () => {
          this.mediaDocuments.invalidate();
          return this.transforms.quiesce();
        },
        () => this.optimizationReviews.invalidate(),
        () => this.thumbnails.close(),
        () => this.information.close(),
        async () => this.checksums.release(),
        () => this.downloads.close(),
        () => this.projects.flush(),
        () => this.tours.flush(),
        () => this.lenses.close(),
        () => this.checkpoints.close(),
        () => this.operationPlans.close(),
        () => this.relationships.close(),
        () => fileCoordination.quiesce(),
      ]);
      await shutdown.step(() => this.receipts.flush());
      await shutdown.step(() => this.fileAccess.close());
      await shutdown.step(() => this.journal.close());
    } finally {
      this.dispatches.close();
      ipcMain.removeHandler('viewer:request');
    }
    shutdown.finish();
  }
  /** One handler per IPC method; the `ApiHandlers` type makes a missing one a compile error. */
  private createHandlers(): ApiHandlers {
    const windowOf = (owner: number) => this.records.window(owner);
    const requireWindow = (owner: number) => this.records.requireWindow(owner);
    const isSettings = (owner: number) => this.records.hasRole(owner, 'settings');
    const isAgent = (owner: number) => this.dispatches.isAgentDriven(owner);
    const emit = (event: DesktopEvent) => this.emit(event);
    const remoteCaller = (owner: number) => {
      const record = this.records.get(owner);
      return record && !record.stopped && !record.window.isDestroyed()
        ? { owner, role: record.role, agentDriven: isAgent(owner) }
        : undefined;
    };
    /** News of a server file's preview, for the person's window that shows it. */
    const sendPreviewNews = (owner: number, event: DesktopEvent) => {
      if (this.records.hasRole(owner, 'viewer') && !isAgent(owner)) this.records.send(owner, event);
    };
    return {
      ...createRemoteHandlers({ remote: this.servers?.connections, caller: remoteCaller }),
      ...createRemoteTrashHandlers({
        trash: this.servers?.trash,
        folders: this.servers?.folders,
        operations: this.servers ? this.operations : undefined,
        caller: remoteCaller,
      }),
      ...createRemoteOperationHandlers({
        operations: this.servers ? this.operations : undefined,
        caller: remoteCaller,
      }),
      ...createRemoteInformationHandlers({ folders: this.servers?.folders, caller: remoteCaller }),
      ...createRemoteSearchHandlers({ search: this.servers?.search, caller: remoteCaller }),
      ...createCameraHandlers({ cameras: this.cameras, isAgent }),
      ...createRemoteMountHandlers({ mounts: this.servers?.mounts, caller: remoteCaller }),
      ...createRemoteClipboardHandlers({
        clipboard: this.servers?.clipboard,
        drags: this.servers?.drags,
        operations: this.servers ? this.operations : undefined,
        pasteboard: this.pasteboard,
        caller: remoteCaller,
      }),
      dialog: ([request], owner) => {
        const dialogs = windowDialogs(requireWindow(owner), false);
        if (!dialogs)
          throw new Error(
            'That window has closed, so its dialog can’t open. Try again from an open window.',
          );
        return dialogs.request(request);
      },
      ...createLicenseHandlers({ license: this.options?.license, isSettings }),
      ...createDefinitionHandlers({
        learningEnabled: () => {
          const settings = this.settings.snapshot().settings.browsing;
          return settings.rememberLayouts && settings.findWorkspaces;
        },
        definitions: this.definitions,
        memory: this.definedWorkspaces,
        sessions: this.workspaceSessions,
        isAgent,
        window: windowOf,
        fileAccess: this.fileAccess,
      }),
      ...createWindowHandlers({
        host: this.options,
        shellCommand: this.shellCommand,
        sessions: this.workspaceSessions,
        flushes: this.saves.requests,
        window: windowOf,
        isSettings,
        assignWorkspace: (owner, workspaceID) => this.records.assignWorkspace(owner, workspaceID),
        createWorkspace: () => this.createWorkspace(),
      }),
      ...createSettingHandlers({
        settings: this.settings,
        credentials: this.credentials,
        backups: this.backups,
        fileAccess: this.fileAccess,
        window: windowOf,
        isSettings,
        markSettingsReady: (owner) => this.records.setSettingsReady(owner, true),
      }),
      ...createCommandLineHandlers({
        settings: this.settings,
        credentials: this.credentials,
        providers: this.providers,
        sessionKeys: () => this.sessionKeys,
        setSessionKeys: (keys) => {
          this.sessionKeys = keys;
        },
        emit,
      }),
      ...createModelHandlers({
        settings: this.settings,
        credentials: this.credentials,
        providers: this.providers,
        modelPermissions: this.modelPermissions,
        fileAccess: this.fileAccess,
        window: windowOf,
        emit,
      }),
      ...createFileHandlers({
        fileAccess: this.fileAccess,
        files: this.files,
        information: this.information,
        checksums: this.checksums,
        downloads: this.downloads,
        watchers: this.watchers,
        ownerAlive: (owner) => this.records.isOpen(owner),
        remote: { service: this.servers?.folders, caller: remoteCaller },
        remoteSizes: { service: this.servers?.folderSizes, caller: remoteCaller },
      }),
      ...createNetworkSharingHandlers({
        available: networkSharingAvailable,
        sharing: this.networkSharing,
        isAgent,
        fileAccess: this.fileAccess,
        openSettings: () =>
          openSharingSettings(Number(process.getSystemVersion().split('.')[0]), (url) =>
            shell.openExternal(url),
          ),
      }),
      ...createApplicationHandlers({
        applications: this.applications,
        icons: this.appIcons,
        fileViewer: this.fileViewer,
        fileAccess: this.fileAccess,
        requireWindow,
      }),
      ...createCodeHandlers({
        codes: this.codes,
        resources: this.resources,
        operations: this.operations,
        isAgent,
      }),
      ...createPasteboardHandlers({
        pasteboard: this.pasteboard,
        operations: this.operations,
        isAgent,
        recorded: (request, id) => this.fabrication.rememberOperation(request, id),
        fileAccess: this.fileAccess,
        window: windowOf,
      }),
      ...createAccessHandlers({
        fileAccess: this.fileAccess,
        selections: this.nativeSelections,
        resources: this.resources,
        files: this.files,
        operations: this.operations,
        trash: this.trash,
        requireWindow,
        quiesceRoot: (root) => this.quiesceRoot(root),
        refreshIndex: () => this.index.refresh(),
        emit,
        isAgent,
      }),
      ...createSearchHandlers({
        files: this.files,
        search: this.search,
        fileAccess: this.fileAccess,
        rebuildIndex: () => this.index.rebuild(),
      }),
      ...createResourceHandlers({
        isAgent,
        remote: { service: this.servers?.files, caller: remoteCaller },
        remoteThumbnails: { service: this.servers?.thumbnails, caller: remoteCaller },
        remoteEnded: (owner, resource, code) =>
          sendPreviewNews(owner, { type: 'remote-preview-ended', resource, code }),
        remoteProgress: (owner, progress) =>
          sendPreviewNews(owner, { type: 'remote-preview-progress', ...progress }),
        resources: this.resources,
        thumbnails: this.thumbnails,
        webPreviews: this.webPreviews,
        files: this.files,
        fileAccess: this.fileAccess,
        forgetGitResource: (id) => {
          this.gitResources.delete(id);
        },
        warmOffice: () => warmOffice(assetPath(officeRuntimeName)),
      }),
      ...createMediaHandlers({
        browsers: this.browsers,
        documents: this.mediaDocuments,
        optimization: this.optimizationReviews,
        transforms: this.transforms,
        resources: this.resources,
        fileAccess: this.fileAccess,
        window: windowOf,
      }),
      ...createWebHandlers({
        activity: this.activity,
        previews: this.webPreviews,
        resources: this.resources,
        files: this.files,
        openURL: (url) => shell.openExternal(url),
        copyURL: (url) => this.pasteboard.copyText([url]),
      }),
      ...createEditingHandlers({
        home: this.home,
        resources: this.resources,
        fileAccess: this.fileAccess,
        texts: this.texts,
        buffers: this.buffers,
        rememberedBuffers: async () => {
          await this.definedWorkspaces.load();
          return this.definedWorkspaces.bufferIDs();
        },
        window: windowOf,
        unsaved: this.saves.unsaved,
        emit,
      }),
      ...createNoteHandlers({
        notes: this.notes,
        receipts: this.receipts,
        reviewReceipt: (owner, file) => this.reviewPrivateTrash(owner, 'command receipt', file),
        flushes: this.saves.requests,
        readyWindows: () => this.records.readyWindows(),
        isAgent,
        emit,
      }),
      ...createJournalHandlers({
        store: this.journal,
        allowHuman: (owner) => {
          if (isAgent(owner)) throw new Error('Journal access is available only to the person.');
        },
        chooseExport: async (owner) => {
          const window = windowOf(owner);
          if (!window || window.isDestroyed()) throw new Error('The export window closed.');
          return saveOnce(this.fileAccess, window, {
            title: tr('Export Journal'),
            message: tr('Choose a new name. Journal exports keep existing files.'),
            defaultPath: `viewer-journal-${localDateStamp()}.json`,
            filters: [{ name: tr('Journal JSON'), extensions: ['json'] }],
          });
        },
        confirmClear: (owner, file) => askToClearJournal(windowOf(owner), file),
        trash: (reviewed) => this.operations.trashReviewedFile(reviewed),
      }),
      ...createOperationHandlers({
        drafts: this.transforms.drafts,
        operations: this.operations,
        passwords: this.operations.archivePasswords,
        archives: new SevenZip(),
        access: (files) => this.fileAccess.require(files),
        recorded: (request, id) => this.fabrication.rememberOperation(request, id),
        plans: this.operationPlans,
        checkpoints: this.checkpoints,
        isAgent,
        confirmCheckpointRemoval: (owner) => askToRemoveCheckpoint(windowOf(owner)),
      }),
      ...createActionHandlers({ actions: this.actions }),
      ...createComparisonHandlers({
        comparisons: this.comparisons,
        sourceWatches: this.comparisonSources,
        duplicates: this.duplicates,
      }),
      ...createGitHandlers({
        reader: this.git,
        worktrees: this.worktrees,
        reviews: this.gitReviews,
        actions: this.gitActions,
        resources: this.resources,
        activity: this.activity,
        window: (owner) => this.records.target(owner),
        isAgent,
        retainResource: (id) => {
          this.gitResources.add(id);
        },
      }),
      ...createAutomationHandlers({
        lenses: this.lenses,
        projects: this.projects,
        tours: this.tours,
        workflows: this.workflows,
        watchRules: this.watchRules,
        relationships: this.relationships,
        fileAccess: this.fileAccess,
        requireWindow,
      }),
      ...createRemoteTerminalHandlers({ terminals: this.servers?.terminals, caller: remoteCaller }),
      ...createTerminalHandlers({
        home: this.home,
        terminals: this.terminals,
        definitionCommands: this.definitionCommands,
        declaredCommands: this.declaredCommands,
        declaredStarts: this.declaredStarts,
        external: this.externalTerminals,
        executions: this.executions,
        gitActions: this.gitActions,
        activity: this.activity,
        fileAccess: this.fileAccess,
        settings: this.settings,
        isAgent,
        gitWindow: (owner) => this.records.target(owner),
        isViewer: (owner) => this.records.hasRole(owner, 'viewer'),
        isSettings,
        originID: (owner) => this.records.get(owner)?.originID,
        openSettings: (focus) => this.options.openSettings(focus),
      }),
      ...createAgentHandlers({
        observation: this.observation,
        work: this.agentWork,
        sessions: this.agentSessions,
        notices: this.agentNotices,
        requests: this.agentRequests,
        broker: this.agents,
        isAgent,
        changeAccess: (request, owner) => this.agentAccess.change(request, owner),
      }),
      ...createCanvasHandlers({
        canvases: this.canvases,
        reconstructions: this.reconstructions,
        credentials: this.credentials,
        settings: this.settings,
        files: this.files,
        webPreviews: this.webPreviews,
        fileAccess: this.fileAccess,
        dataPath: this.dataPath,
        window: windowOf,
        chooseFolder: (owner, defaultPath) => this.chooseFolder(owner, defaultPath),
        emit,
      }),
      speech: ([request], owner) => this.speech.request(request, owner),
      fabrication: ([request], owner) => this.fabrication.request(request, owner),
      createTask: ([input], owner) => this.taskRequests.create(input, owner),
      chooseFolder: (args, senderID) => this.chooseFolder(senderID, args[0], args[1]),
      chat: ([request], sender) => {
        const work = () => this.chats.request(request, sender, this.records.get(sender)?.catalog);
        return request.kind === 'send' ? this.activity.send(request.id, work) : work();
      },
      bootstrap: (_args, sender) => this.startup.bootstrap(sender),
      folderHistory: () => this.workspaceSessions.folderHistory(),
      folderCheck: ([path]) => this.folders.check(path),
      save: ([input, visitSave], sender) => this.workspaceSaves.save(input, sender, visitSave),
      commandsPublish: ([target, commands, workspaces, planeOwners], sender) =>
        this.records.publish(sender, {
          target,
          commands: commands.filter((command) => !humanDefinitionCommand(command.id)),
          workspaces,
          planeOwners,
        }),
      contextPublish: ([context], sender) =>
        this.records.publishContext(sender, { ...context, actor: 'user' }),
      agentCommandResult: ([id, error], sender) => this.dispatches.acknowledge(id, sender, error),
    };
  }
}

/** Local calendar YYYY-MM-DD for default export filenames in the person's time zone. */
export function localDateStamp(date = new Date()): string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

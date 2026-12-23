import { tr } from '@/domain/language/text';
import type { UnsavedWork } from '@/domain/editing/unsaved-work';
import { readerProblemFields } from '@/domain/previews/reader-problem';
import { ZodError } from 'zod';
import type { IpcMainInvokeEvent } from 'electron';
import { createTaskLabel } from '@/domain/agents/review';
import { asAgent } from './operations/actor';
import { AsyncLocalStorage } from 'node:async_hooks';
import { realpath } from 'node:fs/promises';
import { RemoteConnections, remoteConnectionRoot } from './remote/connections';
import { RemoteFolders } from './remote/folders';
import { RemoteFiles } from './remote/files';
import { RemoteCache, cacheFolderName } from './remote/cache';
import { RemoteThumbnails, serverThumbnailPlan } from './remote/thumbnails';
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
import { ServerTrash } from './remote/server-trash';
import { RemoteFolderSizes } from './remote/folder-sizes';
import { RemoteSearch } from './remote/search';
import { helperMounter, WebDAVMounts } from './remote/webdav';
import { createRemoteMountHandlers } from './ipc/webdav-handlers';
import { cameraHelper, Cameras } from './cameras/cameras';
import { createCameraHandlers } from './ipc/camera-handlers';
import { createRemoteClipboardHandlers } from './ipc/remote-clipboard-handlers';
import { ServerClipboard } from './remote/server-clipboard';
import { ServerDrags } from './remote/server-drags';
import { RemoteExecutor } from './operations/remote-executor';
import type { DiagnosticErrorFields } from '@/domain/diagnostics/failure';
import { diagnosticFailure } from '@/domain/diagnostics/failure';
import { BackgroundFolderHistory } from './files/folder-history';
import { createFolderHistoryChecks } from './windows/folder-history-checks';
import { FolderFacts } from './workspaces/folder-facts';
import { FoundWorkspaces } from './workspaces/found-workspaces';
import { withDefinitionOrigins } from '@/domain/workspaces/catalog';
import { foundRecentAge } from '@/domain/workspaces/found/candidates';
import { foundVolumeRoots } from '@/domain/workspaces/found/roots';
import {
  declinedAdministratorCopy,
  macAdministratorCopy,
  unavailableAdministratorCopy,
} from './operations/administrator-copy';
import { hdiutilDiskImages, unavailableDiskImages } from './operations/disk-images';
import { DeclaredCommands } from './terminals/declared-commands';
import { DeclaredStarts, declaredStartPane } from './terminals/declared-starts';
import type { FolderHistoryChecks } from './windows/folder-history-checks';
import { containsPath } from './files/containment';
import { Reconstructions } from './canvases/reconstruction';
import { reconstructionCredentialID } from '@/domain/canvases/reconstruction';
import { modelCanvasHTML } from './canvases/model-app';
import { validateReconstructedGLB } from './canvases/glb';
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
  watchSharingVolumes,
  openSharingSettings,
} from './files/network-sharing';
import { createMediaHandlers } from './ipc/media-handlers';
import { createNoteHandlers } from './ipc/note-handlers';
import { SevenZip } from './operations/seven-zip';
import { createOperationHandlers } from './ipc/operation-handlers';
import { createPasteboardHandlers } from './ipc/pasteboard-handlers';
import { createCodeHandlers } from './ipc/code-handlers';
import { Codes } from './barcodes/codes';
import { unavailableCodeDetector, visionCodeDetector } from './barcodes/detector';
import { createResourceHandlers } from './ipc/resource-handlers';
import { Ghostscript } from './previews/postscript-renderer';
import { createSearchHandlers } from './ipc/search-handlers';
import { createSettingHandlers } from './ipc/setting-handlers';
import { createTerminalHandlers } from './ipc/terminal-handlers';
import { RemoteTerminals } from './remote/terminals';
import { requestActions } from './ipc/request-actions';
import { createWindowHandlers } from './ipc/window-handlers';
import { createDefinitionHandlers } from './ipc/definition-handlers';
import { DefinitionCommands } from './workspaces/definition-commands';
import { definitionCommandLookup } from './workspaces/definition-command-lookup';
import type { WorkspaceDefinitionsPorts } from './workspaces/definitions';
import { WorkspaceDefinitions } from './workspaces/definitions';
import { DefinedWorkspaces } from './workspaces/defined-workspaces';
import { createLicenseHandlers } from './ipc/license-handlers';
import type { License } from './license/license';
import type { FolderVisitReply, FolderVisitSave } from '@/domain/files/folder-visit-changes';
import { PersonalBackups } from './persistence/backup';
import { sendEvent } from './ipc/events';
import { assetPath, processorFolder } from './native/assets';
import { settleAll } from '@/domain/settle';
import { performanceMeter } from './diagnostics/performance';
import { WebPreviews } from './previews/web/service';
import { BrowserPlanes } from './browser/browser-planes';
import { Transforms } from './transforms/transforms';
import { OptimizationReviews } from './transforms/optimization-reviews';
import {
  imageProcess,
  imageInspectionProcess,
  layoutImageProcess,
  svgPreviewProcess,
} from './transforms/image-process';
import { MediaDocuments } from './transforms/media-documents';
import { namedLines } from '@/domain/command-line/prompt';
import { emptySessionKeys, type SessionKeys } from '@/domain/preferences/session-keys';
import type { FileChange } from '@/domain/files/changes';
import { AgentRequests } from './agents/agent-requests';
import { agentCommandID, humanDefinitionCommand } from '@/domain/agents/safety';
import type { CapturedTarget } from '@/domain/automation/actions';
import type { InstalledRelease } from '@/domain/updates/feed';
import type {
  AgentNavigation,
  AgentWorkspaceSnapshot,
  CommandDescriptor,
} from '@/domain/agents/requests';
import { Executions } from './actions/executions';
import { validateManualTarget } from './actions/manual-target';
import { CommandReceipts } from './actions/receipts';
import { ExecutionConfirmations } from './actions/execution-confirmations';
import { ProtectedPaths } from './files/protected-paths';
import { Terminals } from './terminals/terminals';
import { ExternalTerminals } from './terminals/terminal-launch';
import {
  app,
  clipboard,
  nativeTheme,
  safeStorage,
  ipcMain,
  shell,
  systemPreferences,
  type BrowserWindow,
} from 'electron';
import type { AgentProposal } from '@/domain/agents/requests';
import { isFinalProposalStatus } from '@/domain/agents/requests';
import { FileServices } from './files/file-services';
import { Applications } from './native/applications';
import { FileViewer } from './native/file-viewer';
import { InvalidConfigurationFile, SettingsService } from './preferences/settings';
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
import { Duplicates } from './comparison/duplicates';
import { OperationPlans } from './operations/operation-plans';
import { sourceVersion } from '@/domain/files/inspection';
import { sharedClientID, type AgentAccessRequest } from '@/domain/agents/clients';
import { newPlaneFolder, type ActionContext, type ApplicationSettings } from '@/domain/services';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { ApiMethod, ApiResult, Bootstrap, DesktopEvent, SavedState } from '@/domain/contracts';
import { absolute } from './files/filesystem';
import { folderTags } from './files/folder-tags';
import { nativeImageConverter } from './native/native-image-convert';
import { rotatedCopyPlan } from './operations/image-convert';
import { imageDecoder } from './native/quick-look-render';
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
import { historyNames } from '@/domain/agents/sessions';
import { Resources } from './previews/resources';
import { DerivedPreviews, rawDecoder } from './previews/derived';
import { officeDecoder, officePDFCopy, warmOffice } from './previews/office-renderer';
import { officeRuntimeName } from './previews/office-runtime-manifest';
import { videoDecoder } from './previews/video-rendition';
import { Search } from './search/search';
import { Storage } from './persistence/storage';
import { Watchers } from './files/watchers';
import { Trash } from './operations/trash';
import { defaultSidebarLocations } from './files/sidebar-locations';
import type { DesktopPlatform } from '@/domain/files/trash';
import { FileAccess } from './files/file-access';
import { NativeSelections } from './native/native-selections';
import { Pasteboard } from './native/pasteboard';
import type { ReviewedFile } from './native/reviewed-file';
import { formatBytes } from '@/domain/files/entries';
import { confirmAgentProposal, confirmNatively } from './native/native-confirmation';
import { chooseRemembered, chooseRememberedFiles, openOnce, saveOnce } from './native/dialogs';
import { attachWindowDialogs, windowDialogs, WindowDialogs } from './native/window-dialogs';
import type { DialogPlace } from '@/domain/dialogs';
import { canvasResultName } from '@/domain/canvases/results';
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
import { methodWindows, schemas, settingsEvents, type ApiHandlers } from './ipc/schemas';
import { errorMessage } from '@/domain/errors';
import { GitReader } from './comparison/git';
import { GitWorktrees } from './comparison/worktrees';
import { GitActions } from './comparison/git-actions';
import { validateGitTarget, type GitTargetWindow } from './comparison/git-target';
import { mergeChanged, WorkspaceSessions } from './windows/workspace-sessions';
import { ShellCommand } from './windows/shell-command';
import { SpeechModels } from './speech/models';
import { Speech } from './speech/service';
import { SpeechRuntime } from './speech/runtime';
import { SpeechProviders } from './speech/providers';
import { AgentTaskWorkflows } from './agents/task-workflow';
import { TaskRequests } from './workspaces/task-requests';
import { taskWorkflowReviewDetail } from '@/domain/agents/task-workflow';
import { speechRuntimeName } from './speech/runtime-manifest';
import { liveInputEnabled } from './speech/live-input-switch';
import { RecordingTranscripts } from './speech/recording-transcripts';
import type { SpeechLiveEvent } from '@/domain/speech/live';
import { AgentServiceTools } from './agents/service-tools';
import type { HotkeyStatus } from './windows/hotkey-window';
import type { LaunchRequest } from '@/domain/workspaces/launch';
import { Chats } from './chat/service';
import { planLegacyProfileRestoration } from './preferences/profile-migration';
import { resolveWindowPreferences } from '@/domain/preferences/presentation/resolver';
import { modelEndpoint } from '@/domain/models/permissions';
import { WindowFlushRequests } from './windows/flush-requests';
import type { RendererStop } from './windows/window-health';
import { journalFolder } from './journal/location';
import { JournalStore } from './journal/store';
import { JournalActivity } from './journal/activity';
import { realHome } from './native/home';

type WindowRole = 'viewer' | 'settings';
type DefinitionApprovalParent = [] | [BrowserWindow | undefined];

/** One renderer window, and what it has told the desktop. */
interface WindowRecord {
  window: BrowserWindow;
  originID: string;
  role: WindowRole;
  workspaceID?: string;
  ready?: boolean;
  /** Its renderer crashed or stopped answering: it saves nothing more until it answers again. */
  stopped?: boolean;
  paths: string[];
  launches: LaunchRequest[];
  catalog?: { target: CapturedTarget; commands: CommandDescriptor[] };
  workspaceCatalog?: AgentWorkspaceSnapshot;
  planeOwners?: Record<string, string>;
  context?: ActionContext;
}

/** Saved keys are encrypted with the operating system's keychain. */
const encryptSecret = (value: string) => safeStorage.encryptStringAsync(value);
/** News of a server or of a folder on one, which an agent-driven window never hears. */
const serverEvent = (event: DesktopEvent): boolean =>
  event.type === 'remote' ||
  event.type === 'remote-preview-ended' ||
  event.type === 'remote-preview-progress' ||
  ((event.type === 'folder-changed' || event.type === 'watch-error') &&
    hasRemoteLocationScheme(event.path));
const decryptSecret = async (value: Buffer) => (await safeStorage.decryptStringAsync(value)).result;

export class Desktop {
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
  readonly workspaceSessions = new WorkspaceSessions();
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
  private commandCatalog?: { target: CapturedTarget; commands: CommandDescriptor[] };
  private workspaceCatalog?: AgentWorkspaceSnapshot;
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
  readonly browsers = new BrowserPlanes((owner) => this.windows.get(owner)?.window);
  readonly remote?: RemoteConnections;
  /** Server folders for the file views; present with `remote`. */
  readonly remoteFolders?: RemoteFolders;
  readonly remoteFiles?: RemoteFiles;
  /** Copies of server files on this Mac, for the readers that need a file. */
  readonly remoteCache?: RemoteCache;
  /** Thumbnails of server pictures; present with `remote`. */
  readonly remoteThumbnails?: RemoteThumbnails;
  readonly remoteTrash?: ServerTrash;
  /** Searches for names under server folders, for the person's windows; present with `remote`. */
  readonly remoteSearch?: RemoteSearch;
  readonly remoteFolderSizes?: RemoteFolderSizes;
  /** Terminals on servers, which `terminals` runs; present with `remote`. */
  readonly remoteTerminals?: RemoteTerminals;
  /** WebDAV mounts for Connect to Server, for the person's windows; present with `remote`. */
  readonly remoteMounts?: WebDAVMounts;
  private readonly cameras?: Cameras;
  /** Items the person copied on a server, for a paste in any window of theirs; with `remote`. */
  readonly remoteClipboard?: ServerClipboard;
  /** The drag of server items going on, held under its token; present with `remote`. */
  readonly remoteDrags?: ServerDrags;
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
  private ready = false;
  private windows = new Map<number, WindowRecord>();
  private window?: BrowserWindow;
  private bootstrapped = false;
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
  private context?: ActionContext;
  private indexConfiguration = '';
  private openPaths: string[] = [];
  private agentCommands = new Map<
    string,
    { finish(error?: string): void; owner: number; command: string }
  >();
  /** Desktop-issued agent dispatch IDs retained per window so late echoed calls cannot elevate. */
  private issuedDispatches = new Map<string, number>();
  private requestDispatch = new AsyncLocalStorage<{ owner: number; dispatchID: string }>();
  private agentsEnabled?: boolean;
  private agentsConfiguration: Promise<void> = Promise.resolve();
  private readonly flushes = new WindowFlushRequests();
  private flushing?: Promise<void>;
  private disposal?: Promise<void>;
  /** What closing still waits for, by its code: a Quit that takes long names it in the log. */
  readonly closing = new Set<string>();
  /** Saved state read early for the window's settings, handed to the first bootstrap unread again:
   * reading it moves a damaged file aside, and a second read would lose that notice. */
  private storedEarly?: ReturnType<Storage['load']>;
  private settingsPrepared?: Promise<void>;
  private folderHistoryPrepared = new BackgroundFolderHistory();
  private folderChecks: FolderHistoryChecks;
  private definitionRootChecks: FolderHistoryChecks;
  private folderFacts: FolderFacts;
  /** Settings loaded as bootstrap loads them (seeded from saved state on a first configuration), so
   * the window is made with its backdrop (backdrop.ts). */
  prepareSettings(): Promise<void> {
    return (this.settingsPrepared ??= (async () => {
      this.storedEarly = this.storage.load();
      const stored = await this.storedEarly;
      await this.settings.load(stored.state || undefined);
      await this.definitions.load();
      if (stored.state) {
        const snapshot = this.settings.snapshot();
        const restoration = planLegacyProfileRestoration(stored.state, snapshot);
        try {
          if (restoration.patches.length)
            await this.settings.patch(restoration.patches, snapshot.revision, 'workspace');
          stored.state = restoration.state;
        } catch (error) {
          restoration.warnings.push(
            'Viewer couldn’t save the restored profile preferences, so the earlier ones stay. Set them again in Settings.',
          );
          this.diagnoseFailure(error);
        }
        if (restoration.warnings.length)
          stored.recovery = [stored.recovery, ...restoration.warnings].filter(Boolean).join('\n');
      }
      this.workspaceSessions.seed(stored.state);
    })());
  }
  private diagnoseFailure(error: unknown): void {
    const failure = diagnosticFailure(error);
    // a reader of a server file's copy failed: where the copy is stays out of the log
    const cache = this.remoteCache;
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
    return this.windows.get(window.webContents.id)?.workspaceID;
  }
  speechMicrophoneAllowed(owner: number): boolean {
    const window = this.windows.get(owner)?.window;
    return (
      !!window &&
      !window.isDestroyed() &&
      this.allowedURL(window.webContents.getURL()) &&
      this.speech.allowsMicrophone(owner)
    );
  }
  speechMicrophoneEnumerationAllowed(owner: number): boolean {
    const window = this.windows.get(owner)?.window;
    return (
      !!window &&
      !window.isDestroyed() &&
      this.allowedURL(window.webContents.getURL()) &&
      this.speech.allowsMicrophoneEnumeration(owner)
    );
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
      owner: (owner) =>
        this.gitWindow(owner)?.alive ? this.gitWindow(owner)?.originID : undefined,
      access: (paths) => this.fileAccess.require(paths),
      validate: (owner, target) =>
        validateGitTarget(target, this.gitWindow(owner), undefined, ['folder', 'git-changes']),
      changed: (root) => {
        this.git.invalidate();
        this.emit({ type: 'folder-changed', path: root });
      },
    });
    this.worktrees = new GitWorktrees({
      available: () => !process.mas,
      access: (paths) => this.fileAccess.require(paths),
      validateTarget: (owner, target) => validateGitTarget(target, this.gitWindow(owner)),
      owner: (owner) => {
        const record = this.windows.get(owner);
        return record?.role === 'viewer' && !record.window.isDestroyed()
          ? record.originID
          : undefined;
      },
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
    this.folderChecks = createFolderHistoryChecks(
      path.join(path.dirname(options.worker), 'folder-history-worker.cjs'),
      this.fileAccess,
    );
    this.definitionRootChecks = createFolderHistoryChecks(
      path.join(path.dirname(options.worker), 'folder-history-worker.cjs'),
      this.fileAccess,
    );
    this.folderFacts = new FolderFacts(
      path.join(path.dirname(options.worker), 'folder-facts-worker.cjs'),
      {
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
      },
    );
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
      (file) =>
        confirmNatively(
          [...this.windows.values()].find((item) => item.role === 'settings')?.window,
          tr('Uninstall the viewer shell command?'),
          tr(
            'Move this exact script to the Trash:\n{file}\n\nNo folder or shell startup file is changed.',
            { file },
          ),
          tr('Move to Trash'),
        ),
      !process.mas && process.platform === 'darwin',
    );
    this.projects = new Projects(access);
    this.tours = new Tours(access);
    this.comparisons = new Comparisons(access);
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
    const raw = rawDecoder(assetPath(`viewer-raw-v3-darwin-${process.arch}`, 'viewer-raw'));
    const video = videoDecoder(assetPath(processorFolder));
    const derived = new DerivedPreviews(access, (source, mode, signal) =>
      mode === 'video' ? video(source, mode, signal) : raw(source, mode, signal),
    );
    const images = new DerivedPreviews(
      access,
      imageDecoder(
        assetPath('viewer-image-preview'),
        assetPath(processorFolder, 'ffmpeg'),
        (bytes, size, signal) =>
          svgPreviewProcess(
            path.join(path.dirname(options.worker), 'image-worker.cjs'),
            assetPath(processorFolder),
            bytes,
            size,
            signal,
            options.fileBackend,
          ),
      ),
      64 * 1024 * 1024,
      // thumbnails and small renditions: a few helper processes at once
      3,
    );
    this.thumbnails = new Thumbnails(derived, images, (bytes, size, signal) =>
      // a server's picture has no file on this Mac: it is made from its bytes
      imageProcess(
        path.join(path.dirname(options.worker), 'image-worker.cjs'),
        assetPath(processorFolder),
        bytes,
        serverThumbnailPlan(size),
        signal,
        options.fileBackend,
      ),
    );
    this.codes = new Codes({
      detect:
        process.platform === 'darwin'
          ? visionCodeDetector(assetPath('viewer-barcodes'))
          : unavailableCodeDetector,
      // the picture a preview shows, at most 4096 pixels on a side, behind its access check
      picture: async (file, signal) => {
        const lease = await images.read(file, 'image', signal, 4096);
        return { data: lease.value.data, release: lease.release };
      },
    });
    const office = new DerivedPreviews(access, officeDecoder(assetPath(officeRuntimeName)));
    const ghostscript = new Ghostscript({
      store: () => !!process.mas,
      trash: guardTestTrash((file: string) => shell.trashItem(file)),
      diagnose: (detail, fields) => this.options.diagnose?.(detail, fields),
    });
    const postscript = new DerivedPreviews(access, ghostscript.decode);
    this.resources = new Resources(
      access,
      undefined,
      12000,
      derived,
      images,
      office,
      (file, request, signal) => this.files.sqlite(file, request, signal),
      { renderer: ghostscript, cache: postscript },
      (error) => this.diagnoseFailure(error),
    );
    this.webPreviews = new WebPreviews(access, (owner, servers) => {
      const target = this.windows.get(owner)?.window;
      if (target && !target.isDestroyed())
        sendEvent(target.webContents, { type: 'local-servers', servers });
    });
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
          .then(() => this.configureAgents())
          .catch(() =>
            emit({
              type: 'service-error',
              service: 'agents',
              message: 'Agent server could not start. Check Settings → Agents.',
            }),
          );
        void this.reconfigureIndex();
      },
      !!process.mas,
    );
    this.definedWorkspaces = new DefinedWorkspaces(dataPath);
    this.foundWorkspaces = this.createFoundWorkspaces(dataPath);
    this.definitions = this.createWorkspaceDefinitions(dataPath, access, (catalog) =>
      emit({ type: 'workspace-definitions', catalog }),
    );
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
        const window = this.windows.get(owner)?.window;
        if (window && !window.isDestroyed())
          sendEvent(window.webContents, { type: 'terminal', event });
      },
      access,
      (profile) => confirmations.requireTerminal(profile),
    );
    // The workspace a window shows, as the desktop's own saved state has it, for the two
    // services that start a terminal with a command: a plane is found there, not in a request.
    const savedWindow = (owner: number) => {
      const record = this.windows.get(owner);
      if (
        !record ||
        record.role !== 'viewer' ||
        record.window.isDestroyed() ||
        !record.workspaceID ||
        this.workspaceSessions.owner(record.workspaceID) !== owner
      )
        return;
      return {
        workspaceID: record.workspaceID,
        workspaces: this.workspaceSessions.snapshot()?.workspaces ?? [],
      };
    };
    this.definitionCommands = new DefinitionCommands({
      lookup: definitionCommandLookup({
        window: savedWindow,
        definition: (key) => this.definitions.entry(key),
        defaultProfile: () => this.settings.snapshot().settings.terminals.profileID,
      }),
      terminals: this.terminals,
      confirmations,
      isAgentDriven: (owner) => this.isAgentDriven(owner),
      ownsWorkspace: (owner, workspaceID) => {
        const record = this.windows.get(owner);
        return (
          !!record &&
          record.role === 'viewer' &&
          !record.window.isDestroyed() &&
          record.workspaceID === workspaceID &&
          this.workspaceSessions.owner(workspaceID) === owner
        );
      },
      window: (owner) => this.windows.get(owner)?.window,
    });
    this.declaredStarts = new DeclaredStarts({
      declared: this.declaredCommands,
      terminals: this.terminals,
      confirmations,
      isPerson: (owner) => this.windows.get(owner)?.role === 'viewer' && !this.isAgentDriven(owner),
      pane: (owner, request) => declaredStartPane(savedWindow(owner), request),
      window: (owner) => this.windows.get(owner)?.window,
    });
    this.gitActions = new GitActions({
      direct: !process.mas,
      access,
      validateTarget: (owner, target) => validateGitTarget(target, this.gitWindow(owner)),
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
        else {
          const window = this.windows.get(owner)?.window;
          if (window && !window.isDestroyed())
            sendEvent(window.webContents, { type: 'execution', task });
        }
        this.agentRequests?.execution(task);
      },
      access,
      (action) => confirmations.require(action),
      (profile) => confirmations.requireTerminal(profile),
      (owner, target) => validateManualTarget(target, this.gitWindow(owner), this.home),
      this.terminals.runCommand,
    );
    this.credentials = new Credentials(
      dataPath,
      encryptSecret,
      decryptSecret,
      // a key saved before keys were tied to an endpoint is tied only once the person allows it
      (provider) =>
        confirmNatively(
          [...this.windows.values()].find(
            ({ window }) => !window.isDestroyed() && window.isFocused(),
          )?.window ?? this.window,
          tr('Send your saved {name} API key to {modelEndpoint}?', {
            name: provider.name,
            modelEndpoint: modelEndpoint(provider),
          }),
          tr(
            'This key was saved before Viewer tied each key to the address it was entered for. Allow it, and it is sent only to this address from now on; to use it elsewhere, enter it again in Settings → Models.',
          ),
          tr('Allow'),
        ),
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
    const processorRoot = assetPath(processorFolder);
    this.transforms = new Transforms(
      processorRoot,
      access,
      (bytes, plan, signal) =>
        imageProcess(
          path.join(path.dirname(options.worker), 'image-worker.cjs'),
          processorRoot,
          bytes,
          plan,
          signal,
          options.fileBackend,
        ),
      (bytes, signal) =>
        imageInspectionProcess(
          path.join(path.dirname(options.worker), 'image-worker.cjs'),
          processorRoot,
          bytes,
          signal,
          options.fileBackend,
        ),
      {
        imaging: () =>
          layoutImageProcess(
            path.join(path.dirname(options.worker), 'image-worker.cjs'),
            processorRoot,
            options.fileBackend,
          ),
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
      progress: (owner, progress) => {
        const window = this.windows.get(owner)?.window;
        if (window && !window.isDestroyed() && !window.webContents.isDestroyed())
          sendEvent(window.webContents, { type: 'fabrication', progress });
      },
      encodePhoto: (bytes, signal) =>
        imageProcess(
          path.join(path.dirname(options.worker), 'image-worker.cjs'),
          processorRoot,
          bytes,
          photoPlan,
          signal,
          options.fileBackend,
        ),
      // HEIC and other photos the image processor cannot read, through the preview helper
      renderPhoto: async (file, signal) => {
        const lease = await images.read(file, 'image', signal, checkLimits.photoSide);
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
        emit: (owner, event) => {
          const record = this.windows.get(owner);
          if (record?.ready && !record.stopped && !record.window.isDestroyed())
            sendEvent(record.window.webContents, { type: 'camera', event });
        },
      });
    if (remoteFeatureEnabled(process)) {
      const remote = new RemoteConnections({
        dataPath,
        worker: path.join(path.dirname(options.worker), 'remote-worker.cjs'),
        helper: assetPath('viewer-askpass'),
        backend: options.fileBackend,
        sshExecutable: sampleHome ? options.remoteSSH : undefined,
        prompt: nativeRemotePrompt((owner) =>
          this.isAgentDriven(owner) || this.windows.get(owner)?.stopped
            ? undefined
            : this.windows.get(owner)?.window,
        ),
        event: (connections) => {
          this.remoteFolders?.connectionsChanged(connections);
          emit({ type: 'remote', connections });
        },
        quiesce: (id) => this.operations.quiesce(remoteConnectionRoot(id)),
      });
      const folders = new RemoteFolders({ remote, emit });
      remote.addQuiescer(async (id) => folders.quiesce(id));
      this.remote = remote;
      this.remoteFolders = folders;
      // copies of server files for the readers that need one, in a private folder of Viewer's
      const cache = new RemoteCache({
        folder: path.join(dataPath, cacheFolderName),
        remote,
        quarantine: (file) => {
          if (process.platform === 'darwin') macFiles().quarantineAttachment(file);
        },
      });
      this.remoteCache = cache;
      void cache.sweep();
      this.remoteFiles = new RemoteFiles({ remote, cache });
      const files = this.remoteFiles;
      remote.addQuiescer(async (id) => files.quiesce(id));
      remote.addQuiescer((id) => cache.quiesce(id));
      this.remoteThumbnails = new RemoteThumbnails({ remote, thumbnails: this.thumbnails });
      this.remoteTrash = new ServerTrash({ remote });
      // what a window asked of a server goes to that window alone, while it is still the person's
      const allowed = (owner: number) => {
        const record = this.windows.get(owner);
        return (
          !!record &&
          record.role === 'viewer' &&
          !record.stopped &&
          !record.window.isDestroyed() &&
          !this.isAgentDriven(owner)
        );
      };
      const send = (owner: number, event: DesktopEvent) => {
        const window = this.windows.get(owner)?.window;
        if (window && !window.isDestroyed() && !window.webContents.isDestroyed())
          sendEvent(window.webContents, event);
      };
      const search = new RemoteSearch({
        remote,
        send: (owner, batch) => send(owner, { type: 'remote-search', batch }),
        allowed,
        exclusions: () => this.settings.snapshot().settings.search.exclusions,
      });
      remote.addQuiescer((id) => search.quiesce(id));
      this.remoteSearch = search;
      const sizes = new RemoteFolderSizes({
        remote,
        send: (owner, task) => {
          if (allowed(owner)) send(owner, { type: 'folder-size', task });
        },
      });
      remote.addQuiescer((id) => sizes.quiesce(id));
      this.remoteFolderSizes = sizes;
      const serverTerminals = new RemoteTerminals({
        remote,
        terminals: this.terminals,
        sshExecutable: sampleHome ? options.remoteSSH : undefined,
      });
      // Disconnect and Quit end a server's terminals before its master
      remote.addQuiescer((id) => serverTerminals.quiesce(id));
      this.remoteTerminals = serverTerminals;
      this.remoteMounts = new WebDAVMounts({
        mounter: helperMounter(
          sampleHome && options.remoteWebDAV
            ? options.remoteWebDAV
            : assetPath('viewer-webdav-mount'),
        ),
      });
      this.operations.useRemote(
        new RemoteExecutor({
          remote,
          trash: this.remoteTrash,
          changed: (changed) => folders.refresh(changed),
        }),
      );
      this.remoteClipboard = new ServerClipboard({
        writeText: (text) => this.pasteboard.writeText(text),
        version: () => (process.platform === 'darwin' ? macFiles().clipboardVersion() : undefined),
        readText: async () => clipboard.readText(),
        connection: (id) =>
          remote.snapshot().find((snapshot) => snapshot.connection.id === id)?.connection,
      });
      this.remoteDrags = new ServerDrags();
    }
    this.mediaDocuments = new MediaDocuments(
      dataPath,
      this.transforms,
      this.operations,
      this.resources,
      access,
      async (owner, media) =>
        chooseRememberedFiles(
          this.fileAccess,
          this.requireWindow(owner),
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
        boundedRename(
          path.join(path.dirname(options.worker), 'rename-worker.cjs'),
          input,
          signal,
          options.fileBackend,
        ),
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
    const speechRuntime = new SpeechRuntime(assetPath(speechRuntimeName()));
    const speechChanged = () => this.emit({ type: 'speech-changed' });
    this.speechModels = new SpeechModels(
      dataPath,
      undefined,
      undefined,
      () => speechRuntime.status(),
      speechChanged,
    );
    const speechProviders = new SpeechProviders(
      dataPath,
      new Credentials(path.join(dataPath, 'speech-private'), encryptSecret, decryptSecret),
      {
        changed: speechChanged,
        invalidated: (id) => this.speech?.invalidateProvider(id),
        confirm: async (provider) => {
          const window = [...this.windows.values()].find(
            (item) =>
              item.role === 'settings' && !item.window.isDestroyed() && item.window.isFocused(),
          )?.window;
          if (!window) throw new Error('Review audio access in the focused Settings window.');
          return confirmNatively(
            window,
            tr('Allow recordings to {name}?', { name: provider.name }),
            tr(
              'Recordings up to 60 seconds will be sent to {endpoint} using {model}, when you finish recording or release the shortcut. No file names or document contents are attached. Audio access is separate from microphone permission. You can revoke it in Settings → Speech.',
              { endpoint: provider.endpoint, model: provider.model },
            ),
            tr('Allow recordings'),
          );
        },
      },
    );
    this.speech = new Speech(
      dataPath,
      this.speechModels,
      speechRuntime,
      {
        settings: (owner) => this.windows.get(owner)?.role === 'settings',
        human: (owner) => this.windows.has(owner) && !this.isAgentDriven(owner),
        foreground: (owner) => !!this.windows.get(owner)?.window.isFocused(),
        microphone: () =>
          process.platform === 'darwin'
            ? systemPreferences.getMediaAccessStatus('microphone')
            : 'unknown',
        requestMicrophone: async () =>
          process.platform !== 'darwin' || systemPreferences.askForMediaAccess('microphone'),
        trashAttempt: (owner, id, forgetOnly) =>
          this.speechModels.trashAttempt(
            id,
            (file) => this.reviewPrivateTrash(owner, 'unfinished speech download', file),
            forgetOnly,
          ),
        chooseModel: async (owner) => {
          const window = this.windows.get(owner)?.window;
          if (!window) throw new Error('The speech settings window closed.');
          return openOnce(this.fileAccess, window, {
            title: tr('Import a verified Whisper model'),
            filters: [{ name: tr('Whisper model'), extensions: ['bin'] }],
          });
        },
        event: (owner, event) => {
          const window = this.windows.get(owner)?.window;
          if (window && !window.isDestroyed() && !window.webContents.isDestroyed())
            sendEvent(window.webContents, { type: 'speech', event });
        },
        // without the port the service refuses a live transcript: the switch is the desktop's
        ...(liveInputEnabled()
          ? {
              live: (owner: number, event: SpeechLiveEvent) => {
                const window = this.windows.get(owner)?.window;
                if (window && !window.isDestroyed() && !window.webContents.isDestroyed())
                  sendEvent(window.webContents, { type: 'speech-live', event });
              },
            }
          : {}),
        changed: speechChanged,
      },
      speechProviders,
      new RecordingTranscripts(this.speechModels, speechRuntime, {
        access: (file) => this.fileAccess.require([file]),
        probe: (file, signal) => this.transforms.probe(file, signal),
        ffmpeg: assetPath(processorFolder, 'ffmpeg'),
        tell: (owner, event) => {
          const window = this.windows.get(owner)?.window;
          if (window && !window.isDestroyed() && !window.webContents.isDestroyed())
            sendEvent(window.webContents, { type: 'speech-recording', event });
        },
      }),
    );
    const taskWorkflows = (authorize: (file: string) => Promise<unknown>, person = false) =>
      new AgentTaskWorkflows({
        available: () => !process.mas,
        requireWorkspaceScope: !person,
        authorize,
        workspaceState: (owner) =>
          person && owner !== undefined
            ? this.windows.get(owner)?.workspaceCatalog
            : this.workspaceCatalog,
        window: (workspaceID, fallbackOwner) => {
          const owner =
            this.workspaceSessions.owner(workspaceID) ??
            fallbackOwner ??
            this.window?.webContents.id;
          const record = owner === undefined ? undefined : this.windows.get(owner);
          return record?.role === 'viewer' && !record.window.isDestroyed()
            ? { id: record.window.webContents.id, originID: record.originID }
            : undefined;
        },
        note: async (directory) => {
          const result = await this.notes.request({ kind: 'create', format: 'note', directory });
          if (result.kind !== 'document') throw new Error('The task note could not be created.');
          return result.document;
        },
        flush: (owner) => this.flushForTask(owner),
        present: (bundle, owner) => this.dispatchAgentEvent(owner, { type: 'agent-task', bundle }),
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
        const record = this.windows.get(owner);
        if (
          !record ||
          record.role !== 'viewer' ||
          record.window.isDestroyed() ||
          !record.workspaceID ||
          !record.workspaceCatalog ||
          this.isAgentDriven(owner)
        )
          return;
        return {
          originID: record.originID,
          workspaceID: record.workspaceID,
          state: record.workspaceCatalog,
        };
      },
      confirm: (setup, owner) =>
        confirmNatively(
          this.windows.get(owner)?.window,
          tr('Create this branch task?'),
          taskWorkflowReviewDetail(setup),
          tr(createTaskLabel),
        ),
    });
    this.agentRequests = new AgentRequests(
      dataPath,
      this.settings,
      (proposal) => {
        emit({ type: 'agent-proposal', proposal });
        this.auditProposal(proposal);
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
        await this.sendAgentCommand(resolved, target);
      },
      { read: (id) => this.terminals.agentRead(id) },
      async (request, target) => {
        await this.agents.authorizeNavigation(request, target);
        await this.sendAgentCommand('workspace-navigation', target, request);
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
              : this.window,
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
    const personWindow = (owner: number) => {
      const record = this.windows.get(owner);
      return (
        !!record &&
        record.role === 'viewer' &&
        !record.stopped &&
        !record.window.isDestroyed() &&
        !this.isAgentDriven(owner)
      );
    };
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
      person: personWindow,
      confirm: (owner, detail) =>
        confirmNatively(
          this.requireWindow(owner),
          tr('Send this work to the selected providers?'),
          detail,
          tr('Send'),
        ),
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
      person: personWindow,
      plane: (owner, rect) => capturePlane(this.requireWindow(owner), rect, !!options.qaRuntime),
      windows: async () => {
        if (options.qaRuntime)
          throw new Error('External windows are unavailable during automated tests.');
        return visibleWindows();
      },
      capture: captureWindow,
      confirm: (owner, title, detail, action) =>
        confirmNatively(this.requireWindow(owner), title, detail, action),
      prepare: (owner, settings, detail, signal) =>
        this.agentWork.prepareWatch(owner, settings, detail, signal),
      changed: (owner, watch) => {
        const record = this.windows.get(owner);
        if (record?.ready && !record.stopped && !record.window.isDestroyed())
          sendEvent(record.window.webContents, { type: 'observation', watch });
      },
    });
    this.agentSessions = new AgentSessions(
      dataPath,
      (id) => emit({ type: 'agent-session', id }),
      process.mas
        ? undefined
        : new ProjectHistory(homedir(), async (owner, source) => {
            const record = this.windows.get(owner);
            const valid = () =>
              record &&
              this.windows.get(owner) === record &&
              !record.stopped &&
              record.role === 'viewer' &&
              !record.window.isDestroyed() &&
              !this.isAgentDriven(owner);
            if (!record || !valid()) return false;
            const detail =
              source === 'codex'
                ? tr(
                    'Viewer reads conversation titles and messages under ~/.codex/sessions and ~/.codex/session_index.jsonl.',
                  )
                : source === 'claude'
                  ? tr(
                      'Viewer reads messages under ~/.claude/projects and checks the session list from ~/.local/bin/claude on Mac.',
                    )
                  : tr(
                      'Viewer reads the conversation list from ~/.local/bin/agy on Mac. Antigravity does not supply messages in this list.',
                    );
            const consent = await confirmNatively(
              record.window,
              tr('Show {client} history in Viewer?', { client: historyNames[source] }),
              detail +
                '\n\n' +
                tr(
                  'All Viewer windows can see this history until you disconnect or quit. It can contain private information. Nothing is sent to a model.',
                ),
              tr('Show History'),
            );
            return consent && !!valid();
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
        person: (owner) => {
          const record = this.windows.get(owner);
          return (
            !!record &&
            record.role === 'settings' &&
            !record.stopped &&
            !record.window.isDestroyed() &&
            !this.isAgentDriven(owner)
          );
        },
        confirm: (owner, source) =>
          confirmNatively(
            this.requireWindow(owner),
            tr('Watch {client} conversations for finished turns?', {
              client: historyNames[source],
            }),
            (source === 'codex'
              ? tr(
                  'Viewer reads the end of each conversation under ~/.codex/sessions when it changes, and its title from ~/.codex/session_index.jsonl.',
                )
              : tr(
                  'Viewer reads the end of each conversation under ~/.claude/projects when it changes.',
                )) +
              '\n\n' +
              tr(
                'It looks for the client’s own record that a turn ended, then shows a notification with the project and the conversation’s title. Nothing is sent to a model, and nothing is started or resumed. Viewer reads only while notifications are on. This stays allowed until you turn it off in Settings → Agents.',
              ),
            tr('Watch'),
          ),
        ...(notify ? { show: quiet ? () => {} : showNotification } : {}),
        ...(notify && !process.mas
          ? { speak: quiet ? () => {} : (line: string) => this.spokenLines.say(line) }
          : {}),
        recording: () => this.speech.recording,
        open: (notice) => {
          const target =
            this.window && !this.window.isDestroyed() ? this.window : this.readyWindows()[0];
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
      () => (this.window && !this.window.isDestroyed() ? this.context : undefined),
      this.files,
      this.actions,
      {
        catalog: () => this.commandCatalog,
        requests: this.agentRequests,
        config: this.settings,
        probeMedia: (file, signal) => this.transforms.probe(file, signal),
        access,
        workspaceState: async () => this.workspaceCatalog,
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
    this.watchers = new Watchers(emit);
    this.canvases = new Canvases(dataPath, {
      disabled: (conversationID) => this.chats.cancelTurn(conversationID),
      observe: true,
      action: (owner, event) => {
        const window = this.windows.get(owner)?.window;
        if (window && !window.isDestroyed())
          sendEvent(window.webContents, { type: 'canvas-action', event });
      },
      libraries: () => canvasLibraries,
      changed: (owner, document) => {
        const window = this.windows.get(owner)?.window;
        if (window && !window.isDestroyed())
          sendEvent(window.webContents, { type: 'canvas', document });
      },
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
          (input, stop) =>
            imageProcess(
              path.join(path.dirname(options.worker), 'image-worker.cjs'),
              processorRoot,
              input,
              photoPlan,
              stop,
              options.fileBackend,
            ),
          undefined,
          signal,
        ),
      segment: (id, picture, prompt, signal) => {
        const provider = this.settings.snapshot().settings.providers.find((item) => item.id === id);
        if (!provider || !providerSegmentation(provider))
          throw new Error('Choose a model with SAM segmentation in Settings → Models.');
        return this.providers.segment(provider, picture, prompt, signal);
      },
      confirm: (owner, job) =>
        confirmNatively(
          this.windows.get(owner)?.window,
          tr('Generate a 3D model with fal?'),
          tr(
            'Send the reviewed photo and object mask to fal.ai for Meta SAM 3D Objects. This is a paid generation using your fal account. Only these two images are sent. Selection: {prompt}',
            { prompt: job.prompt },
          ),
          tr('Generate 3D'),
        ),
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
        const record = this.windows.get(owner);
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
        const window = this.windows.get(owner)?.window;
        if (window && !window.isDestroyed())
          sendEvent(window.webContents, { type: 'chat', document });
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
    this.storage = new Storage(path.join(dataPath, 'viewer-state-v1.json'));
    this.backups = new PersonalBackups(dataPath, {
      flush: async (scope) => {
        const kind = scope === 'workspace' ? 'flush-workspace' : 'flush';
        // Snapshot editors without cancelling an active conversation or its process ownership.
        await Promise.all(
          this.readyWindows().map((window) =>
            this.flushes.request(window.webContents.id, kind, (token) =>
              sendEvent(window.webContents, { type: kind, token }),
            ),
          ),
        );
        // a backup also copies the command receipts
        await Promise.all([
          this.flushWindowStores(scope),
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
        const window = this.windows.get(owner)?.window;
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
    ipcMain.handle('viewer:request', this.request.bind(this));
  }

  private async request(
    event: IpcMainInvokeEvent,
    method: unknown,
    args: unknown,
    dispatchID?: unknown,
  ): Promise<ApiResult<unknown>> {
    try {
      if (
        !this.windows.has(event.sender.id) ||
        event.senderFrame !== event.sender.mainFrame ||
        !this.allowedURL(event.senderFrame.url)
      )
        throw new Error('Untrusted IPC sender.');
      if (typeof method !== 'string' || !Object.hasOwn(schemas, method))
        throw new Error('Unknown Viewer API method.');
      const name = method as ApiMethod;
      const role = this.requireRecord(event.sender.id).role;
      const allowed = methodWindows[name];
      if (role === 'settings' && allowed === 'viewer')
        throw new Error('The Settings window can’t do this. Use a workspace window.');
      if (role !== 'settings' && allowed === 'settings')
        throw new Error('Manage credentials in Settings.');
      return {
        ok: true,
        value: await performanceMeter.measure(name, args, async () =>
          this.call(name, args, event.sender.id, dispatchID),
        ),
      };
    } catch (error) {
      return {
        ok: false,
        error: this.requestFailure(method, error, event.sender.id),
        ...readerProblemFields(error),
        code: (error as NodeJS.ErrnoException)?.code || 'VIEWER_ERROR',
      };
    }
  }

  private requestFailure(method: unknown, error: unknown, sender: number): string {
    if (!(error instanceof ZodError) && !(error instanceof InvalidConfigurationFile))
      return this.remoteCache?.withoutPaths(errorMessage(error)) ?? errorMessage(error);
    const detail =
      error instanceof InvalidConfigurationFile
        ? (error.cause ?? error.message)
        : errorMessage(error);
    void this.handlerTable?.diagnosticReport([`Refused ${method} request: ${detail}`], sender);
    if (error instanceof InvalidConfigurationFile) return error.message;
    const reason = error.issues.find(
      (issue) => issue.code === 'custom' && issue.params?.userFacing === true,
    );
    if (reason) return reason.message;
    if (typeof method !== 'string' || !Object.hasOwn(requestActions, method))
      return "Viewer couldn't recognize the requested action.";
    return `Viewer couldn't ${requestActions[method as ApiMethod]}.`;
  }
  /** The record of a window that is still open: an await can outlive the window that asked. */
  private requireRecord(owner: number): WindowRecord {
    const record = this.windows.get(owner);
    if (!record || record.window.isDestroyed())
      throw new Error('The window closed before Viewer could finish.');
    return record;
  }
  private confirmExecution(
    summary: { title: string; detail: string },
    ...definitionWindow: DefinitionApprovalParent
  ): Promise<boolean> {
    const parent = definitionWindow.length ? definitionWindow[0] : this.window;
    if (definitionWindow.length && (!parent || parent.isDestroyed())) return Promise.resolve(false);
    return confirmNatively(parent, summary.title, summary.detail, tr('Run'));
  }
  private requireWindow(owner: number): BrowserWindow {
    return this.requireRecord(owner).window;
  }
  /** Workspace windows whose renderer has published its commands, and so answers a flush. */
  private readyWindows(): BrowserWindow[] {
    return [...this.windows.values()]
      .filter((item) => item.role === 'viewer' && item.ready && !item.stopped)
      .map(({ window }) => window);
  }
  /**
   * A window whose renderer is gone, or hung past its grace (window-health.ts). Its last save is
   * what it has: pending saves end, and closing it or Quit no longer waits for an answer. A gone
   * renderer publishes its commands again once reloaded.
   */
  windowStopped(window: BrowserWindow, stop: RendererStop): void {
    if (window.isDestroyed()) return;
    const owner = window.webContents.id;
    const record = this.windows.get(owner);
    if (!record) return;
    record.stopped = true;
    this.remote?.ownerClosed(owner);
    this.remoteFolders?.stopOwner(owner);
    this.remoteSearch?.stopOwner(owner);
    this.remoteFolderSizes?.stopOwner(owner);
    this.remoteMounts?.stopOwner(owner);
    this.cameras?.stopOwner(owner);
    this.observation?.ownerClosed?.(owner);
    this.agentWork?.ownerClosed(owner);
    if (stop === 'gone') record.ready = false;
    this.flushes.released(owner);
  }
  /** The window's renderer answers again: recovered, or reloaded. */
  windowResumed(window: BrowserWindow): void {
    if (window.isDestroyed()) return;
    const record = this.windows.get(window.webContents.id);
    if (record) record.stopped = false;
  }
  private async reviewPrivateTrash(
    owner: number,
    item: 'command receipt' | 'unfinished speech download',
    reviewed: ReviewedFile,
  ): Promise<boolean> {
    const record = this.windows.get(owner);
    const available = () =>
      record &&
      this.windows.get(owner) === record &&
      !record.window.isDestroyed() &&
      !record.stopped &&
      !this.isAgentDriven(owner);
    if (!record || !available()) throw new Error('Review the file in its original window.');
    const detail =
      item === 'command receipt'
        ? tr(
            'This file contains the command, saved output and run details. Moving it leaves the command’s results in place.',
          )
        : tr(
            'Only this unfinished model file will move. Viewer keeps installed models and the original import file.',
          );
    const confirmed = await confirmNatively(
      record.window,
      item === 'command receipt'
        ? tr('Move this command receipt to the Trash?')
        : tr('Move this unfinished speech download to the Trash?'),
      `${reviewed.path}\n${formatBytes(reviewed.version.size)}\n\n${detail}`,
      tr('Move to Trash'),
    );
    if (!confirmed) return false;
    if (!available()) throw new Error('The review window changed. The file was kept.');
    await this.operations.trashReviewedFile(reviewed);
    return true;
  }
  /** True when the current IPC request echoes a desktop-issued agent dispatch ID for `owner`.
   * Person-initiated actions in the same window never carry a dispatch ID and are not blocked. */
  private isAgentDriven(owner: number): boolean {
    const current = this.requestDispatch?.getStore();
    return !!current && current.owner === owner && current.dispatchID.length > 0;
  }
  /** True while `owner` has a pending agent command, used only for the Start panel Run notice. */
  private hasPendingAgentCommand(owner: number): boolean {
    return [...this.agentCommands.values()].some((item) => item.owner === owner);
  }
  private withPreferences(state: SavedState): SavedState {
    const snapshot = this.settings.snapshot();
    return {
      ...state,
      ui: snapshot.ui,
      look: snapshot.look,
      preferencesRevision: snapshot.revision,
    };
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
  /**
   * Reconfigures the index from the current settings. A failure shows the locations offline
   * and goes to the diagnostic log, rather than failing whatever changed them.
   */
  private async reconfigureIndex(): Promise<void> {
    const search = this.settings.snapshot().settings.search;
    try {
      await this.configureIndex(search);
    } catch (error) {
      this.options.diagnose?.(
        `Index configuration failed: ${errorMessage(error)}`,
        diagnosticFailure(error),
      );
      this.emit({
        type: 'index',
        status: {
          roots: search.roots.map((path) => ({ path, status: 'offline', count: 0, errors: 1 })),
          count: 0,
          running: false,
        },
      });
    }
  }
  /** Reconfigures the index although its settings are unchanged: access to a root changed. */
  private refreshIndex(): Promise<void> {
    this.indexConfiguration = '';
    return this.reconfigureIndex();
  }
  /** A requested rebuild: unlike a reconfiguration, its failure reaches the person who asked. */
  private rebuildIndex(): Promise<void> {
    this.indexConfiguration = '';
    return this.configureIndex(this.settings.snapshot().settings.search, true);
  }
  private async configureIndex(
    config: ApplicationSettings['search'],
    rebuild = false,
  ): Promise<void> {
    // the defaults' one location, Home, would purge every other location's rows and text
    if (this.settings.snapshot().config?.fallback === 'defaults') return;
    const key = JSON.stringify(config);
    if (key === this.indexConfiguration) return;
    this.indexConfiguration = key;
    try {
      await this.search.quiesce();
      await this.files.configure(config, rebuild);
    } catch (error) {
      this.indexConfiguration = '';
      throw error;
    }
  }
  private async chooseFolder(
    senderID: number,
    defaultPath?: string,
    native = false,
  ): Promise<string | null> {
    const folder = await chooseRemembered(
      this.fileAccess,
      this.requireWindow(senderID),
      { properties: ['openDirectory'], defaultPath },
      true,
      native,
    );
    if (!folder) return null;
    await this.fileAccess.require([folder]);
    // Granting a configured index root can unblock its watcher/indexer.
    void this.refreshIndex();
    this.emit({ type: 'folder-changed', path: folder });
    return folder;
  }
  /**
   * Settings → Agents changes the approval itself (`AgentAccess`) and mirrors it into config.jsonc.
   * Turning agents on and allowing a folder config.jsonc asks for are confirmed here, natively; the
   * folder panel is the confirmation of a folder the person chooses. Turning off and removing apply
   * first, so a config.jsonc that cannot be saved never keeps agents on.
   */
  private async changeAgentAccess(request: AgentAccessRequest, senderID: number): Promise<void> {
    const access = this.agents.access;
    const window = this.windows.get(senderID)?.window;
    const agents = () => this.settings.snapshot().settings.agents;
    const mirror = (value: Partial<ApplicationSettings['agents']>) =>
      this.settings.patch(
        [{ path: 'settings.agents', value: { ...agents(), ...value } }],
        this.settings.snapshot().revision,
      );
    if (request.kind === 'state') return;
    if (request.kind === 'capabilities') {
      const current = await access.capabilities();
      const added = request.capabilities.filter((capability) => !current.includes(capability));
      const change = { capabilities: request.capabilities };
      const review = added.length ? await access.captureReview(change) : undefined;
      if (
        added.length &&
        !(await confirmNatively(
          window,
          tr('Allow the shared agent connection more?'),
          tr('Clients with Viewer’s agent token will also have: {join}.', {
            join: added.join(', '),
          }),
          tr('Allow'),
        ))
      )
        return;
      await access.approve(change, review);
      await this.configureAgents();
      return;
    }
    if (request.kind === 'enable' && !request.enabled) {
      await access.approve({ enabled: false });
      if (agents().enabled) await mirror({ enabled: false });
    } else if (request.kind === 'remove-folder') {
      await access.approve({ remove: [request.root] });
      if (agents().roots.includes(request.root))
        await mirror({ roots: agents().roots.filter((root) => root !== request.root) });
    } else if (request.kind === 'enable') {
      const { roots, capabilities } = await access.state();
      const change = {
        enabled: true,
        capabilities: capabilities.length
          ? capabilities
          : (['metadata', 'navigation', 'propose'] as const),
      };
      const review = await access.captureReview(change);
      if (
        !(await confirmNatively(
          window,
          tr('Allow local agent clients to use Viewer?'),
          (roots.length
            ? tr(
                'Clients with Viewer’s agent token can read and search these folders and propose changes for your review:',
              ) +
              '\n\n' +
              roots.join('\n')
            : tr('No folder is authorized yet: add one in Settings → Agents.')) +
            '\n\n' +
            tr('Shared capabilities: {capabilities}.\n\nYou can turn this off at any time.', {
              capabilities: change.capabilities.join(', '),
            }),
          tr('Allow'),
        ))
      )
        return;
      await access.approve(change, review);
      if (!agents().enabled) await mirror({ enabled: true });
    } else if (request.kind === 'allow') {
      const { pending } = await access.state();
      const roots = request.roots.filter((root) => pending.roots.includes(root));
      if (!roots.length) return;
      const change = { add: roots };
      const review = await access.captureReview(change);
      if (
        !(await confirmNatively(
          window,
          roots.length === 1
            ? tr('Allow agents to use this folder?')
            : tr('Allow agents to use these {count} folders?', { count: roots.length }),
          tr(
            'config.jsonc asks for them. Clients with Viewer’s agent token can read and search them and propose changes for your review:',
          ) +
            '\n\n' +
            roots.join('\n'),
          tr('Allow'),
        ))
      )
        return;
      await access.approve(change, review);
    } else {
      const root = await this.chooseFolder(senderID, undefined, true);
      if (!root) return;
      await this.agents.checkFolders([root]);
      const change = { add: [root] };
      const review = await access.captureReview(change);
      await access.approve(change, review);
      if (!agents().roots.includes(root)) await mirror({ roots: [...agents().roots, root] });
    }
    await this.configureAgents();
  }
  /** Starts or stops the agent server for the access in effect when its turn comes: computed by
   * each caller, a settings change and an approval could land in either order. */
  private configureAgents(): Promise<void> {
    const task = this.agentsConfiguration
      .catch(() => {})
      .then(async () => {
        const { enabled } = await this.agents.access.state();
        if (this.agentsEnabled === enabled) return;
        this.agentsEnabled = enabled;
        await (enabled ? this.agents.start() : this.agents.close('off'));
      });
    this.agentsConfiguration = task.catch((error) => {
      this.agentsEnabled = undefined;
      throw error;
    });
    return this.agentsConfiguration;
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
    const sender = window.webContents.id;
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
          const locations = defaultSidebarLocations(
            process.platform as DesktopPlatform,
            this.home,
            // a test runtime's places are its generated home's folders
            process.mas || this.sampleHome ? undefined : (folder) => app.getPath(folder),
            process.env.ProgramFiles,
          );
          const places: DialogPlace[] = [
            ...locations
              .filter((item) => path.isAbsolute(item.path))
              .map((item) => ({ ...item, group: 'Locations' as const })),
            ...(saved?.favorites ?? []).map((item) => ({ ...item, group: 'Favorites' as const })),
            ...(saved?.recents ?? []).slice(0, 8).map((file) => ({
              name: path.basename(file) || file,
              path: file,
              group: 'Recent' as const,
            })),
          ];
          return places.filter(
            (item, index) => places.findIndex((other) => other.path === item.path) === index,
          );
        },
      }),
    );
    if (role === 'viewer' && workspaceID) this.workspaceSessions.reserve(sender, workspaceID);
    this.windows.set(sender, {
      window,
      originID: randomUUID(),
      role,
      workspaceID,
      paths: [],
      launches: [],
    });
    if (role === 'viewer') this.window = window;
    window.on('focus', () => {
      if (role === 'viewer') this.selectWindow(sender);
    });
    window.on('blur', () => {
      // a recording ends when its window is left; a live transcript listens on beside other apps
      if (this.speech.dictating(sender)) this.speech.stopRecording(sender);
    });
    const releaseOwnerResources = () => {
      for (const id of this.resources?.stopOwner?.(sender) ?? []) this.gitResources?.delete(id);
    };
    const stopForReload = () => {
      const record = this.windows.get(sender);
      if (record?.role === 'settings') record.ready = false;
      this.speech.stopOwner(sender);
      this.fabrication.stopOwner(sender);
      this.remote?.ownerClosed(sender);
      this.remoteFolders?.stopOwner(sender);
      this.remoteSearch?.stopOwner(sender);
      this.remoteFolderSizes?.stopOwner(sender);
      this.remoteMounts?.stopOwner(sender);
      this.cameras?.stopOwner(sender);
      this.observation?.ownerClosed?.(sender);
      this.agentWork?.ownerClosed(sender);
      this.taskRequests.stopOwner(sender);
      this.personTaskWorkflows.stopOwner(sender);
      void this.watchers?.stopOwner?.(sender).catch((error) => this.diagnoseFailure(error));
      releaseOwnerResources();
    };
    window.webContents.on('render-process-gone', stopForReload);
    window.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
      if (mainFrame && !inPlace) stopForReload();
    });
    window.on('closed', () => {
      this.remote?.ownerClosed(sender);
      this.remoteFolders?.stopOwner(sender);
      this.remoteSearch?.stopOwner(sender);
      this.remoteFolderSizes?.stopOwner(sender);
      this.remoteMounts?.stopOwner(sender);
      this.cameras?.stopOwner(sender);
      this.observation?.ownerClosed?.(sender);
      this.agentWork?.ownerClosed(sender);
      this.speech.stopOwner(sender);
      this.fabrication.stopOwner(sender);
      this.backups.stopOwner(sender);
      this.browsers.stopOwner(sender);
      this.mediaDocuments.stopOwner(sender);
      void this.optimizationReviews.stopOwner(sender).catch((error) => this.diagnoseFailure(error));
      this.flushes.disconnected(sender);
      this.chats.retain(sender, new Set());
      this.canvases.release(sender);
      this.gitActions.stopOwner(sender);
      this.worktrees.stopOwner(sender);
      this.agentTaskWorkflows.stopOwner(sender);
      this.taskRequests.stopOwner(sender);
      this.personTaskWorkflows.stopOwner(sender);
      this.gitReviews.stopOwner(sender);
      this.terminals.stopOwner(sender);
      this.executions.stopOwner(sender);
      void this.watchers?.stopOwner?.(sender).catch((error) => this.diagnoseFailure(error));
      releaseOwnerResources();
      void this.webPreviews.stopOwner(sender).catch((error) => this.diagnoseFailure(error));
      for (const request of this.agentCommands.values())
        if (request.owner === sender)
          request.finish('The workspace closed before completing the action.');
      this.checksums?.release(sender);
      this.downloads?.release(sender);
      this.windows.delete(sender);
      if (!this.options.quitting?.()) {
        this.definitions.clearRootSearch(sender);
        void this.workspaceSessions
          .closeAndPersist(sender, async (state) => {
            if (!this.storage.layoutProtected) await this.storage.save(this.withPreferences(state));
          })
          .catch((error) => this.diagnoseFailure(error));
      }
      if (this.window === window) {
        this.window = undefined;
        this.ready = false;
        this.context = undefined;
        this.commandCatalog = undefined;
        this.workspaceCatalog = undefined;
        const remaining = [...this.windows.entries()].find(([, value]) => value.role === 'viewer');
        if (remaining) this.selectWindow(remaining[0]);
        else void this.resources.clear();
      }
    });
  }
  private selectWindow(sender: number): void {
    const record = this.windows.get(sender);
    if (!record || record.role !== 'viewer') return;
    this.window = record.window;
    this.ready = !!record.ready;
    this.commandCatalog = record.catalog;
    this.workspaceCatalog = record.workspaceCatalog;
    this.context = record.context;
    this.workspaceSessions.focus(sender);
  }
  private assignWorkspace(sender: number, workspaceID: string): void {
    const record = this.windows.get(sender);
    if (!record || record.role !== 'viewer' || record.workspaceID === workspaceID) return;
    record.workspaceID = workspaceID;
    this.options.workspaceChanged?.(record.window, workspaceID);
  }

  openIn(sender: number, paths: string[]): void {
    const record = this.windows.get(sender);
    if (!record || record.role !== 'viewer') return;
    if (record.ready) sendEvent(record.window.webContents, { type: 'open', paths });
    else record.paths.push(...paths);
  }
  launchIn(sender: number, request: LaunchRequest): void {
    const record = this.windows.get(sender);
    if (!record || record.role !== 'viewer') throw new Error('The target window closed.');
    if (record.ready) sendEvent(record.window.webContents, { type: 'launch', request });
    else record.launches.push(request);
  }

  windowForWorkspace(id: string): BrowserWindow | undefined {
    const owner = this.workspaceSessions.owner(id);
    return owner === undefined ? undefined : this.windows.get(owner)?.window;
  }
  /** Sends a menu command only to the focused workspace window, falling back only when no window has focus. */
  sendCommand(command: string, target?: BrowserWindow): void {
    const candidate = target ?? this.window;
    if (!candidate || candidate.isDestroyed()) return;
    const record = this.windows.get(candidate.webContents.id);
    if (!record || record.role !== 'viewer') return;
    sendEvent(record.window.webContents, { type: 'command', command });
  }
  /** Sends an event to every window that takes it, except the window `except`. */
  emit(event: DesktopEvent, except?: number): void {
    if (event.type === 'file-changes') {
      this.workspaceSessions.remapFolderHistory(event.changes);
      void this.foundWorkspaces?.remap(event.changes).catch(() => {});
      void this.definitions?.remapOffers(event.changes).catch(() => {});
      this.folderChecks.remap(event.changes);
      event = { ...event, folderHistoryRevision: this.workspaceSessions.folderHistoryRevision };
    }
    if (event.type === 'job') this.activity.job(event.job);
    if (event.type === 'service-error') this.options.serviceError?.(event.service, event.message);
    for (const [id, { window, role }] of this.windows)
      if (
        id !== except &&
        !window.isDestroyed() &&
        (!serverEvent(event) || !this.isAgentDriven(id)) &&
        (role === 'viewer' || settingsEvents.includes(event.type))
      )
        sendEvent(window.webContents, event);
  }
  open(paths: string[]): void {
    const normalized = paths.map(absolute);
    if (this.window) this.openIn(this.window.webContents.id, normalized);
    else this.openPaths.push(...normalized);
  }
  async flushSettings(window: BrowserWindow): Promise<void> {
    if (window.isDestroyed()) return;
    const record = this.windows.get(window.webContents.id);
    if (record?.ready && !record.stopped)
      await this.flushes.request(window.webContents.id, 'flush-settings', (token) => {
        sendEvent(window.webContents, { type: 'flush-settings', token });
      });
    await this.settings.flush();
  }

  private unsavedByWindow = new Map<number, readonly UnsavedWork[]>();
  /** Work held only in memory, in one window or in every open one. */
  unsavedWork(window?: BrowserWindow): readonly UnsavedWork[] {
    const windows = window ? [window] : this.readyWindows();
    return windows.flatMap((item) =>
      item.isDestroyed() ? [] : (this.unsavedByWindow.get(item.webContents.id) ?? []),
    );
  }

  async flushWindow(window: BrowserWindow): Promise<void> {
    if (window.isDestroyed()) throw new Error('The window closed before its changes were saved.');
    const owner = window.webContents.id;
    const record = this.windows.get(owner);
    if (!record || record.role !== 'viewer')
      throw new Error('This isn’t an open workspace window, so it has nothing to save.');
    await this.chats.stopOwner(owner);
    await this.saveRenderer(
      owner,
      record,
      this.storage.layoutProtected ? 'flush-documents' : 'flush',
    );
    await this.flushWindowStores();
  }
  /** Saves the person's existing drafts before an agent task takes their window, since agent
   * dispatch then blocks private-note IPC. */
  private async flushForTask(owner: number): Promise<void> {
    const record = this.windows.get(owner);
    if (!record || record.window.isDestroyed())
      throw new Error('The selected workspace window closed.');
    await this.saveRenderer(owner, record);
  }
  /** Asks a workspace window's renderer to save, once it has published its commands and so can
   * answer. A stopped window is not asked: what it saved last is what it has. */
  private async saveRenderer(
    owner: number,
    record: WindowRecord,
    kind: 'flush' | 'flush-documents' = 'flush',
  ): Promise<void> {
    if (!record.ready || record.stopped) return;
    await this.flushes.request(owner, kind, (token) => {
      sendEvent(record.window.webContents, { type: kind, token });
    });
  }
  /** The stores a workspace window writes: flushed as it closes, and before a backup. */
  private async flushWindowStores(scope?: 'workspace'): Promise<void> {
    await Promise.all([
      this.storage.flush(),
      scope === 'workspace' ? undefined : this.settings.flush(),
      this.buffers.flush(),
      this.notes.flush(),
      this.chats.flush(),
      this.fabrication.flush(),
    ]);
  }
  flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    this.flushing = this.flushWindows().finally(() => {
      this.flushing = undefined;
    });
    return this.flushing;
  }
  private async flushWindows(): Promise<void> {
    await Promise.all(
      [...this.windows.values()]
        .filter((item) => item.role === 'settings')
        .map((item) => this.flushSettings(item.window)),
    );
    await Promise.all(this.readyWindows().map((window) => this.flushWindow(window)));
    // notes and chats also flush as dispose closes them
    await Promise.all([this.storage.flush(), this.settings.flush(), this.buffers.flush()]);
  }
  dispose(): Promise<void> {
    return (this.disposal ??= this.disposeServices());
  }
  private async disposeServices(): Promise<void> {
    const errors: unknown[] = [];
    const named = async (work: () => unknown): Promise<void> => {
      const name = String(work).slice(0, 200);
      this.closing.add(name);
      try {
        await work();
      } finally {
        this.closing.delete(name);
      }
    };
    const settle = async (work: () => unknown): Promise<void> => {
      try {
        await named(work);
      } catch (error) {
        errors.push(error);
      }
    };
    try {
      await settle(() => this.observation.close());
      await settle(() => this.agentWork.close());
      await settle(() => this.remoteFolders?.close());
      await settle(() => this.remoteSearch?.close());
      await settle(() => this.remoteFolderSizes?.close());
      await settle(() => this.remoteMounts?.close());
      await settle(() => this.cameras?.close());
      await settle(() => this.remote?.close());
      await settle(() => this.chats.close());
      await settle(() => this.reconstructions.close());
      await settle(() => this.canvases.flush());
      await settle(() => this.agentSessions.flush());
      await settle(() => this.agentNotices.close());
      await settle(() => this.spokenLines.close());
      await settle(() => this.gitActions.close());
      await settle(() => this.gitReviews.close());
      await settle(() => this.git.close());
      await settle(() => this.worktrees.close());
      await settle(() => this.agentTaskWorkflows.close());
      await settle(() => this.taskRequests.close());
      await settle(() => this.personTaskWorkflows.close());
      this.ready = false;
      await settle(() => this.trash.close());
      if (process.platform === 'darwin') await settle(() => macFiles().dismissFilePanels());
      await settle(() => this.settings.close());
      await settle(() => this.definitions.close());
      await settle(() => this.foundWorkspaces?.close());
      await settle(() => this.definedWorkspaces.close());
      await settle(() => this.resources.clear());
      // the previews let go of their copies: what is left is unlinked within the Quit budget
      await settle(() => this.remoteCache?.close());
      await settle(() => this.comparisons.close());
      await settle(() => this.duplicates.close());
      await settle(() => this.watchRules.close());
      // Agent cancellation lists workflows and proposals. Keep their owners available
      // until the transport and any queued configuration change have stopped.
      await settle(() => this.agentsConfiguration.catch(() => {}).then(() => this.agents.close()));
      await settle(() => this.workflows.close());
      await settle(() => this.folderHistoryPrepared?.clear());
      // Cancel the read-only worker before waiting for planners that may be
      // awaiting extraction. File mutations still drain through their journal.
      const run = (work: () => unknown) => Promise.resolve().then(() => named(work));
      const results = await Promise.allSettled([
        run(() => this.terminals.close()),
        run(() => this.externalTerminals.close()),
        run(() => this.files.close()),
        run(() => this.folderChecks?.close()),
        run(() => this.definitionRootChecks?.close()),
        run(() => this.folderFacts?.close()),
        run(() => this.declaredCommands.close()),
        run(() => this.actions.close()),
        run(() => this.watchers.close()),
        run(() => this.operations.close()),
        run(() => this.buffers.close()),
        run(() => this.notes.close()),
        run(() => this.modelPermissions.close()),
        run(() => this.speechModels.close()),
        run(() => this.speech.close()),
        run(() => this.fabrication.close()),
        run(() => this.search.close()),
        run(() => this.executions.close()),
        run(() => this.resources.close()),
        run(() => this.appIcons.close()),
        run(() => this.webPreviews.close()),
        run(() => this.browsers.closeAll()),
        run(() => {
          this.mediaDocuments.invalidate();
          return this.transforms.quiesce();
        }),
        run(() => this.optimizationReviews.invalidate()),
        run(() => this.thumbnails.close()),
        run(() => this.information.close()),
        run(async () => this.checksums.release()),
        run(() => this.downloads.close()),
        run(() => this.projects.flush()),
        run(() => this.tours.flush()),
        run(() => this.lenses.close()),
        run(() => this.checkpoints.close()),
        run(() => this.operationPlans.close()),
        run(() => this.relationships.close()),
        run(() => fileCoordination.quiesce()),
      ]);
      for (const result of results) if (result.status === 'rejected') errors.push(result.reason);
      await settle(() => this.receipts.flush());
      await settle(() => this.fileAccess.close());
      await settle(() => this.journal.close());
    } finally {
      for (const request of this.agentCommands.values())
        request.finish('The application closed before completing the action.');
      ipcMain.removeHandler('viewer:request');
    }
    if (errors.length) throw new AggregateError(errors, 'Desktop services failed to stop.');
  }
  private gitWindow(owner: number): GitTargetWindow | undefined {
    const record = this.windows.get(owner);
    if (!record || record.role !== 'viewer') return;
    const current = record.catalog?.target.workspaceID === record.workspaceID;
    return {
      originID: record.originID,
      workspaceID: record.workspaceID,
      alive:
        !record.window.isDestroyed() &&
        !!record.workspaceID &&
        this.workspaceSessions.owner(record.workspaceID) === owner,
      workspaces: current ? record.workspaceCatalog : undefined,
      owners: current ? record.planeOwners : undefined,
    };
  }
  private audited = new Set<string>();
  /** Each reviewed agent request leaves one durable record of its outcome. */
  private auditProposal(proposal: AgentProposal): void {
    const status = proposal.status;
    if (!isFinalProposalStatus(status)) return;
    if (this.audited.has(proposal.id)) return;
    this.audited.add(proposal.id);
    if (this.audited.size > 2000) this.audited.delete(this.audited.values().next().value!);
    const files = proposal.target?.selection.map((file) => file.path) ?? [];
    const detail = [
      proposal.title,
      files.length ? `${files.length} items: ${files.slice(0, 5).join(', ')}` : '',
      proposal.error ?? '',
    ]
      .filter(Boolean)
      .join(' · ');
    void this.agents.clients
      .audit('review:' + proposal.kind, status, detail, proposal.clientID ?? sharedClientID)
      .catch((error) =>
        this.options.diagnose?.(
          `An agent review record was not saved: ${errorMessage(error)}`,
          diagnosticFailure(error),
        ),
      );
  }
  private async sendAgentCommand(
    command: string,
    target: CapturedTarget,
    navigation?: AgentNavigation,
  ): Promise<void> {
    const owner = this.workspaceSessions.owner(target.workspaceID);
    const record = owner === undefined ? undefined : this.windows.get(owner);
    const window = record?.window;
    if (target.originID && record?.originID !== target.originID)
      throw new Error(
        'The window this request came from has closed. Ask again from an open window.',
      );
    if (!window || window.isDestroyed())
      throw new Error('Open the workspace before running this action.');
    const action = this.settings
      .snapshot()
      .settings.customActions.find((item) => 'custom.' + item.id === command);
    await this.dispatchAgentEvent(window.webContents.id, {
      type: 'agent-command',
      command,
      target,
      navigation,
      ...(action ? { executor: action.executor } : {}),
    });
  }
  private async dispatchAgentEvent(
    owner: number,
    payload:
      | Omit<Extract<DesktopEvent, { type: 'agent-command' }>, 'id' | 'deadline'>
      | Omit<Extract<DesktopEvent, { type: 'agent-task' }>, 'id' | 'deadline'>,
  ): Promise<void> {
    const window = this.windows.get(owner)?.window;
    if (!window || window.isDestroyed()) throw new Error('The workspace window closed.');
    await new Promise<void>((resolve, reject) => {
      const id = randomUUID();
      const timer = setTimeout(() => {
        this.agentCommands.delete(id);
        this.publishTerminalAuthority(owner);
        // The window may still run it later; say so rather than implying it did not happen.
        reject(
          new Error(
            'The workspace did not confirm this action within 25 seconds. It may still finish: check the affected files before requesting it again.',
          ),
        );
      }, 25000);
      timer.unref();
      const issued = (this.issuedDispatches ??= new Map());
      issued.set(id, window.webContents.id);
      if (issued.size > 1000) issued.delete(issued.keys().next().value!);
      this.agentCommands.set(id, {
        owner: window.webContents.id,
        command: payload.type === 'agent-command' ? payload.command : 'task-workflow',
        finish: (error) => {
          clearTimeout(timer);
          this.agentCommands.delete(id);
          this.publishTerminalAuthority(owner);
          if (error) reject(new Error(error));
          else resolve();
        },
      });
      this.publishTerminalAuthority(owner);
      sendEvent(window.webContents, {
        ...payload,
        id,
        // a second short of the wait below, so the window never starts what was reported failed
        deadline: Date.now() + 24000,
      });
    });
  }
  private publishTerminalAuthority(owner: number): void {
    const window = this.windows.get(owner)?.window;
    if (window && !window.isDestroyed())
      sendEvent(window.webContents, {
        type: 'terminal-authority',
        agentDriven: this.hasPendingAgentCommand(owner),
      });
  }
  /** A workspace window's start: its saved state, settings and the paths it opens with. */
  private async bootstrap(sender: number): Promise<Bootstrap> {
    performanceMeter.mark('bootstrap:start');
    const home = this.home;
    await this.fileAccess.load();
    const early = this.storedEarly;
    this.storedEarly = undefined;
    const stored = await (early ?? this.storage.load());
    performanceMeter.mark('bootstrap:state');
    await this.settings.load(stored.state || undefined);
    await this.definitions.load();
    this.settingsPrepared ??= Promise.resolve();
    if (stored.state) {
      const spaces = [...stored.state.workspaces].sort(
        (a, b) =>
          Number(a.id === stored.state!.activeWorkspace) -
          Number(b.id === stored.state!.activeWorkspace),
      );
      await this.settings.seedFolders(
        spaces.flatMap((space) =>
          [...space.panes].sort(
            (a, b) => Number(a.id === space.activePane) - Number(b.id === space.activePane),
          ),
        ),
      );
    }
    await this.credentials.load();
    performanceMeter.mark('bootstrap:settings');
    if (stored.state)
      stored.state.workspaces = withDefinitionOrigins(
        stored.state.workspaces,
        this.definitions.snapshot(),
      );
    this.workspaceSessions.seed(stored.state);
    stored.state = this.workspaceSessions.open(
      sender,
      this.initialFolder(),
      this.windows.get(sender)?.workspaceID,
    );
    this.assignWorkspace(sender, stored.state.activeWorkspace);
    stored.state = this.withPreferences(stored.state);
    void this.reconfigureIndex();
    // the preview worker starts now, so the first preview finds it running
    void this.files.warmPreviews().catch(() => {});
    await this.actions.load();
    await this.watchRules.start();
    this.options.settingsChanged?.();
    await this.configureAgents();
    performanceMeter.mark('bootstrap:services');
    const record = this.requireRecord(sender);
    const paths = [...record.paths.splice(0), ...this.openPaths.splice(0)];
    const launches = record.launches.splice(0);
    if (this.window?.webContents.id === sender) this.selectWindow(sender);
    const freshSession =
      !this.bootstrapped && !this.settings.snapshot().settings.browsing.restoreSession;
    this.bootstrapped = true;
    performanceMeter.mark('bootstrap:done');
    this.folderHistoryPrepared.start(
      stored.state?.visits ?? {},
      (path) => this.checkFolderHistory(path),
      (prepared) => {
        this.workspaceSessions.normalizeFolderHistory(prepared.aliases, prepared.files);
        this.foundWorkspaces?.start();
        const state = this.workspaceSessions.snapshot();
        if (state) {
          const history = this.workspaceSessions.folderHistory();
          this.emit({
            type: 'workspaces',
            state,
            folderAliases: prepared.aliases,
            checkedFolders: prepared.checked,
            folderHistoryRevision: history.revision,
            folderClearRevision: history.clearRevision,
            folderClearID: history.clearID,
          });
        }
      },
    );
    return {
      ...stored,
      launches,
      definitions: this.definitions.snapshot(),
      agentDriven: this.hasPendingAgentCommand(sender),
      folderHistoryRevision: this.workspaceSessions.folderHistory().revision,
      checkedFolders: this.folderChecks.paths.filter((path) =>
        Object.hasOwn(stored.state?.visits ?? {}, path),
      ),
      folderClearRevision: this.workspaceSessions.folderHistory().clearRevision,
      home,
      freshSession,
      gitActionsAvailable: !process.mas,
      networkSharingAvailable,
      ...(this.remote ? { serversAvailable: true } : {}),
      ...(liveInputEnabled() ? { liveInputAvailable: true } : {}),
      ...(this.options.release ? { release: this.options.release } : {}),
      license: await this.options.license?.status(),
      settings: this.settings.snapshot(this.credentials.ids()),
      platform: process.platform as DesktopPlatform,
      ...(this.sampleHome ? { qaRuntime: true } : {}),
      locations: defaultSidebarLocations(
        process.platform as DesktopPlatform,
        home,
        process.mas || this.sampleHome ? undefined : (folder) => app.getPath(folder),
        process.env.ProgramFiles,
      ),
      openPaths: paths,
    };
  }
  private async checkFolderHistory(path: string) {
    const value = await this.folderChecks.check(path);
    if (value.directory && value.path)
      this.workspaceSessions.normalizeFolderHistory({ [path]: value.path }, []);
    return value;
  }
  private checkDefinitionRoot(root: string) {
    return this.definitionRootChecks.check(root);
  }
  private createFoundWorkspaces(directory: string): FoundWorkspaces {
    const foundMounts = () => {
      try {
        return macFiles().sharingMounts?.();
      } catch {
        return undefined;
      }
    };
    return new FoundWorkspaces(directory, this.home, {
      facts: this.folderFacts,
      state: () => this.workspaceSessions.snapshot(),
      enabled: () => this.settings.snapshot().settings.browsing.findWorkspaces,
      explicit: () =>
        this.definitions?.snapshot().definitions.filter((entry) => entry.source !== 'found') ?? [],
      aliases: () => this.workspaceSessions.folderHistory().aliases,
      keepOnClear: (key) =>
        !!this.workspaceSessions.findByDefinition(key) || !!this.definedWorkspaces.summary(key),
      rekey: async (changes) => {
        await this.definedWorkspaces.rekeyFound(changes);
        const state = await this.workspaceSessions.rekeyFound(changes, (value) =>
          this.storage.save(this.withPreferences(value)),
        );
        if (state) this.emit({ type: 'workspaces', state });
      },
      retained: (key) =>
        !!this.workspaceSessions.findByDefinition(key) ||
        Math.max(
          this.definedWorkspaces.openedAt(key) ?? 0,
          this.definedWorkspaces.summary(key)?.at ?? 0,
        ) >=
          Date.now() - foundRecentAge,
      localVolumes: () => foundVolumeRoots(foundMounts()).localVolumes,
      nonLocalRoots: () => foundVolumeRoots(foundMounts()).nonLocalRoots,
      access: (folder) => !!this.fileAccess.historyScope(folder),
      scopeRoot: (folder) => this.fileAccess.historyScopeRoot(folder),
      emptyLocation: () => this.initialFolder(),
    });
  }
  private createWorkspaceDefinitions(
    directory: string,
    access: WorkspaceDefinitionsPorts['access'],
    emit: WorkspaceDefinitionsPorts['emit'],
  ): WorkspaceDefinitions {
    return new WorkspaceDefinitions(directory, this.home, {
      memory: this.definedWorkspaces,
      found: this.foundWorkspaces,
      access,
      checkRoot: (root) => this.checkDefinitionRoot(root),
      watchVolumes: watchSharingVolumes,
      settings: () => this.settings.snapshot().settings,
      emit,
    });
  }
  /** Clear recent folders: what Viewer learned from folder history goes with it. */
  private async clearHistoryRecords(): Promise<void> {
    const results = await Promise.allSettled([
      Promise.resolve().then(() => this.declaredCommands.clearHistory()),
      Promise.resolve().then(() => this.foundWorkspaces?.clearHistory()),
      Promise.resolve().then(() => this.definitions?.clearFoundOffers()),
    ]);
    for (const result of results)
      if (result.status === 'rejected') this.diagnoseFailure(result.reason);
  }
  private async saveWorkspaces(
    input: SavedState,
    sender: number,
    visitSave?: FolderVisitSave,
  ): Promise<FolderVisitReply> {
    const forgotten = visitSave?.clear
      ? [
          ...new Set([
            ...(visitSave.forgotten ?? []),
            ...Object.keys(this.workspaceSessions.folderHistory().visits),
          ]),
        ]
      : (visitSave?.forgotten ?? []);
    this.chats.retain(
      sender,
      new Set(
        input.workspaces.flatMap((space) =>
          space.panes.flatMap((pane) => (pane.type === 'chat' ? [pane.conversationID] : [])),
        ),
      ),
    );
    const active = input.workspaces.find((space) => space.id === input.activeWorkspace);
    const state = await this.activity.at(
      { workspaceID: input.activeWorkspace, planeID: active?.activePane },
      () =>
        this.activity.run('workspace', 'save', () =>
          this.workspaceSessions.persist(
            sender,
            input,
            (state) => this.storage.save(this.withPreferences(state)),
            visitSave,
          ),
        ),
    );
    // The response acknowledges visits; shared events only refresh a sender when the merge changed.
    const history = this.workspaceSessions.folderHistory();
    if (visitSave?.clear || forgotten.length) {
      this.folderHistoryPrepared.clear();
      this.folderChecks.clear(forgotten);
    }
    if (visitSave?.clear) await this.clearHistoryRecords();
    else this.foundWorkspaces?.historyChanged();
    state.visits = history.visits;
    this.emit(
      {
        type: 'workspaces',
        state,
        visitSaveID: visitSave?.id,
        folderHistoryRevision: history.revision,
        folderClearRevision: history.clearRevision,
        folderClearID: history.clearID,
        folderAliases: history.aliases,
      },
      mergeChanged(input, state) ? undefined : sender,
    );
    this.assignWorkspace(sender, input.activeWorkspace);
    this.options.settingsChanged?.();
    return history;
  }
  /** One handler per IPC method; the `ApiHandlers` type makes a missing one a compile error. */
  private createHandlers(): ApiHandlers {
    const windowOf = (owner: number) => this.windows.get(owner)?.window;
    const requireWindow = (owner: number) => this.requireWindow(owner);
    const isSettings = (owner: number) => this.windows.get(owner)?.role === 'settings';
    const isAgent = (owner: number) => this.isAgentDriven(owner);
    const emit = (event: DesktopEvent) => this.emit(event);
    const remoteCaller = (owner: number) => {
      const record = this.windows.get(owner);
      return record && !record.stopped && !record.window.isDestroyed()
        ? { owner, role: record.role, agentDriven: this.isAgentDriven(owner) }
        : undefined;
    };
    return {
      ...createRemoteHandlers({ remote: this.remote, caller: remoteCaller }),
      ...createRemoteTrashHandlers({
        trash: this.remoteTrash,
        folders: this.remoteFolders,
        operations: this.remote ? this.operations : undefined,
        caller: remoteCaller,
      }),
      ...createRemoteOperationHandlers({
        operations: this.remote ? this.operations : undefined,
        caller: remoteCaller,
      }),
      ...createRemoteInformationHandlers({ folders: this.remoteFolders, caller: remoteCaller }),
      ...createRemoteSearchHandlers({ search: this.remoteSearch, caller: remoteCaller }),
      ...createCameraHandlers({ cameras: this.cameras, isAgent }),
      ...createRemoteMountHandlers({ mounts: this.remoteMounts, caller: remoteCaller }),
      ...createRemoteClipboardHandlers({
        clipboard: this.remoteClipboard,
        drags: this.remoteDrags,
        operations: this.remote ? this.operations : undefined,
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
        flushes: this.flushes,
        window: windowOf,
        isSettings,
        assignWorkspace: (owner, workspaceID) => this.assignWorkspace(owner, workspaceID),
        createWorkspace: () => this.createWorkspace(),
      }),
      ...createSettingHandlers({
        settings: this.settings,
        credentials: this.credentials,
        backups: this.backups,
        fileAccess: this.fileAccess,
        window: windowOf,
        isSettings,
        markSettingsReady: (owner) => {
          const record = this.windows.get(owner);
          if (record?.role === 'settings') record.ready = true;
        },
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
        ownerAlive: (owner) => {
          const record = this.windows.get(owner);
          return !!record && !record.window.isDestroyed();
        },
        remote: { service: this.remoteFolders, caller: remoteCaller },
        remoteSizes: { service: this.remoteFolderSizes, caller: remoteCaller },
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
        refreshIndex: () => this.refreshIndex(),
        emit,
        isAgent,
      }),
      ...createSearchHandlers({
        files: this.files,
        search: this.search,
        fileAccess: this.fileAccess,
        rebuildIndex: () => this.rebuildIndex(),
      }),
      ...createResourceHandlers({
        isAgent,
        remote: { service: this.remoteFiles, caller: remoteCaller },
        remoteThumbnails: { service: this.remoteThumbnails, caller: remoteCaller },
        remoteEnded: (owner, resource, code) => {
          const record = this.windows.get(owner);
          if (record?.role !== 'viewer' || record.window.isDestroyed()) return;
          if (this.isAgentDriven(owner)) return;
          sendEvent(record.window.webContents, { type: 'remote-preview-ended', resource, code });
        },
        remoteProgress: (owner, progress) => {
          const record = this.windows.get(owner);
          if (record?.role !== 'viewer' || record.window.isDestroyed()) return;
          if (this.isAgentDriven(owner)) return;
          sendEvent(record.window.webContents, { type: 'remote-preview-progress', ...progress });
        },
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
        unsaved: this.unsavedByWindow,
        emit,
      }),
      ...createNoteHandlers({
        notes: this.notes,
        receipts: this.receipts,
        reviewReceipt: (owner, file) => this.reviewPrivateTrash(owner, 'command receipt', file),
        flushes: this.flushes,
        readyWindows: () => this.readyWindows(),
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
        confirmClear: (owner, file) =>
          confirmNatively(
            windowOf(owner),
            tr('Move Journal history to the Trash?'),
            tr(
              'Move this exact file, including all recorded events, to the OS Trash:\n{file}\n\nA new empty Journal will be created. Operation receipts, consent records and other logs are kept.',
              { file },
            ),
            tr('Move to Trash'),
          ),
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
        confirmCheckpointRemoval: (owner) =>
          confirmNatively(
            windowOf(owner),
            tr('Remove this checkpoint?'),
            tr('Its saved copy is deleted and cannot be restored.'),
            tr('Remove'),
          ),
      }),
      ...createActionHandlers({ actions: this.actions }),
      ...createComparisonHandlers({
        comparisons: this.comparisons,
        duplicates: this.duplicates,
      }),
      ...createGitHandlers({
        reader: this.git,
        worktrees: this.worktrees,
        reviews: this.gitReviews,
        actions: this.gitActions,
        resources: this.resources,
        activity: this.activity,
        window: (owner) => this.gitWindow(owner),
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
      ...createRemoteTerminalHandlers({ terminals: this.remoteTerminals, caller: remoteCaller }),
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
        gitWindow: (owner) => this.gitWindow(owner),
        isViewer: (owner) => this.windows.get(owner)?.role === 'viewer',
        isSettings,
        originID: (owner) => this.windows.get(owner)?.originID,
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
        changeAccess: (request, owner) => this.changeAgentAccess(request, owner),
      }),
      speech: ([request], owner) => this.speech.request(request, owner),
      fabrication: ([request], owner) => this.fabrication.request(request, owner),
      createTask: ([input], owner) => this.taskRequests.create(input, owner),
      chooseFolder: (args, senderID) => this.chooseFolder(senderID, args[0], args[1]),
      // window records, the selected window and pending agent commands stay with the bridge
      reconstructionKey: async ([key]) => {
        await this.credentials.set(reconstructionCredentialID, key);
        this.settings.announce();
      },
      reconstruction: ([request], owner) => this.reconstructions.handle(owner, request),
      canvasLibrary: async ([request], owner) => {
        const document =
          request.kind === 'configure'
            ? await this.canvases.configure(
                owner,
                request.id,
                request.revision,
                request.title,
                request.enabled,
              )
            : undefined;
        return { ...(await this.canvases.library(owner)), document };
      },
      canvas: async ([request], owner) => {
        let document = await this.canvases.read(owner, request.id);
        if (request.kind === 'register-actions')
          return {
            document: await this.canvases.registerActions(
              owner,
              request.id,
              request.revision,
              request.frameID,
              request.actions,
            ),
          };
        if (request.kind === 'detach-actions')
          this.canvases.actions.detach(owner, request.id, request.frameID);
        if (request.kind === 'cancel-action') this.canvases.actions.cancel(request.id);
        if (request.kind === 'complete-action')
          this.canvases.actions.complete(
            owner,
            request.id,
            request.frameID,
            request.runID,
            request.output,
            request.error,
          );
        if (request.kind === 'invoke-action')
          return this.canvases.invoke(
            owner,
            request.id,
            request.revision,
            request.stateRevision,
            request.action,
            request.input,
            'You',
            new AbortController().signal,
          );
        if (request.kind === 'observe')
          return {
            document: await this.canvases.observe(owner, request.id, request.revision, {
              status: request.status,
              message: request.message,
            }),
          };
        if (request.kind === 'refresh-source') {
          const source = document.sources.find((item) => item.id === request.sourceID);
          if (!source?.path)
            throw new Error(
              'This is a portable snapshot. Attach the original file in Chat to use a current source.',
            );
          await this.fileAccess.require([source.path]);
          const file = await realpath(source.path);
          if (containsPath(await realpath(this.dataPath), file))
            throw new Error('Viewer private data cannot be a canvas source.');
          await this.fileAccess.require([file]);
          const inspection = await this.files.inspect(file, true, false);
          await this.canvases.source(owner, document.id, request.revision, inspection, source.id);
          document = await this.canvases.read(owner, document.id);
        }
        if (request.kind === 'save-result') {
          const saved = await this.canvases.saveResult(
            owner,
            document.id,
            request.revision,
            request.stateRevision,
            request.result,
            () =>
              saveOnce(this.fileAccess, this.windows.get(owner)?.window, {
                title: tr('Save canvas result as a new file'),
                defaultPath: path.join(document.path, canvasResultName(request.result)),
              }),
          );
          if (saved) this.emit({ type: 'folder-changed', path: path.dirname(saved) });
          return { document: await this.canvases.read(owner, document.id), saved };
        }
        if (request.kind === 'attach') {
          await this.fileAccess.require([request.path]);
          const file = await realpath(request.path);
          if (containsPath(await realpath(this.dataPath), file))
            throw new Error('Viewer private data cannot be attached to a canvas.');
          await this.fileAccess.require([file]);
          await this.canvases.attachFile(owner, document.id, file);
          document = await this.canvases.read(owner, document.id);
        }
        if (request.kind === 'model') {
          const asset = document.assets.find(
            (item) => item.id === request.assetID && /\.glb$/i.test(item.name),
          );
          if (!asset) throw new Error('Choose an attached GLB model.');
          validateReconstructedGLB(await this.canvases.assetBytes(asset));
          document = await this.canvases.write(
            owner,
            document.id,
            request.revision,
            tr('Object studio'),
            modelCanvasHTML(asset.id),
            { ...document.defaults, modelLight: 1, modelWire: false, modelBackground: '#20242c' },
          );
        }
        if (request.kind === 'preview' && document.enabled === false)
          throw new Error('Enable this tool before running it.');
        if (request.kind === 'preview')
          return {
            document,
            preview: await this.webPreviews.openCanvas(
              owner,
              'canvas:' + request.id,
              await this.canvases.files(document),
            ),
          };
        if (request.kind === 'state')
          document = await this.canvases.state(
            owner,
            request.id,
            request.revision,
            request.contentRevision,
            request.patch,
          );
        if (request.kind === 'undo')
          document = await this.canvases.undo(owner, request.id, request.revision);
        if (request.kind === 'apply')
          document = await this.canvases.apply(owner, request.id, request.revision);
        if (request.kind === 'export') {
          const folder = await this.chooseFolder(owner, document.path);
          if (folder)
            return { document, exported: await this.canvases.export(owner, request.id, folder) };
        }
        return { document };
      },
      chat: ([request], sender) => {
        const work = () => this.chats.request(request, sender, this.windows.get(sender)?.catalog);
        return request.kind === 'send' ? this.activity.send(request.id, work) : work();
      },
      bootstrap: (_args, sender) => this.bootstrap(sender),
      folderHistory: () => this.workspaceSessions.folderHistory(),
      folderCheck: ([path]) => this.checkFolderHistory(path),
      save: ([input, visitSave], sender) => this.saveWorkspaces(input, sender, visitSave),
      commandsPublish: (args, sender) => {
        const record = this.requireRecord(sender);
        record.catalog = {
          target: { ...args[0], originID: record.originID },
          commands: args[1].filter((command) => !humanDefinitionCommand(command.id)),
        };
        record.workspaceCatalog = args[2];
        record.planeOwners = args[3];
        record.ready = true;
        const paths = [
          ...record.paths.splice(0),
          ...(this.window?.webContents.id === sender ? (this.openPaths?.splice(0) ?? []) : []),
        ];
        if (paths.length) sendEvent(record.window.webContents, { type: 'open', paths });
        for (const request of record.launches.splice(0))
          sendEvent(record.window.webContents, { type: 'launch', request });
        if (this.window?.webContents.id === sender) this.selectWindow(sender);
        return;
      },
      contextPublish: (args, sender) => {
        const context: ActionContext = { ...args[0], actor: 'user' };
        this.requireRecord(sender).context = context;
        if (this.window?.webContents.id === sender) this.context = context;
        return;
      },
      agentCommandResult: (args, senderID) => {
        const request = this.agentCommands.get(args[0]);
        if (!request || request.owner !== senderID)
          throw new Error('Action acknowledgement is no longer available.');
        request.finish(args[1]);
        return;
      },
    };
  }
  private handlerTable?: ApiHandlers;
  /** Runs a method's handler with arguments its schema produced. */
  private call<K extends ApiMethod>(
    method: K,
    args: unknown,
    senderID: number,
    dispatchID?: unknown,
  ): unknown {
    let tag: string | undefined;
    if (dispatchID !== undefined) {
      if (typeof dispatchID !== 'string' || !dispatchID.length || dispatchID.length > 200)
        throw new Error('Invalid agent dispatch identifier.');
      const issued =
        this.agentCommands?.get(dispatchID)?.owner === senderID ||
        this.issuedDispatches?.get(dispatchID) === senderID;
      if (!issued) throw new Error('Invalid agent dispatch identifier.');
      tag = dispatchID;
    }
    const handler: ApiHandlers[K] = (this.handlerTable ??= this.createHandlers())[method];
    const parsed = schemas[method].parse(args) as Parameters<ApiHandlers[K]>[0];
    const record = this.windows.get(senderID);
    const target = record?.catalog?.target;
    const workspaceID = record?.workspaceID;
    const planeID =
      target && target.workspaceID === workspaceID && target.paneID !== 'none'
        ? target.paneID
        : undefined;
    const run = () =>
      this.activity.within({ windowID: record?.originID, workspaceID, planeID }, () =>
        handler(parsed, senderID),
      );
    return tag && this.requestDispatch
      ? this.requestDispatch.run({ owner: senderID, dispatchID: tag }, () => asAgent(run))
      : run();
  }
}

/** Local calendar YYYY-MM-DD for default export filenames in the person's time zone. */
export function localDateStamp(date = new Date()): string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

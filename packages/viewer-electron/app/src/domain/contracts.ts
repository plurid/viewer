import type { CodeTableRequest } from './barcodes/batch';
import type { FoundCodes, NewCodeRequest } from './barcodes/found';
import type { PlaneFolderView } from './preferences/folder-presentation';
import type { ObservationRequest, ObservationReply, WatchSummary } from './agents/observation';
import type { ZoteroRequest, ZoteroReply } from './previews/bibliography/zotero';
import type { Reference } from './previews/bibliography/reference';
import type { ReaderProblemFields } from './previews/reader-problem';
import type { CheckedFolder } from './files/folder-checks';
import type { PrivacySettingsPane } from './files/access';
import type { ArchiveClosed } from './files/archive-limits';
import type { CameraEvent, CameraReply, CameraRequest } from './files/cameras';
import type { FileViewerStatus } from './files/file-viewer';
import type {
  RemoteRequest,
  RemoteReply,
  RemoteConnectionSnapshot,
  RemoteOperationRequest,
  RemoteTrashReply,
  RemoteTrashRequest,
  RemoteInformation,
  RemoteInformationRequest,
  RemoteSearchRequest,
} from './remote/contracts';
import type { RemoteSearchBatch } from './remote/search';
import type { RemoteTerminalRequest } from './remote/terminal';
import type { WebDAVMountReply, WebDAVMountRequest } from './remote/webdav';
import type {
  RemoteClipboardReply,
  RemoteClipboardRequest,
  RemoteDragReply,
  RemoteDragRequest,
} from './remote/clipboard';
import type { WorkspaceDefinitionSource } from './workspaces/definitions/schema';
import type { DiskImageFormat } from './operations/disk-images';
import type { ArchiveFormat } from '@/domain/operations/archives';
import type { DeclaredCommandsReply } from './terminals/declared-commands';
import type { InstalledRelease } from './updates/feed';
import type {
  DeclaredStartOutcome,
  DeclaredStartPresentation,
  DeclaredStartReference,
} from './terminals/declared-starts';
import type { ObservedIdentity } from './files/item-identity';
import type { DiagnosticInput } from './diagnostics/failure';
import type { FolderVisitReply, FolderVisitSave } from './files/folder-visit-changes';
import type { NetworkSharingRequest, NetworkSharingSnapshot } from './files/network-sharing';
import type { ReconstructionRequest, ReconstructionReply } from './canvases/reconstruction';
import type { LicenseRequest, LicenseStatus } from './license/license';
import type { DialogPrompt, DialogRequest, DialogReply } from './dialogs';
import type { CanvasDocument, CanvasRequest, CanvasReply } from './canvases/document';
import type { CanvasLibraryRequest, CanvasLibraryReply } from './canvases/library';
import type { CanvasActionEvent } from './canvases/actions';
import type { PromptAnswer, PromptRequest, PromptHistoryEntry } from './command-line/prompt';
import type { SpokenAnswer, SpokenRequest } from './command-line/spoken';
import type { ModelSuggestionRequest, ModelSuggestions } from './suggestions/model';
import type { FileGuess } from './files/file-guess';
import type { FileIdentity } from './files/signatures';
import type { ClipboardContent, ClipboardPaste } from './files/clipboard';
import type { ReviewState, GitReviewRequest, GitReviewReply } from './comparison/review';
import type { WorkRequest, WorkReply } from './agents/delegation';
import type { SessionRequest, SessionReply } from './agents/sessions';
import type { NoticeRequest, NoticeState } from './agents/notices';
import type { FlushResult } from './persistence/flush';
import type { BackupRequest, BackupReply } from './persistence/backup';
import type { DiffSource } from './comparison/diff';
import type { GitRequest, GitReply, GitSource } from './comparison/git';
import type { GitActionKind, GitActionRequest, GitActionReply } from './comparison/git-actions';
import type {
  DefinitionCommandReference,
  DefinitionCommandStart,
  DefinitionCommandOutcome,
  DefinitionCommandPresentation,
} from './terminals/definition-commands';
import type { TerminalStatus } from './terminals/status';
import type { LaunchRequest, ShellCommandStatus } from './workspaces/launch';
import type {
  DefinitionCatalog,
  WorkspaceDefinitionRequest,
  WorkspaceDefinitionReply,
  WorkspaceDefinitionFileRequest,
} from './workspaces/definitions/schema';
import type { ChatRequest, ChatReply, ChatDocument } from './models/chat';
import type { WorktreeReply, WorktreeRequest } from './comparison/worktrees';
import type { AgentTaskBundle, TaskWorkflowInput, TaskWorkflowReply } from './agents/task-workflow';
import type { TransformPlan } from './operations/transforms';
import type { PDFFill } from './previews/documents/pdf-fill';
import type { OptimizationOutcome } from './operations/optimization-target';
import type { CorrectionReport } from './fabrication/plan';
import type { OptimizationRequest, OptimizationReply } from './operations/optimization-review';
import type { DocumentRequest } from './previews/documents/requests';
import type { SQLiteReply, SQLiteRequest } from './previews/data/sqlite';
import type { ImageRenditionRequest } from './previews/images/rendered';
import type { PreviewDerivationKind } from './previews/derivations';
import type { OfficeLayoutMetadata, OfficeLayoutRequest } from './previews/documents/layout';
import type { GhostscriptStatus, PostScriptInspection } from './previews/documents/postscript';
import type { PreviewHistory } from './previews/history';
import type { MediaRequest, MediaReply } from './media/documents';
import type { LayoutMode } from './layout/modes';
import type { LengthUnit } from './layout/nesting/plan';
import type { HeaderControls } from './preferences/header';
import type { FirstRunHint } from './preferences/first-run';
import type { BrowserRequest, BrowserSnapshot } from './previews/browser';
import type {
  JournalFilter,
  JournalQuery,
  JournalPage,
  JournalExportPreview,
} from './journal/events';
import type { ProviderCheckRequest, ProviderCheckResult } from './models/provider-checks';
import type { SessionKeys } from './preferences/session-keys';
import type { WorkspaceOverrides } from './preferences/overrides';
import type { Tiling } from './workspaces/tiling';
import type { TextBuffer, TextBufferSummary, TextOpening, TextVersion } from './editing/documents';
import type { NoteRequest, NoteReply } from './editing/notes';
import type { SpeechLiveEvent } from './speech/live';
import type { SpeechRecordingEvent } from './speech/recordings';
import type { UnsavedWork } from './editing/unsaved-work';
import type { SpeechRequest, SpeechReply, SpeechSessionEvent } from './speech/recognition';
import type { ReceiptRequest, ReceiptReply } from './automation/receipts';
import type { TaskArea } from './workspaces/tasks';
import type { EvidenceNavigation, SourceVersion, InspectionResult } from './files/inspection';
import type { WorkflowRequest, WorkflowReply } from './automation/workflows';
import type { WatchRule, WatchRuleRequest, WatchRuleReply } from './automation/watch-rules';
import type { RelationshipsRequest, RelationshipsReply } from './files/relationships';
import type {
  ProjectAssociation,
  ProjectLayout,
  JSONValue,
  ProjectRequest,
  ProjectReply,
} from './workspaces/project';
import type { TourReply, TourRequest } from './tours/tour';
import type { CheckProgress, FabricationReply, FabricationRequest } from './fabrication/check';
import type { LensReply, LensRequest } from './files/lenses';
import type { Collection, BasketItem, QuerySnapshot } from './workspaces/collections';
import type {
  SettingsSnapshot,
  IndexStatus,
  ActionPlan,
  IndexedQuery,
  SettingsPatch,
  IndexedResult,
  ActionRequest,
  ActionApproval,
  ActionContext,
  DocumentData,
} from './services';
import type {
  AgentProposal,
  AgentNavigation,
  CommandDescriptor,
  AgentWorkspaceSnapshot,
  ExecutionGrant,
} from './agents/requests';
import type {
  CapturedTarget,
  CustomAction,
  TerminalEvent,
  ExecutionTask,
  TerminalStart,
} from './automation/actions';
import type { FolderSizeTask, ApplicationChoices, NativeApplication } from './files/metadata';
import type { DiskUsage, DiskUsageAction } from './files/disk-usage';
import type { FileChange } from './files/changes';
import type { ComparisonRequest, ComparisonResult } from './comparison/folders';
import type { ComparisonSourcesReport } from './comparison/sources';
import type { DuplicateRequest, DuplicateResult } from './comparison/duplicates';
import type { OperationPlanRequest, OperationPlanReply } from './operations/operation-plan';
import type { CheckpointRequest, CheckpointReply } from './operations/change-plan';
import type {
  AgentAccessRequest,
  AgentAccessState,
  AgentClientRequest,
  AgentClientReply,
  AgentAudit,
} from './agents/clients';
import type { ModelDataPermission, ModelDataLevel } from './models/permissions';
import type { FileInformation, FileInformationPatch, FileTag } from './files/information';
import type { Volume } from './files/volumes';
import type { TrashSnapshot, TrashRestoreResult } from './files/trash';
import type {
  HtmlPreview,
  LocalServer,
  LocalServerAction,
  LocalServerDetail,
} from './previews/web';
import type { JobStatus } from './operations/jobs';
/** Serializable contracts shared by main, preload and renderer. */
export type FileKind = 'directory' | 'file' | 'symlink' | 'other';
export interface FileEntry {
  path: string;
  name: string;
  parent: string;
  extension: string;
  kind: FileKind;
  directory: boolean;
  size: number;
  modified: number;
  created: number;
  hidden: boolean;
  mime: string;
  identity: ObservedIdentity;
  linkTarget?: string;
  error?: string;
  /** Its contents are with iCloud or another provider, not on this Mac: opening it downloads it. */
  notDownloaded?: boolean;
  /** A folder with an icon of its own, given in Finder. */
  customIcon?: boolean;
  /** The item's Finder tags, when a folder on this Mac lists it and it has any. */
  tags?: FileTag[];
}
export interface FolderListing {
  path: string;
  parent: string;
  entries: FileEntry[];
  /** A server folder with more items than one listing holds: the rest are not in `entries`. */
  truncated?: boolean;
  /** Server items left out because their names are not text a location can carry. */
  unreadable?: number;
}
export const viewModes = ['list', 'grid', 'columns', 'gallery', 'map'] as const;
export type ViewMode = (typeof viewModes)[number];
/** What a files plane shows: a view, or Sizes, which is the plane's own and no folder's setting. */
export type ShownView = ViewMode | 'sizes';
export type SortKey = 'name' | 'modified' | 'created' | 'size' | 'kind' | 'extension';
export type ListColumn = SortKey | 'git';
export interface FolderPane {
  id: string;
  type: 'folder';
  path: string;
  mode: ViewMode;
  sort: SortKey;
  descending: boolean;
  showHidden: boolean;
  history: string[];
  historyIndex: number;
  sidebar?: PaneSidebar;
  /** Opened by Explode folder from that plane: Collapse closes it again. */
  exploded?: string;
  /** Shows what takes the space, in every folder it goes to, until another view is chosen. */
  sizes?: boolean;
  /** The files plane it is paired with, as a commander's two panels: copies and
   * moves go there; each names the other. */
  pair?: string;
  /** The pair follows each other into subfolders and back up. */
  pairSync?: boolean;
  /** The Columns preview's width the person gave this plane, saved with the workspace: it keeps
   * it in every folder it goes to, as a Finder window does. */
  previewWidth?: number;
  /** A server folder's list columns, grouping and widths, kept by the plane (`planePresentation`). */
  view?: PlaneFolderView;
}
export interface PaneSidebar {
  visible: boolean;
  width: number;
}
export interface NewRootFolderTarget {
  path?: string;
  paneID?: string;
  workspaceID?: string;
}
export interface PreviewPane {
  id: string;
  type: 'preview';
  path: string;
  /** Explicit Open another plane copies survive duplicate-preview recovery. */
  keepSeparate?: boolean;
  evidence?: EvidenceNavigation;
  reference?: { path: string; key: string };
  /** Unsaved edits to the file, kept in the profile until saved or discarded. */
  bufferID?: string;
}
/**
 * A plane of unsaved text, kept in the profile until it is saved as a file or discarded.
 * `path` is the folder Save As starts in, so every plane has a real folder, as a collection's does.
 */
export interface ScratchPane {
  id: string;
  type: 'scratch';
  path: string;
  bufferID: string;
  /** A language id from the highlighting table. */
  language?: string;
  title?: string;
}
export interface NotePane {
  id: string;
  type: 'note';
  path: string;
  documentID: string;
  title: string;
}
/** A view of a private, durable fabrication check; opening it never reruns the model. */
export interface CheckPane {
  id: string;
  type: 'check';
  path: string;
  checkID: string;
  title: string;
}
export interface SearchPane {
  id: string;
  type: 'search';
  path: string;
  query: string;
  name: string;
  /** Find File and :find follow the query. Saved names and legacy titles stay as written. */
  queryTitle?: boolean;
  allLocations: boolean;
  recursive?: boolean;
  content?: boolean;
}
export interface TerminalPane {
  id: string;
  type: 'terminal';
  path: string;
  profileID: string;
  /** Stable logical task terminal; opening another view does not replay its prior input. */
  taskSessionID?: string;
  startOnOpen?: boolean;
  definitionPlane?: number;
  /**
   * The declared command this terminal last started with, offered again while it is stopped:
   * where the entry is, never its text. Kept out of backups and of what agents read.
   */
  declared?: DeclaredStartReference;
  /** Display metadata only. Git jobs are never replayed from saved state. */
  gitAction?: GitActionKind;
}
export interface CollectionPane {
  id: string;
  type: 'collection';
  path: string;
  collectionID: string;
}
export interface DiffPane {
  id: string;
  type: 'diff';
  path: string;
  left: DiffSource;
  right: DiffSource;
  mode?: 'split' | 'unified' | 'slider' | 'onion' | 'side' | 'difference';
  bufferID?: string;
}
export interface GitChangesPane {
  id: string;
  type: 'git-changes';
  path: string;
  review?: ReviewState;
  /** Agent-created views wait for the person: Git status can execute clean filters. */
  activation?: 'manual';
}
export interface CanvasPane {
  id: string;
  type: 'canvas';
  path: string;
  canvasID: string;
  title: string;
}
export interface ToolLibraryPane {
  id: string;
  type: 'tools';
  path: string;
}
export interface ChatPane {
  id: string;
  type: 'chat';
  path: string;
  conversationID: string;
  /** Read-only transcript from an authenticated local agent adapter. */
  externalSessionID?: string;
  focusMessage?: { id: string; start: number; end: number };
}
/** A local server's folder reference; listening sockets and logs remain runtime state. */
export interface BrowserPane {
  id: string;
  type: 'browser';
  path: string;
  url: string;
  title?: string;
  serverRuntimeID?: string;
  serverPath?: string;
}
export interface MediaPane {
  id: string;
  type: 'media';
  path: string;
  draftID: string;
}
/** Photos and PDFs laid out on new pages; `path` is the folder the output is saved in. */
export interface LayoutPane {
  id: string;
  type: 'layout';
  path: string;
  sources: string[];
  mode?: LayoutMode;
  /** Pieces to nest of each source drawing, by path, given when the plane was opened. */
  quantities?: Record<string, number>;
  /** Millimetres of each source drawing, by path, given when the plane was opened. */
  thicknesses?: Record<string, number>;
}
export interface ServerPane {
  id: string;
  type: 'server';
  path: string;
  sourceIdentity?: string;
  runtimeID?: string;
}
export interface JournalPane {
  id: string;
  type: 'journal';
  path: string;
  filter: JournalFilter;
  savedFilters?: { id: string; name: string; filter: JournalFilter }[];
}
/** What needs a look across the indexed locations: one per workspace. */
export interface OverviewPane {
  id: string;
  type: 'overview';
  path: string;
}
/** Viewer's guides and reference, as this copy of Viewer holds them: one per workspace. */
export interface HelpPane {
  id: string;
  type: 'help';
  path: string;
  /** The page shown, by its place in the documentation: `guides/files.md`. */
  page: string;
}
/**
 * A live transcript: what the microphone hears, written as it is said. One per workspace. The
 * transcript is the window's and is not saved with the plane: a restored one waits for Start.
 */
export interface TranscriptPane {
  id: string;
  type: 'transcript';
  /** The folder a saved transcript is offered in. */
  path: string;
}
/**
 * The codes of the images and PDFs chosen, or of a folder's own, in one table. What was read is the
 * window's and is not saved with the plane: a restored one waits for Read Codes.
 */
export interface CodesPane {
  id: string;
  type: 'codes';
  /** The folder read, or the one the first file is in; the CSV is saved there. */
  path: string;
  /** The files chosen; absent when the folder's own are read. */
  sources?: string[];
}
export interface TaskPane {
  id: string;
  type: 'task';
  path: string;
  areaID: string;
  title: string;
}
export interface ReceiptPane {
  id: string;
  type: 'receipt';
  path: string;
  receiptID: string;
}
export type Pane =
  | TaskPane
  | ReceiptPane
  | FolderPane
  | PreviewPane
  | SearchPane
  | TerminalPane
  | CollectionPane
  | ScratchPane
  | NotePane
  | CheckPane
  | DiffPane
  | GitChangesPane
  | ChatPane
  | CanvasPane
  | ToolLibraryPane
  | ServerPane
  | BrowserPane
  | MediaPane
  | LayoutPane
  | JournalPane
  | OverviewPane
  | HelpPane
  | TranscriptPane
  | CodesPane;
/** Runtime kind catalog stays exhaustive as new plane records are added. */
export const paneTypes = {
  task: 'task',
  receipt: 'receipt',
  folder: 'folder',
  preview: 'preview',
  search: 'search',
  terminal: 'terminal',
  collection: 'collection',
  scratch: 'scratch',
  note: 'note',
  check: 'check',
  diff: 'diff',
  'git-changes': 'git-changes',
  chat: 'chat',
  canvas: 'canvas',
  tools: 'tools',
  server: 'server',
  browser: 'browser',
  media: 'media',
  layout: 'layout',
  journal: 'journal',
  overview: 'overview',
  help: 'help',
  transcript: 'transcript',
  codes: 'codes',
} as const satisfies { [Kind in Pane['type']]: Kind };
export interface Workspace {
  id: string;
  name: string;
  definition?: {
    key: string;
    basis: string;
    source?: WorkspaceDefinitionSource;
    planes?: Record<string, number>;
  };
  panes: Pane[];
  roots: string[];
  /** Private task context persists independently of open views. Never exported in a project. */
  taskAreas?: TaskArea[];
  activePane?: string;
  arrangement: Record<string, string>;
  project?: ProjectAssociation;
  layout?: ProjectLayout;
  /** Private remount generation for an explicit project reload. */
  epoch?: number;
  collections?: Collection[];
  basket?: BasketItem[];
  /** This workspace's space colour, `#rrggbb`, over the general one. */
  spaceColor?: string;
  /** This workspace's own chrome and space settings over the general ones. */
  overrides?: WorkspaceOverrides;
  /** Presentation profile used when this workspace is entered. */
  profileID?: string;
  /** Planes tiled as tmux's panes: kept in their layout as the window resizes. */
  tiling?: Tiling;
}
/** Current saved-state format. Increment with a compatible migration and preserved input. */
export const CURRENT_STATE_VERSION = 13 as const;
/** The interface's colour scheme. */
export type Look = 'dark' | 'light';
export interface SavedState {
  version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | typeof CURRENT_STATE_VERSION;
  previewStates?: Record<string, Record<string, JSONValue>>;
  /** Bounded, private file view positions, independent of disposable plane IDs. */
  previewHistory?: PreviewHistory;
  preferencesRevision?: number;
  workspaces: Workspace[];
  activeWorkspace: string;
  /** Last use of each workspace, shared by all windows. */
  workspaceVisits?: Record<string, number>;
  openWindows?: string[];
  favorites: { name: string; path: string }[];
  recents: string[];
  /** Files opened or saved in Viewer, the latest first; never told to an agent. */
  recentFiles?: string[];
  /** The profile applied, and the values it replaced, to leave it again. */
  profile?: { id: string; previous: Record<string, JSONValue> };
  /** Explicit presentation choices restored only in their owning workspace window. */
  windowProfiles?: Record<string, { id: string; previous: Record<string, JSONValue> }>;
  /** Local folder history for Go to folder and the palette, kept with recents. */
  visits?: Record<string, { count: number; last: number }>;
  /** Lines run from the command line, the latest first. */
  lineHistory?: string[];
  /** Requests and reviewed answers, retained privately without replaying a model request. */
  promptHistory?: PromptHistoryEntry[];
  look: Look;
  ui?: UIPreferences;
}
export type SidebarSection = 'locations' | 'favorites' | 'recents' | 'files';
export type MinimapCorner = 'automatic' | 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';

export interface UIPreferences {
  /** preferences/ui.ts `uiPreferencesVersion`. */
  version: 4;
  sidebar: {
    visible: boolean;
    inNewPlanes: boolean;
    width: number;
    order: SidebarSection[];
    collapsed: SidebarSection[];
    locations: string[];
    hidden: string[];
    labels: Record<string, string>;
  };
  /** Viewer's title bar: hidden, it comes back while the pointer is at the window's top. */
  titlebar: {
    visible: boolean;
    navigation: boolean;
    newPlane: boolean;
    operations: boolean;
    voice: boolean;
    commands: boolean;
  };
  space: {
    toolbar: boolean;
    minimap: boolean;
    /** With `minimap`, it shows only once the space holds 3 or more planes. */
    minimapAuto: boolean;
    minimapCorner: MinimapCorner;
    viewcube: boolean;
    origin: boolean;
    planeHeaders: boolean;
    dragging: boolean;
    resizing: boolean;
    opening: 'face-on' | 'pair' | 'dock';
    /** What the space shows behind the planes: its colour, or what is behind the window. */
    backdrop: 'opaque' | 'blur' | 'clear';
    /** How much of the space's colour is drawn over what is behind, in percent. */
    backdropOpacity: number;
    /** The space's grid lines. */
    grid: boolean;
    /** The space's colour, `#rrggbb`; empty follows the appearance. A workspace may have its own. */
    color: string;
    /** Which plane header buttons show (preferences/header.ts). */
    headerControls: HeaderControls;
  };
  list: {
    visible: Record<Exclude<ListColumn, 'name'>, boolean>;
    /** A zero name width fills the space left by the metadata columns. */
    widths: Record<ListColumn, number>;
    wrapNames: boolean;
    order?: ListColumn[];
  };
  /** The Layout plane: what nesting measures lengths in. */
  layout: {
    units: LengthUnit;
  };
  recentCommands: string[];
  /** Commands chosen for each kind of selection (`renderer/commands/suggestions.ts`), most
   * recent first: what a person keeps choosing for PDFs is suggested for PDFs. */
  suggestionHistory?: Record<string, string[]>;
  /** Insight cards dismissed in each folder (`domain/suggestions/insights.ts`): folder path to
   * insight ids, the latest folder last. */
  insightsDismissed?: Record<string, string[]>;
  /** A new profile's first-run hint (`domain/preferences/first-run.ts`); absent, it never shows. */
  firstRunHint?: FirstRunHint;
}
export type TextEditCommand = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll';
export interface Bootstrap {
  /** The hidden QA runtime or `pnpm try` (desktop/bridge.ts `sampleHome`): both read the command
   * list. */
  qaRuntime?: boolean;
  definitions?: DefinitionCatalog;
  agentDriven?: boolean;
  checkedFolders?: string[];
  folderHistoryRevision?: number;
  folderClearRevision?: number;
  networkSharingAvailable?: boolean;
  /** This build connects to servers over SSH (ADR 0023): the direct download, for a person. */
  serversAvailable?: boolean;
  /** This copy of Viewer can transcribe live audio. */
  liveInputAvailable?: boolean;
  /** This copy's version and build: Help opens what it does not hold at that release on the web. */
  release?: InstalledRelease;
  license?: LicenseStatus;
  gitActionsAvailable?: boolean;
  launches?: LaunchRequest[];
  freshSession?: boolean;
  home: string;
  platform: 'darwin' | 'win32' | 'linux';
  locations: { name: string; path: string }[];
  state: SavedState | null;
  openPaths: string[];
  recovery?: string;
  settings?: SettingsSnapshot;
}
export type OperationKind =
  | 'copy'
  | 'move'
  | 'transfer'
  | 'duplicate'
  | 'alias'
  | 'rename'
  | 'mkdir'
  | 'mkfile'
  | 'trash'
  | 'compress'
  /** Files added to the archive `name` in `destination`, which goes to the Trash as it was. */
  | 'archive-add'
  | 'extract'
  | 'convert'
  /** A disk image made from a folder, which is read and never changed. */
  | 'disk-image'
  /** A copy into a folder only an administrator can change. It never replaces an item. */
  | 'admin-copy'
  /** A text save over an existing file, its previous version moved to the Trash. */
  | 'rewrite';
/** Quick actions. Each creates a new file; sources are never changed. `office-pdf` saves an Office
 * document as the PDF the Office engine lays out. */
export const imageConversions = [
  'rotate-left',
  'rotate-right',
  // the turn a picture's view can save, besides the quick actions' quarters
  'rotate-180',
  'jpeg',
  'png',
  'pdf',
  'office-pdf',
] as const;
export type ImageConversion = (typeof imageConversions)[number];
export interface ArchiveLock {
  state: 'open' | 'locked';
  first: string;
}
export interface OperationRequest {
  kind: OperationKind;
  sources: string[];
  destination?: string;
  name?: string;
  /** Required for `convert`. */
  conversion?: ImageConversion;
  /** Required for `disk-image`. */
  imageFormat?: DiskImageFormat;
  /** What `compress` makes; a ZIP when it is not given. */
  archiveFormat?: ArchiveFormat;
  /** Names a password the desktop holds in memory for one job (`ArchivePasswords`). */
  passwordTicket?: string;
  transform?: TransformPlan;
  /** Desktop-owned candidate capabilities; ordinary operation IPC cannot supply these. */
  preparedTransforms?: { path: string; id: string }[];
  /** The desktop pins a batch output folder so a later link/replacement cannot redirect it. */
  reviewedDestination?: { path: string; identity: string };
  /** Source versions captured in a reviewed plan; checked again when queued work starts. */
  expectedSources?: { path: string; version: SourceVersion }[];
  /** A reviewed folder's contents (`outputProof`), set by the desktop for an agent's approved Trash;
   * checked again inside the claim that moves the folder. */
  expectedContents?: { path: string; proof: string }[];
  /** A text save's content, recorded by hash and length only: the text itself is never journaled,
   * so a save is not offered for Redo. */
  textSHA256?: string;
  textBytes?: number;
  /** A clipboard picture's encoded length; its bytes stay in memory and cannot be redone. */
  imageBytes?: number;
}
/** The operations a renderer may start; a text save (`rewrite`) belongs to the editing service. */
export const rendererOperationKinds = [
  'copy',
  'move',
  'transfer',
  'duplicate',
  'alias',
  'rename',
  'mkdir',
  'mkfile',
  'trash',
  'compress',
  'archive-add',
  'extract',
  'convert',
  'disk-image',
  'admin-copy',
] as const satisfies readonly OperationKind[];
export type RendererOperationKind = (typeof rendererOperationKinds)[number];
/** What `operate` accepts from a renderer: the desktop supplies the reviewed and prepared fields. */
export type RendererOperationRequest = Pick<
  OperationRequest,
  | 'sources'
  | 'destination'
  | 'name'
  | 'conversion'
  | 'imageFormat'
  | 'archiveFormat'
  | 'transform'
  | 'expectedSources'
> & {
  kind: RendererOperationKind;
  /** For one archive, new or to extract. It goes no further than the desktop's memory. */
  password?: string;
};
export type CollisionDecision = 'skip' | 'keep-both' | 'replace' | 'cancel';
export interface Collision {
  source: string;
  destination: string;
  /** False when preserving the existing item is mandatory. */
  replaceable?: boolean;
  requiresTrashReview?: boolean;
}
export interface OperationJob {
  /** Asked to stand still; it stops after the block it is at, and Resume goes on from there. */
  paused?: boolean;
  /** Hidden from the operations panel; its receipt and Undo remain available. */
  dismissed?: boolean;
  progress?: number;
  detail?: string;
  id: string;
  revision: number;
  kind: OperationKind;
  status: JobStatus;
  sources: string[];
  destination?: string;
  current?: string;
  bytesDone: number;
  bytesTotal: number;
  itemsDone: number;
  itemsTotal: number;
  completed: {
    source: string;
    destination?: string;
    inputBytes?: number;
    outputBytes?: number;
    optimized?: boolean;
    targetSize?: OptimizationOutcome;
    /** What a corrected drawing measured before and after. */
    correction?: CorrectionReport;
  }[];
  errors: { path: string; message: string }[];
  errorCount: number;
  collision?: Collision;
  undoable: boolean;
  /** Order of the last Undo or Redo offer, independent of notifications and list position. */
  historyOrder?: number;
  /** Set after Undo until another operation starts; Redo runs it again as a new job. */
  redoable?: boolean;
  recovery?: { source: string; destination?: string; staging?: string };
  /** Sources of a copy its folder refused, which an administrator could still make. */
  refused?: string[];
}
export interface OperationProgress {
  progress?: number;
  detail?: string;
  id: string;
  revision: number;
  current?: string;
  bytesDone: number;
  bytesTotal: number;
  itemsDone: number;
  itemsTotal: number;
  errorCount: number;
}
export interface SearchRequest {
  id: string;
  root: string;
  query: string;
  showHidden: boolean;
}
export interface SearchBatch {
  error?: string;
  id: string;
  entries: FileEntry[];
  done: boolean;
  visited: number;
  errors: number;
  truncated: boolean;
}
export interface Resource {
  office?: OfficeLayoutMetadata;
  derivation?: { kind: PreviewDerivationKind; decoder: string; pages?: number };
  dimensions?: { width: number; height: number };
  id: string;
  url: string;
  entry: FileEntry;
  /** A large file on a server, read only in the ranges its reader asks for at `url`. */
  ranged?: boolean;
}
export interface ResourceRead {
  text: string;
  truncated: boolean;
  binary: boolean;
}
export interface ArchiveEntry {
  name: string;
  size: number;
  directory: boolean;
  previewable: boolean;
  /** Why a file stays closed, when its archive says: encryption, its compression, its size. */
  closed?: ArchiveClosed;
}
export interface ArchiveListing {
  entries: ArchiveEntry[];
  truncated: boolean;
}
export type DesktopEvent =
  | { type: 'remote'; connections: RemoteConnectionSnapshot[] }
  /** A server file read in ranges can be read no more: it changed or went (`code` says which).
   * Only the window of the person that holds it hears it. */
  | { type: 'remote-preview-ended'; resource: string; code: string }
  /** How far a server file's copy on this Mac has come: `resource` names what the plane holds (its
   * request, then its resource), and releasing `cancel` stops the copy. No path is given. Only the
   * window of the person that asked for it hears it. */
  | {
      type: 'remote-preview-progress';
      resource: string;
      cancel: string;
      done: number;
      total: number;
    }
  | { type: 'terminal-authority'; agentDriven: boolean }
  | { type: 'workspace-definitions'; catalog: DefinitionCatalog }
  | { type: 'license'; status: LicenseStatus }
  | { type: 'dialog'; prompt: DialogPrompt | null }
  | { type: 'speech-changed' }
  | { type: 'speech'; event: SpeechSessionEvent }
  | { type: 'speech-live'; event: SpeechLiveEvent }
  | { type: 'speech-recording'; event: SpeechRecordingEvent }
  | { type: 'prepare-note-trash'; id: string; token: string }
  | { type: 'note-trash-finished'; id: string; trashed: boolean }
  | { type: 'note-changed'; id: string; revision: number }
  | { type: 'receipt-changed'; id: string }
  | { type: 'browser'; browser: BrowserSnapshot }
  | { type: 'journal-changed' }
  | { type: 'local-servers'; servers: LocalServer[] }
  | { type: 'chat'; document: ChatDocument }
  | { type: 'canvas'; document: CanvasDocument }
  | { type: 'canvas-action'; event: CanvasActionEvent }
  | { type: 'observation'; watch?: WatchSummary }
  | { type: 'agent-work'; id: string; active: number }
  | { type: 'agent-session'; id: string }
  /** What Settings shows about notifications has changed: a watch stopped, or macOS refused one. */
  | { type: 'agent-notices' }
  /** The person clicked a notification about this project: Agent Runs… for one of Viewer's runs,
   * else Agent Sessions…. Only the window brought forward gets it. */
  | { type: 'agent-notice-opened'; directory: string; runs: boolean }
  | { type: 'launch'; request: LaunchRequest }
  /** Only the window with Import from Phone or Camera open hears it. */
  | { type: 'camera'; event: CameraEvent }
  | {
      type: 'workspaces';
      state: SavedState;
      visitSaveID?: string;
      folderHistoryRevision?: number;
      folderClearRevision?: number;
      folderClearID?: string;
      folderAliases?: Record<string, string>;
      checkedFolders?: string[];
    }
  | { type: 'watch-rule'; rule: WatchRule }
  /** Settings shows this setting: a command for a setting the workspace does not change itself. */
  | { type: 'settings-focus'; path?: string }
  /** ⌘Q was pressed once: a second press within `duration` milliseconds quits. */
  | { type: 'quit-hint'; duration: number }
  /** A trackpad's rotation over the window (macOS): degrees since the last report,
   * counterclockwise; 0 once the fingers lift. Only the window it happened in gets it. */
  | { type: 'rotate-gesture'; rotation: number }
  /** The window is being dragged by its title bar: an open menu closes, as on macOS. */
  | { type: 'window-moved' }
  | { type: 'service-error'; service: string; message: string }
  | { type: 'agent-proposal'; proposal: AgentProposal }
  | { type: 'agent-task'; id: string; bundle: AgentTaskBundle; deadline: number }
  | {
      type: 'agent-command';
      id: string;
      command: string;
      target: CapturedTarget;
      navigation?: AgentNavigation;
      /** Epoch milliseconds: main stops waiting just after. */
      deadline: number;
      /** A custom action's executor as it was reviewed. */
      executor?: CustomAction['executor'];
    }
  | { type: 'terminal'; event: TerminalEvent }
  | { type: 'execution'; task: ExecutionTask }
  | { type: 'folder-size'; task: FolderSizeTask }
  | { type: 'settings'; snapshot: SettingsSnapshot }
  | { type: 'session-keys'; session: SessionKeys }
  | { type: 'model-permission'; providerID: string }
  | { type: 'file-access'; path: string; resources?: string[] }
  | { type: 'index'; status: IndexStatus }
  | { type: 'action'; plan: ActionPlan }
  | { type: 'file-changes'; changes: FileChange[]; folderHistoryRevision?: number }
  | { type: 'folder-changed'; path: string }
  | { type: 'comparison-sources'; report: ComparisonSourcesReport }
  | { type: 'lens-changed'; folder: string }
  | { type: 'watch-error'; path: string; message: string; code?: string }
  | { type: 'search'; batch: SearchBatch }
  /** A search on a server's report, sent only to the window that asked for it. */
  | { type: 'remote-search'; batch: RemoteSearchBatch }
  | { type: 'job'; job: OperationJob }
  | { type: 'job-progress'; progress: OperationProgress }
  /** A running laser-job check's step, sent only to the window running it. */
  | { type: 'fabrication'; progress: CheckProgress }
  | { type: 'open'; paths: string[] }
  | { type: 'command'; command: string }
  | { type: 'flush' | 'flush-workspace' | 'flush-documents'; token: string }
  | { type: 'flush-settings'; token: string };
export interface ViewerAPI {
  remote(request: RemoteRequest): Promise<RemoteReply>;
  remoteTrash(request: RemoteTrashRequest): Promise<RemoteTrashReply>;
  /** Starts a file operation on a server. Answers with its job, which joins the others. */
  remoteOperate(request: RemoteOperationRequest): Promise<string>;
  /** What a server says of one item, for Get Info. */
  remoteInformation(request: RemoteInformationRequest): Promise<RemoteInformation>;
  /** Starts or stops a search for names under a server folder; its reports come as events. */
  remoteSearch(request: RemoteSearchRequest): Promise<void>;
  license(request: LicenseRequest): Promise<LicenseStatus | undefined>;
  dialog(request: DialogRequest): Promise<DialogReply>;
  speech(request: SpeechRequest): Promise<SpeechReply>;
  createTask(input: TaskWorkflowInput): Promise<TaskWorkflowReply>;
  optimization(request: OptimizationRequest): Promise<OptimizationReply>;
  notes(request: NoteRequest): Promise<NoteReply>;
  observeRegion(request: ObservationRequest): Promise<ObservationReply>;
  agentWork(request: WorkRequest): Promise<WorkReply>;
  agentSessions(request: SessionRequest): Promise<SessionReply>;
  receipts(request: ReceiptRequest): Promise<ReceiptReply>;
  pdfInspect(file: string): Promise<{ pages: number; version: SourceVersion }>;
  choosePDFs(): Promise<string[]>;
  imageInspect(
    file: string,
  ): Promise<{ width: number; height: number; alpha: boolean; preview: Resource }>;
  media(request: MediaRequest): Promise<MediaReply>;
  browser(request: BrowserRequest): Promise<BrowserSnapshot | void>;
  journalQuery(query: JournalQuery): Promise<JournalPage>;
  journalExportPreview(query: JournalQuery): Promise<JournalExportPreview>;
  journalExport(id: string): Promise<boolean>;
  journalClear(): Promise<boolean>;
  /** `message`, one message of a mailbox, whose HTML body is the page. */
  htmlPreview(resourceID: string, message?: number): Promise<HtmlPreview>;
  htmlPreviewClose(id: string): Promise<void>;
  localServerStart(root: string, paneID: string, sourceIdentity?: string): Promise<LocalServer>;
  localServers(): Promise<LocalServer[]>;
  localServerInspect(id: string): Promise<LocalServerDetail>;
  localServerAction(id: string, action: LocalServerAction): Promise<void>;
  chat(request: ChatRequest): Promise<ChatReply>;
  canvas(request: CanvasRequest): Promise<CanvasReply>;
  canvasLibrary(request: CanvasLibraryRequest): Promise<CanvasLibraryReply>;
  reconstruction(request: ReconstructionRequest): Promise<ReconstructionReply>;
  reconstructionKey(key: string): Promise<void>;
  shellCommand(action: 'status' | 'install' | 'uninstall'): Promise<ShellCommandStatus>;
  hotkeyStatus(): Promise<{ registered: boolean; shortcut: string; problem?: string }>;
  restoreWindow(): Promise<void>;
  workspaceClaim(id: string): Promise<boolean>;
  workspaceDefinitions(request: WorkspaceDefinitionRequest): Promise<WorkspaceDefinitionReply>;
  workspaceDefinitionFile(request: WorkspaceDefinitionFileRequest): Promise<DefinitionCatalog>;
  newWindow(): Promise<void>;
  git(request: GitRequest): Promise<GitReply>;
  gitWorktrees(request: WorktreeRequest): Promise<WorktreeReply>;
  gitReview(request: GitReviewRequest): Promise<GitReviewReply>;
  gitResource(source: GitSource): Promise<Resource>;
  gitAction(request: GitActionRequest): Promise<GitActionReply>;
  watchRules(request: WatchRuleRequest): Promise<WatchRuleReply>;
  relationships(request: RelationshipsRequest): Promise<RelationshipsReply>;
  workflow(request: WorkflowRequest): Promise<WorkflowReply>;
  querySnapshot(query: IndexedQuery): Promise<QuerySnapshot>;
  compare(request: ComparisonRequest): Promise<ComparisonResult | null>;
  /** Reports identical files; it never removes anything. */
  duplicates(request: DuplicateRequest): Promise<DuplicateResult | null>;
  operationPlan(request: OperationPlanRequest): Promise<OperationPlanReply>;
  checkpoints(request: CheckpointRequest): Promise<CheckpointReply>;
  inspect(file: string, content?: boolean, ocr?: boolean): Promise<InspectionResult>;
  project(request: ProjectRequest): Promise<ProjectReply>;
  /** A `.viewer-tour.jsonc` file: read to play it, or saved after recording; a stop's file. */
  tour<R extends TourRequest>(request: R): Promise<TourReply<R>>;
  /** A laser job's check: its inventory, the model's answer graded, and its end. */
  fabrication(request: FabricationRequest): Promise<FabricationReply>;
  /** Folder lenses: groups and places for a folder's items, which never move them. */
  lens(request: LensRequest): Promise<LensReply>;
  commandsPublish(
    target: CapturedTarget,
    commands: CommandDescriptor[],
    workspaces?: AgentWorkspaceSnapshot,
    /** Private active-workspace ownership; not part of agent discovery. */
    planeOwners?: Record<string, string>,
  ): Promise<void>;
  agentCommandResult(id: string, error?: string): Promise<void>;
  agentReviewList(): Promise<AgentProposal[]>;
  agentReview(id: string, approve: boolean): Promise<void>;
  agentGrants(): Promise<ExecutionGrant[]>;
  agentClients(request: AgentClientRequest): Promise<AgentClientReply>;
  agentAudit(clientID?: string): Promise<AgentAudit[]>;
  agentStop(clientID: string): Promise<void>;
  agentGrant(
    actionID: string,
    root: string,
    capability: ExecutionGrant['capability'],
    allow: boolean,
    clientID?: string,
  ): Promise<void>;
  configOpen(): Promise<void>;
  configValidate(): Promise<SettingsSnapshot>;
  configTransfer(kind: 'import' | 'export'): Promise<SettingsSnapshot>;
  backup(request: BackupRequest): Promise<BackupReply>;
  /** Writes a removed config.jsonc back from the settings in effect. */
  configRestore(): Promise<SettingsSnapshot>;
  /** Lets actions agents start send a provider's approved data too, or no longer; Settings only. */
  providerPermissionAgents(id: string, endpoint: string, allow: boolean): Promise<void>;
  /** Remembers the Settings window's category, privately. */
  settingsCategory(category: string): Promise<void>;
  /** The shared agent connection's approved access; Settings only. */
  agentAccess(request: AgentAccessRequest): Promise<AgentAccessState>;
  /** Which clients' conversations Viewer watches for a finished turn, and a test notification;
   * Settings only. */
  agentNotices(request: NoticeRequest): Promise<NoticeState>;
  terminalApplication(): Promise<{ name: string; path: string; running: boolean }>;
  terminalExternal(cwd: string, tmux: boolean): Promise<void>;
  terminalStart(
    request: TerminalStart,
    definition?: DefinitionCommandReference,
  ): Promise<void | DefinitionCommandOutcome>;
  terminalStartAll(items: DefinitionCommandStart[]): Promise<DefinitionCommandOutcome[]>;
  terminalRunning(request: TerminalStart): Promise<boolean>;
  terminalStatus(request: TerminalStart, wait?: boolean): Promise<TerminalStatus>;
  terminalDefinitionCommand(
    request: TerminalStart,
    reference: DefinitionCommandReference,
  ): Promise<DefinitionCommandPresentation>;
  terminalCount(workspaceID: string): Promise<number>;
  terminalWrite(id: string, data: string): Promise<void>;
  terminalResize(id: string, cols: number, rows: number): Promise<void>;
  terminalAck(id: string, bytes: number): Promise<void>;
  terminalClose(id: string): Promise<void>;
  /** Starts a terminal plane's shell on a server; input, size and close are the terminal's own. */
  remoteTerminal(request: RemoteTerminalRequest): Promise<void>;
  customExecute(
    actionID: string,
    target: CapturedTarget,
    values?: Record<string, string>,
    /** The selected definition must still match the desktop copy that supplies the program. */
    expectedAction?: CustomAction,
  ): Promise<string>;
  runCommand(script: string, target: CapturedTarget): Promise<string>;
  declaredCommands(directory: string): Promise<DeclaredCommandsReply>;
  /** What a stopped terminal's remembered declared command would run now. */
  terminalDeclaredCommand(
    request: TerminalStart,
    reference: DeclaredStartReference,
  ): Promise<DeclaredStartPresentation>;
  /** Starts a terminal with a command its folder declares, after a one-time native approval. */
  terminalDeclaredStart(
    request: TerminalStart,
    reference: DeclaredStartReference,
  ): Promise<DeclaredStartOutcome>;
  commandDraft(request?: { script: string; name: string }): Promise<CustomAction | undefined>;
  executionList(): Promise<ExecutionTask[]>;
  executionCancel(id: string): Promise<void>;
  bootstrap(): Promise<Bootstrap>;
  /** Opens Settings; with a setting's path, at that setting. */
  openSettings(focus?: string): Promise<void>;
  settingsGet(): Promise<SettingsSnapshot>;
  settingsPatch(patches: SettingsPatch[], revision: number): Promise<SettingsSnapshot>;
  /** `>` in the palette: a request in words, answered with a line to review. */
  promptLine(request: PromptRequest): Promise<PromptAnswer>;
  /** A spoken request, answered with a plan of command IDs the window checks before any runs. */
  promptPlan(request: SpokenRequest): Promise<SpokenAnswer>;
  /** Cancels a request in words or a spoken one. */
  promptCancel(id: string): Promise<void>;
  /** The prompt model's picks for a folder's kinds of file, when Settings allows it. */
  modelSuggestions(request: ModelSuggestionRequest): Promise<ModelSuggestions>;
  /** `:bind` and `:alias` of this session: kept in memory until quit. */
  sessionKeys(): Promise<SessionKeys>;
  sessionKeysSet(session: SessionKeys): Promise<SessionKeys>;
  /** Writes the session's bindings into config.jsonc, from Settings only. */
  sessionKeysKeep(): Promise<SettingsSnapshot>;
  sessionKeysDiscard(): Promise<SessionKeys>;
  providerCredential(id: string, key: string): Promise<void>;
  providerModels(id: string): Promise<string[]>;
  providerCheck(request: ProviderCheckRequest): Promise<ProviderCheckResult>;
  providerPermissionGet(id: string): Promise<ModelDataPermission | null>;
  /** The prompt model's guess at a file from its name, size and first 64 bytes. */
  identifyFile(file: string): Promise<FileGuess>;
  providerPermissionSet(id: string, endpoint: string, level: ModelDataLevel | null): Promise<void>;
  indexStatus(): Promise<IndexStatus>;
  indexedQuery(query: IndexedQuery): Promise<IndexedResult>;
  indexRebuild(): Promise<void>;
  actionStart(request: ActionRequest): Promise<string>;
  actionGet(id: string): Promise<ActionPlan>;
  actionList(): Promise<ActionPlan[]>;
  actionApply(approval: ActionApproval): Promise<void>;
  actionCancel(id: string): Promise<void>;
  actionUndo(id: string): Promise<void>;
  actionRecover(id: string): Promise<void>;
  actionExportSummary(id: string, destination: string): Promise<void>;
  agentToken(): Promise<string>;
  contextPublish(context: ActionContext): Promise<void>;
  /** A picture's thumbnail as a data URL; a server's stops when `release(requestID)` is called. */
  thumbnail(path: string, size: number, requestID?: string): Promise<string>;
  /** Finder's icon for an application bundle, as a data URL. */
  appIcon(path: string, size: 'small' | 'large'): Promise<string>;
  /** Records a renderer failure in the local diagnostic log; nothing is sent anywhere. */
  diagnosticReport(detail: DiagnosticInput): Promise<void>;
  document(id: string, request?: DocumentRequest): Promise<DocumentData>;
  cancelDocument(id: string, requestID: string): Promise<void>;
  /** Reads a previewed file as `extension` once its own first bytes say it is one: Show as, for a
   * file whose name does not say its format. */
  resourceFormat(id: string, extension: string): Promise<Resource>;
  list(path: string): Promise<FolderListing>;
  /** One item; `tagged` reads its Finder tags too, for a list that shows them. */
  stat(path: string, tagged?: boolean): Promise<FileEntry>;
  networkSharing(request: NetworkSharingRequest): Promise<NetworkSharingSnapshot>;
  fileInformation(path: string): Promise<FileInformation>;
  fileInformationUpdate(
    path: string,
    revision: string,
    patch: FileInformationPatch,
  ): Promise<FileInformation>;
  chooseFolder(defaultPath?: string, native?: boolean): Promise<string | null>;
  reveal(path: string): Promise<void>;
  openExternal(path: string): Promise<void>;
  /** Opens a web or email address in the person's browser or mail app; other schemes are refused. */
  openAddress(address: string): Promise<void>;
  /** What a file's first bytes are, by signature; null for text or an unknown signature. */
  /** The file's SHA-256 in hexadecimal; `checksumCancel` with the same ID stops the read. */
  checksum(path: string, requestID: string): Promise<string>;
  checksumCancel(requestID: string): Promise<void>;
  /** Download Now: resolves when iCloud, or another provider, has put every file on this Mac. */
  download(paths: string[], requestID: string): Promise<void>;
  downloadCancel(requestID: string): Promise<void>;
  fileIdentity(path: string): Promise<FileIdentity | null>;
  /** Asks macOS to mount a network share; it shows its own sign-in. */
  connectServer(address: string): Promise<void>;
  /**
   * Mounts an https:// WebDAV address through macOS, which asks for the name and password, and
   * says where the volume is; or cancels this window's mount in progress, answering nothing.
   */
  remoteMount(request: WebDAVMountRequest): Promise<WebDAVMountReply | undefined>;
  /** Phones and cameras, for the window that has their import open; `camera` events answer too. */
  camera(request: CameraRequest): Promise<CameraReply>;
  /**
   * Copies items on a server for a later paste, says what is copied there, or pastes what is
   * copied, of a server or of this Mac, as one job of File Operations. The person's windows only.
   */
  remoteClipboard(request: RemoteClipboardRequest): Promise<RemoteClipboardReply>;
  /** A drag of server items: held under its token while it goes on, and dropped as one job. */
  remoteDrag(request: RemoteDragRequest): Promise<RemoteDragReply>;
  /** Files under `roots` carrying a Finder tag, found through Spotlight. */
  taggedFiles(tag: string, roots: string[]): Promise<FileEntry[]>;
  nativeFilePanel(kind: 'preview' | 'share', paths: string[]): Promise<void>;
  applications(paths: string[]): Promise<ApplicationChoices>;
  chooseApplication(): Promise<NativeApplication | null>;
  /** A listed application's own icon, as a data URL (Open With rows). */
  applicationIcon(id: string): Promise<string>;
  /** Whether another app's Show in Finder comes to Viewer. */
  fileViewer(action: 'status' | 'on' | 'off'): Promise<FileViewerStatus>;
  /** Shows or hides the window's close, minimise and zoom buttons, with a hidden title bar. */
  windowButtons(visible: boolean): Promise<void>;
  openWith(paths: string[], applicationID: string): Promise<void>;
  /** The app macOS opens this kind of file with from now on; resolves with the one it replaced. */
  alwaysOpenWith(paths: string[], applicationID: string): Promise<NativeApplication | null>;
  folderSizeStart(paths: string[]): Promise<FolderSizeTask>;
  folderSizeGet(id: string): Promise<FolderSizeTask>;
  folderSizeCancel(id: string): Promise<void>;
  /** What a folder on this Mac takes on disk, and each item in it. */
  diskUsage(action: DiskUsageAction, folder: string): Promise<DiskUsage>;
  watch(path: string, subscriber: string): Promise<void>;
  unwatch(subscriber: string): Promise<void>;
  search(request: SearchRequest): Promise<void>;
  cancelSearch(id: string): Promise<void>;
  operate(request: RendererOperationRequest): Promise<string>;
  /** Whether an archive needs a password, or still does with this one. */
  /** Whether an archive needs a password, or this one opens it, and the file that opens it: the
   * first part of a split archive for any of its parts. */
  archiveLock(path: string, password?: string): Promise<ArchiveLock>;
  /** Saves a filled and marked copy beside a PDF, as an operation with Undo. */
  pdfFill(request: { path: string; version: SourceVersion; fill: PDFFill }): Promise<string>;
  jobs(): Promise<OperationJob[]>;
  dismissJobs(ids: string[]): Promise<void>;
  cancelJob(id: string): Promise<void>;
  /** Holds a copy or a move where it is, or lets it go on. */
  pauseJob(id: string, paused: boolean): Promise<void>;
  resolveCollision(
    id: string,
    decision: CollisionDecision,
    applyAll: boolean,
    revision: number,
  ): Promise<void>;
  undo(id: string): Promise<void>;
  /** Starts an undone operation again; resolves with the new job ID. */
  redo(id: string): Promise<string>;
  resource(path: string, requestID?: string): Promise<Resource>;
  read(id: string, limit?: number): Promise<ResourceRead>;
  release(id: string): Promise<void>;
  archive(id: string): Promise<ArchiveListing>;
  archiveEntry(id: string, name: string): Promise<Resource>;
  /** A previewed SQLite file's tables, or a page of a table's rows, read without changing it. */
  sqlite(id: string, request: SQLiteRequest): Promise<SQLiteReply>;
  /** A system-rendered image of a granted file Chromium cannot decode. */
  imageRendition(id: string, request?: ImageRenditionRequest): Promise<Resource>;
  videoRendition(id: string, requestID: string): Promise<Resource>;
  officeLayout(id: string, request: OfficeLayoutRequest): Promise<Resource>;
  inspectPostscript(id: string, requestID: string): Promise<PostScriptInspection>;
  zotero(request: ZoteroRequest): Promise<ZoteroReply>;
  lookupMetadata(identifier: string, requestID: string): Promise<Reference>;
  cancelMetadata(requestID: string): Promise<void>;
  postscriptStatus(): Promise<GhostscriptStatus>;
  renderPostscript(id: string, requestID: string): Promise<Resource>;
  /** Starts the Office engine for a document about to be previewed; its layout then waits less. */
  officeWarm(): Promise<void>;
  officeImage(id: string, part: string, requestID: string): Promise<Resource>;
  /** Opens the system print sheet for a previewed PDF stored as a file. */
  printPDF(id: string, password?: string): Promise<void>;
  save(state: SavedState, visitSave?: FolderVisitSave): Promise<FolderVisitReply | void>;
  folderHistory(): Promise<FolderVisitReply>;
  folderCheck(path: string): Promise<CheckedFolder>;
  flushed(token: string, result: FlushResult): Promise<void>;
  clipboardWrite(paths: string[], cut: boolean): Promise<void>;
  clipboardWriteText(text: string): Promise<void>;
  copyPaths(paths: string[]): Promise<void>;
  clipboardRead(): Promise<ClipboardContent | null>;
  clipboardPaste(destination: string): Promise<ClipboardPaste | null>;
  /** The QR codes and barcodes in the picture a preview shows of a resource. */
  imageCodes(id: string, requestID: string): Promise<FoundCodes>;
  /** The codes in a page this window drew, as PNG bytes. */
  pictureCodes(png: Uint8Array<ArrayBuffer>): Promise<FoundCodes>;
  /** Starts the job that writes a Codes table as a new CSV file. Resolves to the job's ID. */
  saveCodeTable(request: CodeTableRequest): Promise<string>;
  /** Starts the job that writes a new, checked QR code file. Resolves to the job's ID. */
  createCode(request: NewCodeRequest): Promise<string>;
  fileDropPaths(files: File[]): Promise<string[]>;
  /** Starts the system's own drag of files, under a picture of them (`ui/DragLabel.tsx`). */
  fileDragStart(paths: string[], picture?: string): Promise<void>;
  volumesList(): Promise<Volume[]>;
  trashList(folderID?: string): Promise<TrashSnapshot>;
  /** Presents native confirmation only. There is no empty/approve endpoint. */
  trashConfirmation(revision: string): Promise<void>;
  trashPreview(itemID: string): Promise<Resource>;
  trashCopyPaths(itemIDs: string[]): Promise<void>;
  trashRestore(itemIDs: string[], destination: 'original' | 'choose'): Promise<TrashRestoreResult>;
  trashAccess(locationID: string): Promise<void>;
  volumeEject(path: string): Promise<void>;
  fileAccessList(): Promise<
    {
      path: string;
      directory: boolean;
      status: 'active' | 'saved' | 'revoking' | 'unavailable';
      session?: boolean;
    }[]
  >;
  fileAccessRevoke(path: string): Promise<void>;
  /** Opens macOS Privacy & Security settings when macOS still refuses a folder after choosing it. */
  fileAccessPrivacySettings(pane?: PrivacySettingsPane): Promise<void>;
  textEdit(command: TextEditCommand): Promise<void>;
  /** Opens a previewed text file for editing where it is, or says why it cannot be. */
  textOpen(resourceID: string): Promise<TextOpening>;
  /** Saves edited text over the version that was read; resolves with the new version. */
  textSave(
    file: string,
    text: string,
    expected: TextVersion,
    session: string,
    bom: boolean,
  ): Promise<TextVersion>;
  /** Asks where to save text as a file, starting on the Desktop; null when cancelled. */
  textSaveAs(
    text: string,
    name: string,
    session: string,
  ): Promise<{ file: string; version: TextVersion } | null>;
  /** An editor closed: its saves are no longer its own to overwrite. */
  textEditEnd(session: string): Promise<void>;
  /** Asks what to do with unsaved text: before closing it, or before Revert to Saved. */
  /** The PDFs this window has filled in and not saved: closing it and Quit ask about them. */
  unsavedWork(work: UnsavedWork[]): Promise<void>;
  textPrompt(
    kind: 'close' | 'revert' | 'form' | 'subtitles',
    name: string,
  ): Promise<'save' | 'discard' | 'cancel'>;
  /** Unsaved text kept in the profile, without the text, and what could not be read. */
  bufferList(): Promise<{
    buffers: TextBufferSummary[];
    problems: string[];
    remembered?: string[];
  }>;
  bufferRead(id: string): Promise<TextBuffer | null>;
  bufferWrite(buffer: TextBuffer): Promise<void>;
  /** Removes unsaved text the person chose to discard. */
  bufferDiscard(id: string): Promise<void>;
  onEvent(listener: (event: DesktopEvent) => void): () => void;
}
export type ApiMethod = Exclude<keyof ViewerAPI, 'onEvent'>;
export type ApiResult<T> =
  { ok: true; value: T } | ({ ok: false; error: string; code: string } & ReaderProblemFields);

declare global {
  interface Window {
    viewer: ViewerAPI;
    viewerNative?: ViewerAPI;
    viewerDispatch?: { set(id: string | undefined): void };
  }
}

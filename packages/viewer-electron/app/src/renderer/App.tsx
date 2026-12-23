import { tr, trMessage } from '@/domain/language/text';
import { openDefinition, receiveDefinitions } from './state/definitions';
import { FolderHistoryRecovery } from './ui/FolderHistoryRecovery';
import { forgetUnavailableFolder } from './state/places';
import { WindowDialogs, type WindowDialog } from './app/WindowDialogs';
import { SpeechControls } from './speech/SpeechControls';
import { routeFileKeyboard } from './explorer/selection';
import { AgentReview } from './actions/AgentReview';
import { useAgentCatalog } from './app/useAgentCatalog';
import { commandAtAgentOrigin, resolveAgentOrigin } from './app/agent-origin';
import { withAgentDispatch } from './app/agent-dispatch';
import {
  effectiveWindowLook,
  effectiveWindowSettings,
  effectiveWindowUI,
} from './state/effective-ui';
import type { SpatialOverviewHandle } from './workspace/overlays/useSpatialOverview';
import { errorMessage } from '@/domain/errors';
import { homeText } from '@/domain/files/path-label';
import { flushWindowDocuments, flushWorkspace } from './state/persistence';
import { failedFlush } from '@/domain/persistence/flush';
import { prepareNoteTrash, finishNoteTrash } from './notes/sessions';
import { savePatch } from './state/core';
import { receiveWorkspaces } from './state/workspaces';
import type { LaunchRequest } from '@/domain/workspaces/launch';
import { parentPath } from '@/domain/workspaces/planes';
import { useWorkspaceController } from './workspace/controller';
import { executeAgentNavigation } from './workspace/agent-navigation';
import { showInFolder } from './workspace/show-in-folder';
import { programCommands } from './commands/programs';
import { ExecutionPanel } from './terminals/ExecutionPanel';
import { agentTerminalWork, receiveTerminalAuthority } from './terminals/start-authority';
import { trimTerminals, deferTerminalStart } from './terminals/sessions';
import { explorerCommandIDs, windowKeyCommand } from './explorer/input';
/** Native window chrome stays quiet; commands follow the active file, folder or preview. */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { type PluridApplicationHandle } from '@plurid/plurid-react';
import type { FolderPane } from '@/domain/contracts';
import { agentDispatchRefusal } from '@/domain/agents/safety';
import { selectedFiles, focusPlane } from './workspace/sessions';
import {
  activeWorkspace,
  announce,
  dismissNotice,
  flushState,
  getState,
  newWorkspace,
  previewSelection,
  receiveJob,
  receiveSettings,
  receiveFileChanges,
  receiveProgress,
  rememberCommand,
  report,
  restoreWorkspace,
  setJobs,
  undoSignature,
  setOperationsOpen,
  switchWorkspace,
  refreshClipboard,
  useViewer,
} from './state/store';
import { WorkspaceContext, type SpatialTool } from './workspace/context';
import { WorkspaceDefinitionCommands } from './workspace/WorkspaceDefinitionCommands';
import { WorkspaceSurface } from './workspace/WorkspaceSurface';
import { Icon } from './ui/Icon';
import { ErrorBoundary, IconButton } from './ui/primitives';
import { ProjectControls, ProjectFileNotice } from './workspace/projects';
import { LicenseReminder } from './app/LicenseReminder';
import { InspectionControls } from './ui/inspection/Inspection';
import { CheckpointControls } from './ui/operations/Checkpoints';
import { OperationReviewControls } from './ui/operations/OperationReview';
import { ComparisonControls } from './ui/comparison/Comparison';
import { DuplicateControls } from './ui/comparison/Duplicates';
import { CollectionControls } from './ui/collections/Collections';
import { WorkflowControls } from './ui/automation/Workflows';
import { RelationshipControls } from './ui/relationships/Relationships';
import { ActionHub } from './actions/ActionHub';
import { OperationsPanel } from './operations/OperationsPanel';
import { OperationsRing } from './operations/OperationsRing';
import { useArrivals } from './operations/useArrivals';
import { useOperationsIndicator } from './operations/useOperationsIndicator';
import { DropHint } from './explorer/DropHint';
import { QuickPreview } from './previews/QuickPreview';
import { previewDocuments } from './previews/document-cache';
import { useTitlebar } from './ui/titlebar';
import { useTheme, useThemeVariables } from './ui/theme';
import { useKeySequences } from './keys/sequences';
import { recordCommand, recordLine, useMacroRecording } from './keys/macro';
import { WhichKey } from './keys/WhichKey';
import { PlaneHints } from './keys/PlaneHints';
import { windowCommandInvoke } from './commands/invoke';
import { CommandsContext, useCommands, useCommandSource } from './commands/context';
import { CommandRegistry, type CommandContext } from './commands/registry';
import { windowCommands } from './commands/window';
import type { WatchSummary } from '@/domain/agents/observation';
import { CommandPalette } from './commands/CommandPalette';
import { quickPreviewRequest } from './commands/quick-preview';
import type { PaletteMode } from './commands/palette-modes';
import type { LineHost } from './command-line/host';
import { runLine } from './command-line/run';
import { receiveSessionKeys } from './keys/session';
import { editable } from './commands/editing';
import { subscribeEditingPlanes } from './editing/planes';
import { recoverBuffers } from './editing/unsaved';
import { Sidebar } from './ui/navigation/Sidebar';

import { ContextMenu } from './ui/ContextMenu';
import { OpenWithDialog } from './ui/navigation/OpenWithDialog';
import { Volumes } from './ui/navigation/Volumes';
import { Trash } from './ui/trash/Trash';
import { trashLocation } from '@/domain/files/trash';
import { openWorkspacePath } from './workspace/open-path';
import { requestRefresh } from './state/refresh';
import { useWindowEvent } from './app/window-events';
import { invalidateFolderSizes, receiveFolderSize } from './explorer/sizes';
import {
  commandGlyphs,
  resolvedShortcut,
  shortcutGlyphs,
  withShortcut,
} from '@/domain/preferences/shortcuts';
import { plural } from '@/domain/plural';
import { dialogOpen, overlayOpen } from './ui/modal';
import { savedDefinitionsKey } from './state/saved-keys';
import { isActiveJob } from '@/domain/operations/jobs';
import { invalidateThumbnails } from './explorer/thumbnail-cache';
import { SpaceOverlay } from './workspace/tours/TourBar';
import { CheckPanel } from './fabrication/CheckPanel';
import { subscribeJobContents } from './fabrication/contents';

export function App() {
  const registry = useMemo(
    () =>
      new CommandRegistry(
        (id, context) => {
          rememberCommand(id, context.selection);
          // Record macro (keys/macro.ts) collects what the person runs
          recordCommand(id);
        },
        // a command in the keymap shows its key from there; any other, the one it declares
        (id) => commandGlyphs(getState().settings.settings, id),
      ),
    [],
  );
  return (
    <CommandsContext.Provider value={registry}>
      <AppWindow />
    </CommandsContext.Provider>
  );
}
function AppWindow() {
  const registry = useCommands();
  const [volumesOpen, setVolumesOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  useWindowEvent('viewer:trash', () => setTrashOpen(true));
  useWindowEvent('viewer:volumes', () => setVolumesOpen(true));
  const [openWithPaths, setOpenWithPaths] = useState<string[]>();
  const engine = useRef<PluridApplicationHandle>(null);
  const surface = useRef<HTMLDivElement>(null);
  // Review runs (tools/review) read every command the window has registered, for coverage. Only
  // the hidden QA runtime exposes the list, and it only reads.
  const qaRuntime = useViewer((state) => state.bootstrap.qaRuntime === true);
  useEffect(() => {
    if (!qaRuntime) return;
    const commands = () => {
      const context = registry.context();
      return registry
        .ids()
        .map((id) => ({ id, label: (context && registry.label(id, context)) ?? id }));
    };
    Object.defineProperty(window, 'viewerReviewCommands', { value: commands, configurable: true });
    return () => {
      Reflect.deleteProperty(window, 'viewerReviewCommands');
    };
  }, [qaRuntime, registry]);
  const [ready, setReady] = useState(false);
  const readyRef = useRef(false);
  const pendingPresentation = useRef<string | undefined>(undefined);
  readyRef.current = ready;
  // once, at launch: unsaved text no plane holds comes back as planes
  const recovered = useRef(false);
  useEffect(() => {
    if (!ready || recovered.current) return;
    recovered.current = true;
    void recoverBuffers().catch(report);
  }, [ready]);
  const [windowDialog, setWindowDialog] = useState<WindowDialog>();
  useWindowEvent('viewer:task-request', (draft) => {
    setWindowDialog({ type: 'task-request', id: crypto.randomUUID(), draft });
  });
  useWindowEvent('viewer:run-command', (target) => {
    if (target.paneID) setWindowDialog({ type: 'run-command', target });
  });
  const recordingMacro = useMacroRecording();
  const [workspaceMenu, setWorkspaceMenu] = useState<{
    x: number;
    y: number;
    anchor: HTMLButtonElement;
  } | null>(null);

  const [palette, setPalette] = useState<PaletteMode | null>(null);
  // what the palette opens with, and each opening's number: a new opening starts it afresh
  const [paletteQuery, setPaletteQuery] = useState({ text: '', opening: 0 });
  const openPalette = useCallback((mode: PaletteMode, query = '') => {
    setPaletteQuery((previous) => ({ text: query, opening: previous.opening + 1 }));
    setPalette(mode);
  }, []);
  const [terminalName, setTerminalName] = useState<string>();
  const terminalConfig = useViewer((state) => state.settings.settings.terminals);
  useEffect(() => {
    let live = true;
    void window.viewer
      .terminalApplication()
      .then((app) => {
        if (live) setTerminalName(app.name);
      })
      .catch(() => {
        if (live) setTerminalName(undefined);
      });
    return () => {
      live = false;
    };
  }, [terminalConfig.application]);
  const [showWorkspaceUndo, setShowWorkspaceUndo] = useState(false);
  const initialOpenHandled = useRef(false);
  // command definitions read saved state, but not the active plane or the arrangement
  const savedKey = useViewer(savedDefinitionsKey);
  const definitionsRevision = useViewer((state) => state.bootstrap.definitions?.revision ?? 0);
  // the terminal planes still open in any workspace, as one comparable string
  const terminalPanes = useViewer((state) =>
    state.saved.workspaces
      .flatMap((space) => space.panes.filter((pane) => pane.type === 'terminal'))
      .map((pane) => pane.id)
      .join(' '),
  );
  // ⌥⌘T hides the title bar; it comes back at the window's top edge (ui/titlebar.ts)
  const windowUI = useViewer(effectiveWindowUI);
  const titlebar = useTitlebar(windowUI.titlebar.visible);
  const space = useViewer(activeWorkspace);
  const look = useViewer(effectiveWindowLook);
  const settings = useViewer(effectiveWindowSettings);
  const newPlaneShortcut = shortcutGlyphs(resolvedShortcut(settings, 'new-root-folder'));
  const paletteShortcut = shortcutGlyphs(resolvedShortcut(settings, 'palette'));
  const [overview, setOverview] = useState<SpatialOverviewHandle>();
  const bootstrap = useViewer((state) => state.bootstrap);
  const [observation, setObservation] = useState<WatchSummary>();
  const [activeRuns, setActiveRuns] = useState(0);
  const undoNotice = useViewer((state) => state.undoNotice);
  const notice = useViewer((state) => state.notice);
  const unavailableFolder = useViewer((state) => state.unavailableFolder);
  const noticeKind = useViewer((state) => state.noticeKind);
  const definitionNotice = useViewer((state) => state.definitionNotice);
  // information goes by itself after a moment; a problem stays until it is dismissed
  useEffect(() => {
    if (!notice || noticeKind !== 'info' || definitionNotice) return;
    const timer = setTimeout(() => {
      if (getState().notice === notice) dismissNotice();
    }, 5000);
    return () => clearTimeout(timer);
  }, [notice, noticeKind, definitionNotice]);
  const quick = useViewer((state) => state.quickPreview);
  const density = settings.browsing.density;
  // Progress replaces `jobs` many times a second; this window shows only what Undo can reach
  // and how many are in progress, so it subscribes to those. The ring around the button says that
  // one runs: a count is for several, or for one that waits for an answer.
  const jobsSignature = useViewer(undoSignature);
  const inProgress = useViewer((state) => {
    const active = state.jobs.filter(isActiveJob);
    return active.length > 1 || active[0]?.status === 'collision' ? active.length : 0;
  });
  const operationsOpen = useViewer((state) => state.operationsOpen);
  const showOperations = useOperationsIndicator();
  useArrivals();
  const deleted = useViewer((state) => state.deletedWorkspace);
  useEffect(() => {
    setShowWorkspaceUndo(!!deleted);
    if (!deleted) return;
    const timer = setTimeout(() => setShowWorkspaceUndo(false), 8000);
    return () => clearTimeout(timer);
  }, [deleted]);
  const controller = useWorkspaceController({ engine, surface, readyRef });
  const subscribeEngine = useCallback(
    (listener: () => void) => controller.subscribeEngine(listener),
    // The engine is a ref: readiness, a workspace switch or a new epoch (a project reload, which
    // keeps the workspace and its readiness) means a new instance to subscribe to.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [controller, ready, space.id, space.epoch],
  );
  const tool = useSyncExternalStore(subscribeEngine, controller.transformTool);
  const spatialTool = useCallback(
    (value: SpatialTool) => controller.setTransformTool(value),
    [controller],
  );
  const transitionWorkspace = useCallback(
    async (change: () => Promise<void>) => {
      const previous = getState().saved.activeWorkspace;
      setReady(false);
      spatialTool(null);
      try {
        await change();
        if (getState().saved.activeWorkspace === previous) setReady(!!engine.current);
      } catch (error) {
        setReady(!!engine.current);
        throw error;
      }
    },
    [spatialTool],
  );
  const switchTo = useCallback(
    async (id: string) => {
      if (id === getState().saved.activeWorkspace) return;
      pendingPresentation.current =
        getState().saved.workspaces.find((space) => space.id === id)?.profileID === 'present'
          ? id
          : undefined;
      await transitionWorkspace(() => switchWorkspace(id));
      if (getState().saved.activeWorkspace !== id) pendingPresentation.current = undefined;
    },
    [transitionWorkspace],
  );
  const windowContext = useCallback((): CommandContext => {
    const state = getState();
    const pane = activeWorkspace().panes.find((pane) => pane.id === state.activePane);
    return {
      scope: 'window',
      workspaceID: state.saved.activeWorkspace,
      rootID: controller.rootID(state.activePane),
      paneID: state.activePane || undefined,
      path: pane?.path,
      directory:
        pane && ['folder', 'terminal', 'server'].includes(pane.type) ? pane.path : undefined,
      folder: pane?.type === 'folder' ? (pane as FolderPane) : undefined,
      selection: selectedFiles(state.activePane),
      jobs: state.jobs,
      clipboard: state.clipboard,
    };
  }, [controller]);
  // the command line's runner, for sequences' steps with words: set once the line host is
  const lineHostRef = useRef<LineHost | null>(null);
  useCommandSource(
    'window',
    {
      context: windowContext,
      definitions: () => [
        ...programCommands(
          controller,
          // `false` when nothing of that ID ran: the custom action then says so
          (id, context) => registry.invoke(id, { paneID: context.paneID, context }),
          terminalName,
          () => registry.context(getState().activePane) || windowContext(),
          () => lineHostRef.current,
          {
            showServers: () => setWindowDialog({ type: 'servers' }),
            showNotes: () => setWindowDialog({ type: 'notes' }),
            previewCompatibility: (target) =>
              setWindowDialog({ type: 'preview-compatibility', target }),
            observe: (directory) => setWindowDialog({ type: 'observation', directory }),
            showWork: (directory, runs) => setWindowDialog({ type: 'agent-work', directory, runs }),
            showAgentSessions: (directory) =>
              setWindowDialog({ type: 'agent-sessions', directory }),
            showTasks: (target) => setWindowDialog({ type: 'tasks', target }),
            branchTask: (target) =>
              setWindowDialog({ type: 'branch-task', id: crypto.randomUUID(), target }),
            runCommand: (target) => setWindowDialog({ type: 'run-command', target }),
            newBrowser: (paneID) => setWindowDialog({ type: 'browser', paneID }),
            imageTools: (files, paneID, preset) =>
              setWindowDialog({ type: 'image-tools', files, paneID, preset }),
            optimizeFiles: (files, paneID, preset) =>
              setWindowDialog({ type: 'optimize', files, paneID, preset }),
            pdfTools: (files, paneID) => setWindowDialog({ type: 'pdf-tools', files, paneID }),
          },
        ),
        ...windowCommands({
          workspace: controller,
          ready,
          overview: () => overview?.open(),
          tool,
          palette: openPalette,
          settings: () => {
            void window.viewer.openSettings().catch(report);
          },
          backup: () => setWindowDialog({ type: 'backup' }),
          capabilities: (context) =>
            setWindowDialog({
              type: 'capabilities',
              request: { paneID: context.paneID, scope: context.scope, context },
            }),
          workspaceDialog: (kind) =>
            setWindowDialog({ type: 'workspace', kind, id: activeWorkspace().id }),
          renameShortcut: (path, name) => setWindowDialog({ type: 'shortcut', path, name }),
          switchWorkspace: switchTo,
          restoreWorkspace: () => transitionWorkspace(restoreWorkspace),
          spatialTool,
          goTo: () => setWindowDialog({ type: 'go-to' }),
          connectServer: () => setWindowDialog({ type: 'connect' }),
          importFromCamera: (folder) => setWindowDialog({ type: 'camera', folder }),
          findTagged: () => setWindowDialog({ type: 'tag' }),
          openWith: setOpenWithPaths,
          saveMacro: (commands) => setWindowDialog({ type: 'macro', commands }),
          viewDialog: (kind) => setWindowDialog({ type: 'view', kind }),
          templateDialog: () => setWindowDialog({ type: 'template' }),
          profileDialog: () => setWindowDialog({ type: 'profile' }),
          gitCommit: (target) =>
            setWindowDialog({ type: 'git-commit', id: crypto.randomUUID(), target }),
          gitWorktrees: (target) =>
            setWindowDialog({ type: 'git-worktrees', id: crypto.randomUUID(), target }),
        }),
      ],
      valid: (invocation) =>
        invocation.workspaceID === getState().saved.activeWorkspace &&
        (!invocation.paneID ||
          activeWorkspace().panes.some(
            (pane) =>
              pane.id === invocation.paneID &&
              (!invocation.folder || pane.path === invocation.folder.path),
          )),
    },
    // Progress ticks replace `jobs` many times a second; commands only care whether
    // jobs exist and which can be undone, and read those from the live context.
    [savedKey, definitionsRevision, ready, tool, jobsSignature, terminalName, overview],
  );
  useAgentCatalog({ registry, controller, context: windowContext });
  // a plane that starts or stops editing changes which text commands apply
  useEffect(() => subscribeEditingPlanes(() => registry.touch()), [registry]);
  // a folder's DXF parts, counted once asked for, decide whether its laser-job check is offered
  useEffect(() => subscribeJobContents(() => registry.touch()), [registry]);
  useEffect(() => {
    if (!ready) return;
    let previous = '';
    // Arrangement Undo/Redo and docking change which window commands apply. On the engine of the
    // moment: a project reload remounts it, and this stayed on the old one's store.
    return controller.subscribeEngine(() => {
      const history = controller.arrangementHistory();
      const value = `${history.canUndo}/${history.canRedo}/${controller.isDocked()}/${controller.hasView('previous')}/${controller.hasView('next')}/${engine.current?.selection.get().length}`;
      if (value !== previous) {
        previous = value;
        registry.touch();
      }
    });
  }, [ready, registry, controller, space.id, space.epoch]);
  useEffect(() => {
    trimTerminals(new Set(terminalPanes ? terminalPanes.split(' ') : []));
  }, [terminalPanes]);
  /** The first of `ids` the preview in view offers now, Quick Preview's or the active plane's: its
   * own find or zoom. */
  const previewCommand = (ids: readonly string[]) => {
    if (getState().quickPreview) {
      const over = quickPreviewRequest(registry);
      return over && registry.list({ ...over, ids: [...ids] })[0];
    }
    const context = registry.context(getState().activePane);
    if (context?.scope !== 'preview') return undefined;
    return registry.list({ ids: [...ids], scope: 'window', paneID: context.paneID, context })[0];
  };
  const invoke = windowCommandInvoke(registry, windowContext, previewCommand);
  const invokeRef = useRef(invoke);
  invokeRef.current = invoke;
  const previewCommandRef = useRef(previewCommand);
  previewCommandRef.current = previewCommand;
  // THE COMMAND LINE: what a line runs against, and running one from the palette
  const lineHost = useMemo<LineHost>(
    () => ({
      invoke: (...args) => invokeRef.current(...args),
      registry,
      workspace: controller,
      context: () => registry.context(getState().activePane) || windowContext(),
      newWorkspace: (name) => transitionWorkspace(() => newWorkspace(name)),
      switchWorkspace: switchTo,
      palette: openPalette,
    }),
    [registry, controller, windowContext, transitionWorkspace, switchTo, openPalette],
  );
  /** Lines one after another, `count` times, until one cannot run (a key's binding). */
  const runLines = async (lines: readonly string[], count = 1) => {
    for (let time = 0; time < count; time++)
      for (const line of lines) {
        if (!time) recordLine(line);
        const result = await runLine(line, lineHost);
        if (result.message) {
          if (result.ok) announce(result.message);
          else report(new Error(result.message));
        }
        if (!result.ok) return;
      }
  };
  // the prefix, root and leader keys and the modes (keys/sequences.ts): before App's own key handler
  useKeySequences(runLines);
  lineHostRef.current = lineHost;
  const runFromPalette = (text: string, model = false) => {
    recordLine(text);
    setPalette(null);
    // the palette is a dialog, and commands wait while one is open: run once it has gone
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        void runLine(text, lineHost, model)
          .then((result) => {
            // a command that worked shows its result, as Finder does: nothing more to say
            if (result.ok) {
              if (result.message) announce(result.message);
            } else if (result.message) report(new Error(result.message));
          })
          .catch(report);
      }),
    );
  };
  const commandLabel = (id: string) => {
    const context = registry.context(getState().activePane) || windowContext();
    const available = registry.list({
      ids: [id],
      scope: 'window',
      paneID: context.paneID,
      context,
    })[0];
    if (available) return { label: available.label, available: true };
    const label = registry.label(id, context);
    return label ? { label, available: false } : undefined;
  };
  const handleLaunch = useCallback(
    async (request: LaunchRequest) => {
      let origin = getState().saved.activeWorkspace;
      const deadline = performance.now() + 5000;
      while (!readyRef.current) {
        if (performance.now() > deadline)
          throw new Error(tr('The workspace is still opening. Try again in a moment.'));
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      if (getState().saved.activeWorkspace !== origin) return;
      if (request.workspacePicker !== undefined) {
        openPalette('workspaces', request.workspacePicker);
        return;
      }
      if (request.definition) {
        await transitionWorkspace(() => openDefinition(request.definition!));
        origin = getState().saved.activeWorkspace;
      }
      if (request.text) {
        controller.newScratch(request.text);
      } else if (request.terminal) {
        for (const requested of request.paths.length
          ? request.paths
          : [windowContext().directory ?? getState().bootstrap.home]) {
          if (requested === trashLocation) {
            await controller.openPath(requested, { workspaceID: origin });
            continue;
          }
          const item = await window.viewer.stat(requested);
          if (getState().saved.activeWorkspace !== origin) return;
          controller.newTerminal({
            workspaceID: origin,
            rootID: 'none',
            paneID: 'none',
            directory: item.directory ? item.path : parentPath(item.path),
            selection: [],
          });
        }
      } else {
        if (request.show) await showInFolder(request.paths, controller);
        else for (const file of request.paths) await controller.openPath(file);
      }
    },
    [controller, windowContext, openPalette, transitionWorkspace],
  );
  useEffect(() => {
    let syncing: Promise<void> | undefined;
    let resyncAgain = false;
    const resync = () => {
      if (syncing) {
        resyncAgain = true;
        return;
      }
      syncing = window.viewer
        .jobs()
        .then(setJobs)
        .catch(report)
        .finally(() => {
          syncing = undefined;
          if (resyncAgain) {
            resyncAgain = false;
            resync();
          }
        });
    };
    // the session's :bind and :alias, as the main process holds them
    void window.viewer.sessionKeys?.().then(receiveSessionKeys).catch(report);
    const remove = window.viewer.onEvent((event) => {
      if (event.type === 'observation') setObservation(event.watch);
      if (event.type === 'agent-work') setActiveRuns(event.active);
      else if (event.type === 'agent-notice-opened')
        setWindowDialog(
          event.runs
            ? { type: 'agent-work', directory: event.directory, runs: true }
            : { type: 'agent-sessions', directory: event.directory },
        );
      else if (event.type === 'service-error') report(event.message);
      else if (event.type === 'folder-size') receiveFolderSize(event.task);
      else if (event.type === 'folder-changed') invalidateFolderSizes(event.path);
      else if (event.type === 'file-access') {
        previewDocuments.invalidate(event.path);
        invalidateThumbnails(event.path);
        invalidateFolderSizes(event.path);
        requestRefresh();
      } else if (event.type === 'settings') receiveSettings(event.snapshot);
      else if (event.type === 'session-keys') receiveSessionKeys(event.session);
      else if (event.type === 'workspaces')
        receiveWorkspaces(
          event.state,
          event.visitSaveID,
          event.folderHistoryRevision,
          event.folderClearRevision,
          event.folderAliases,
          event.checkedFolders,
          event.folderClearID,
        );
      else if (event.type === 'workspace-definitions') receiveDefinitions(event.catalog);
      else if (event.type === 'terminal-authority') receiveTerminalAuthority(event.agentDriven);
      else if (event.type === 'launch') void handleLaunch(event.request).catch(report);
      else if (event.type === 'file-changes') {
        receiveFileChanges(event.changes, event.folderHistoryRevision);
        for (const change of event.changes) {
          invalidateFolderSizes(change.source);
          invalidateFolderSizes(change.destination);
        }
      } else if (event.type === 'job') receiveJob(event.job);
      else if (event.type === 'job-progress' && !receiveProgress(event.progress)) resync();
      else if (event.type === 'open')
        for (const path of event.paths) void controller.openPath(path).catch(report);
      else if (event.type === 'prepare-note-trash')
        void prepareNoteTrash(event.id)
          .then(
            () => window.viewer.flushed(event.token, { ok: true }),
            (error) => window.viewer.flushed(event.token, failedFlush(error)),
          )
          .catch(report);
      else if (event.type === 'note-trash-finished') {
        finishNoteTrash(event.id, event.trashed);
        if (event.trashed) {
          for (const pane of activeWorkspace().panes)
            if (pane.type === 'note' && pane.documentID === event.id) controller.closePane(pane.id);
          savePatch({
            workspaces: getState().saved.workspaces.map((space) => {
              const removed = new Set(
                space.panes
                  .filter((pane) => pane.type === 'note' && pane.documentID === event.id)
                  .map((pane) => pane.id),
              );
              const panes = space.panes.filter((pane) => !removed.has(pane.id));
              return {
                ...space,
                panes,
                roots: space.roots.filter((id) => !removed.has(id)),
                activePane:
                  space.activePane && removed.has(space.activePane)
                    ? panes[0]?.id
                    : space.activePane,
                taskAreas: space.taskAreas?.map((area) => ({
                  ...area,
                  members: area.members.filter(
                    (member) =>
                      member.reference.kind !== 'note' || member.reference.documentID !== event.id,
                  ),
                })),
              };
            }),
          });
        }
      } else if (
        event.type === 'flush' ||
        event.type === 'flush-documents' ||
        event.type === 'flush-workspace'
      )
        void (
          event.type === 'flush-documents'
            ? flushWindowDocuments()
            : event.type === 'flush-workspace'
              ? flushWorkspace()
              : flushState()
        )
          .then(
            () => window.viewer.flushed(event.token, { ok: true }),
            (error) => {
              report(error);
              return window.viewer.flushed(event.token, failedFlush(error));
            },
          )
          .catch(report);
      else if (event.type === 'agent-task') {
        agentTerminalWork(event.id, true);
        void (async () => {
          if (Date.now() > event.deadline)
            throw new Error(
              tr(
                'The request to open the task expired. Check the worktree it created before you ask again.',
              ),
            );
          if (dialogOpen())
            throw new Error(tr('Close the open dialog, then open the task’s worktree again.'));
          const destination = getState().saved.workspaces.find(
            (space) => space.id === event.bundle.workspaceID,
          );
          if (!destination) throw new Error(tr('The task’s workspace was closed or deleted.'));
          deferTerminalStart(
            destination.panes.filter((pane) => pane.type === 'terminal').map((pane) => pane.id),
          );
          if (activeWorkspace().id !== destination.id)
            await withAgentDispatch(event.id, () => switchTo(destination.id));
          if (Date.now() > event.deadline) throw new Error(tr('The task opening request expired.'));
          await withAgentDispatch(event.id, () => controller.installTaskArea(event.bundle));
          await flushState();
        })()
          .then(
            () => window.viewer.agentCommandResult(event.id),
            (error: unknown) =>
              window.viewer.agentCommandResult(event.id, errorMessage(error).slice(0, 2000)),
          )
          .finally(() => agentTerminalWork(event.id, false))
          .catch(report);
      } else if (event.type === 'agent-command') {
        agentTerminalWork(event.id, true);
        const finish = (error?: string) => {
          agentTerminalWork(event.id, false);
          void window.viewer.agentCommandResult(event.id, error?.slice(0, 2000)).catch(report);
        };
        const deadline = performance.now() + 3000;
        const execute = () => {
          const refusal = agentDispatchRefusal(event, getState().settings.settings.customActions);
          if (refusal) {
            finish(refusal);
            return;
          }
          if (dialogOpen()) {
            if (performance.now() < deadline) requestAnimationFrame(execute);
            else {
              report(tr('Close the open dialog, then ask for the action again.'));
              finish(tr('An open dialog stopped the action.'));
            }
            return;
          }
          const { target } = event;
          const origin = resolveAgentOrigin(target, activeWorkspace(), controller);
          if (!origin) {
            report(tr('The plane this action was for is no longer open. Ask the agent again.'));
            finish(tr('The plane or folder this action was for has changed.'));
            return;
          }
          if (event.navigation) {
            void executeAgentNavigation(
              event.navigation,
              target,
              controller,
              switchTo,
              event.id,
              event.deadline,
            )
              .then(() => finish())
              .catch((error: Error) => {
                report(error);
                finish(error.message);
              });
            return;
          }
          const command = commandAtAgentOrigin(
            registry,
            event.command,
            target,
            origin,
            windowContext(),
          );
          void (
            command
              ? registry.run(
                  {
                    ...command,
                    context: {
                      ...command.context,
                      agentDispatchID: event.id,
                      agentDispatchDeadline: event.deadline,
                    },
                  },
                  false,
                )
              : Promise.resolve(false)
          )
            .then((executed) =>
              finish(executed ? undefined : tr('The command no longer applies to this plane.')),
            )
            .catch((error: Error) => {
              report(error);
              finish(error.message);
            });
        };
        requestAnimationFrame(execute);
      } else if (event.type === 'command') void invokeRef.current(event.command).catch(report);
    });
    resync();
    const focus = () => {
      void refreshClipboard(true);
    };
    window.addEventListener('focus', focus);
    focus();
    return () => {
      remove();
      window.removeEventListener('focus', focus);
    };
  }, [controller, registry, switchTo, handleLaunch, windowContext]);
  useEffect(() => {
    if (ready && !initialOpenHandled.current) {
      initialOpenHandled.current = true;
      for (const path of bootstrap.openPaths) void controller.openPath(path).catch(report);
      for (const request of bootstrap.launches ?? []) void handleLaunch(request).catch(report);
    }
  }, [ready, bootstrap.openPaths, bootstrap.launches, controller, handleLaunch]);
  // the theme's colours as the page's variables
  useThemeVariables(useTheme(settings, look));
  useEffect(() => {
    document.documentElement.dataset.look = look;
    document.documentElement.style.colorScheme = look;
  }, [look]);
  useEffect(() => {
    document.documentElement.dataset.scrollbars = settings.browsing.scrollbars;
  }, [settings.browsing.scrollbars]);
  // A see-through space: the window lets what is behind it through (backdrop.ts); the
  // page draws the space at the chosen opacity, the planes opaque over it.
  const backdrop = windowUI.space.backdrop;
  const backdropOpacity = windowUI.space.backdropOpacity;
  useEffect(() => {
    document.documentElement.dataset.backdrop = backdrop;
    document.documentElement.style.setProperty('--space-opacity', `${backdropOpacity}%`);
  }, [backdrop, backdropOpacity]);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      // Quick Preview's own keys are its own (`QuickPreview`), answered after the focus has had them.
      if (
        event.key === ' ' &&
        !event.repeat &&
        !event.isComposing &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !editable(event.target) &&
        !(event.target as Element).closest(
          'button, [role="button"], select, video, audio, .preview-host',
        ) &&
        !overlayOpen()
      ) {
        const context = registry.context(getState().activePane) || windowContext();
        if (context.selection.length) {
          event.preventDefault();
          event.stopPropagation();
          previewSelection(context.selection, {
            paneID: context.paneID,
            workspaceID: context.workspaceID,
          });
          return;
        }
      }
      if (event.key === 'Escape' && tool && !overlayOpen()) {
        spatialTool(null);
        event.preventDefault();
      }
      const command = windowKeyCommand(
        event,
        getState().settings.settings,
        previewCommandRef.current,
      );
      if (!command) return;
      if (typeof command === 'object') {
        event.preventDefault();
        event.stopPropagation();
        void registry.run(command, false).catch(report);
        return;
      }
      if (
        (event.target as Element).closest('.terminal-plane') &&
        !['palette', 'settings'].includes(command)
      )
        return;
      // inside a text editor, its file's commands still work: ⌘S, ⇧⌘S, ⌘T
      const textCommands = (event.target as Element).closest?.('.text-editor')
        ? ['save-file', 'save-file-as', 'new-scratch-plane']
        : [];
      if (editable(event.target) && !['palette', 'settings', ...textCommands].includes(command))
        return;
      if (explorerCommandIDs.has(command)) {
        if (!overlayOpen()) routeFileKeyboard(getState().activePane, event);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      void invokeRef.current(command).catch(report);
    };
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
  }, [tool, registry, spatialTool, windowContext]);

  return (
    <WorkspaceContext.Provider value={controller}>
      <ProjectControls />
      <InspectionControls />
      <CheckpointControls />
      <OperationReviewControls />
      <ComparisonControls />
      <DuplicateControls />
      <CollectionControls />
      <RelationshipControls />
      <div
        className="app-shell"
        data-look={look}
        data-density={density}
        data-titlebar={titlebar.state}
      >
        <AgentReview />
        <ExecutionPanel />
        <WhichKey label={commandLabel} />
        <PlaneHints />
        {titlebar.state !== 'shown' && (
          <div className="titlebar-reveal" aria-hidden onPointerEnter={titlebar.reveal} />
        )}
        <header
          className="app-titlebar"
          onPointerEnter={titlebar.state === 'shown' ? undefined : titlebar.reveal}
          onPointerLeave={titlebar.state === 'shown' ? undefined : titlebar.conceal}
        >
          <div className="traffic-space" />
          {windowUI.titlebar.navigation && (
            <IconButton
              icon="sidebar"
              label={
                windowUI.sidebar.visible
                  ? tr('Hide window navigation')
                  : tr('Show window navigation')
              }
              aria-pressed={windowUI.sidebar.visible}
              onClick={() => {
                void registry.invoke('toggle-sidebar', { sources: ['window'] }).catch(report);
              }}
            />
          )}
          <button
            className="workspace-switcher"
            aria-label={tr('Workspace: {name}', { name: space.name })}
            aria-haspopup="dialog"
            aria-expanded={!!workspaceMenu}
            onClick={(event) => {
              const anchor = event.currentTarget;
              const rect = anchor.getBoundingClientRect();
              // its menu leaves a press on the switcher to this toggle: the next press closes it
              setWorkspaceMenu((open) =>
                open ? null : { x: rect.left, y: rect.bottom + 6, anchor },
              );
            }}
          >
            <span>{space.name}</span>
            <Icon name="down" size={13} />
          </button>
          {recordingMacro && (
            <button
              className="macro-recording"
              title={tr('Stop recording and name the macro')}
              onClick={() => void invoke('record-macro').catch(report)}
            >
              <span aria-hidden className="macro-dot" />
              {tr('Recording macro · {count}', { count: plural(recordingMacro.length, 'command') })}
            </button>
          )}
          {windowUI.titlebar.newPlane && (
            <IconButton
              icon="plus"
              label={withShortcut(tr('New files plane'), newPlaneShortcut)}
              disabled={!ready || space.panes.length >= 200}
              onClick={() => {
                void invoke('new-root-folder').catch(report);
              }}
            />
          )}
          <span className="toolbar-spacer" />
          <ActionHub />
          {observation && (
            <div className="watch-indicator">
              <button
                type="button"
                className="icon-button"
                title={trMessage(observation.detail)}
                aria-label={tr('View Window Watch')}
                onClick={() => void invoke('inspect-window').catch(report)}
              >
                <Icon name="eye" />
                <span>
                  {
                    {
                      watching: tr('Watching'),
                      review: tr('Review'),
                      finished: tr('Finished'),
                      blocked: tr('Stopped'),
                    }[observation.state]
                  }
                </span>
              </button>
              {(observation.state === 'watching' || observation.state === 'review') && (
                <button
                  type="button"
                  className="icon-button"
                  title={tr('Stop Watching')}
                  aria-label={tr('Stop Watching')}
                  onClick={() => void window.viewer.observeRegion({ kind: 'stop' }).catch(report)}
                >
                  <Icon name="stop" />
                </button>
              )}
            </div>
          )}
          {activeRuns > 0 && (
            <button
              type="button"
              className="icon-button operations-button"
              title={tr('Agent Runs')}
              aria-label={tr('Agent Runs')}
              onClick={() => void invoke('agent-runs').catch(report)}
            >
              <Icon name="tasks" />
              <span className="count-badge" aria-hidden="true">
                {activeRuns}
              </span>
            </button>
          )}
          {windowUI.titlebar.operations && showOperations && (
            <button
              type="button"
              className="icon-button operations-button"
              aria-label={tr('File operations')}
              title={tr('File operations')}
              aria-expanded={operationsOpen}
              onClick={() => setOperationsOpen(!operationsOpen, true)}
            >
              <Icon name="operations" />
              <OperationsRing />
              {/* over the icon's corner, so a count moves nothing beside it */}
              {inProgress > 0 && (
                <span className="count-badge" aria-hidden="true">
                  {inProgress}
                </span>
              )}
            </button>
          )}
          {windowUI.titlebar.voice && (
            <IconButton
              icon="microphone"
              label={tr('Ask Viewer by voice')}
              onClick={() => {
                void invoke('dictate').catch(report);
              }}
            />
          )}
          {windowUI.titlebar.commands && (
            <IconButton
              icon="command"
              label={withShortcut(tr('Commands'), paletteShortcut)}
              onClick={() => {
                void invoke('palette').catch(report);
              }}
            />
          )}
        </header>
        <ProjectFileNotice />
        {/* its watch-rule notice is a bar in the window's flow, as the project's is */}
        <WorkflowControls />
        <LicenseReminder />
        <div className="app-main">
          <Sidebar />
          <main className="workspace-main">
            <ErrorBoundary>
              <WorkspaceDefinitionCommands ready={ready} />
              <WorkspaceSurface
                engine={engine}
                surface={surface}
                onOverviewChange={setOverview}
                onReady={() => {
                  setReady(true);
                  if (pendingPresentation.current === activeWorkspace().id) {
                    pendingPresentation.current = undefined;
                    controller.present();
                  }
                }}
              />
            </ErrorBoundary>
            <SpaceOverlay>
              <CheckPanel />
              <SpeechControls onEdit={(text) => openPalette('prompt', text)} />
            </SpaceOverlay>
          </main>
        </div>
        <OperationsPanel />
        <DropHint />
        {openWithPaths && (
          <OpenWithDialog paths={openWithPaths} onClose={() => setOpenWithPaths(undefined)} />
        )}
        {workspaceMenu && (
          <ContextMenu
            position={workspaceMenu}
            // placed from the switcher's box: below it, never over it in a short window
            anchor={workspaceMenu.anchor}
            request={{
              sources: ['window'],
              scope: 'workspace',
            }}
            workspaceSwitcher
            label={tr('Workspaces')}
            onClose={() => setWorkspaceMenu(null)}
          />
        )}
        {palette && (
          <CommandPalette
            key={paletteQuery.opening}
            mode={palette}
            onMode={setPalette}
            onClose={() => setPalette(null)}
            onDelegate={(directory, goal) =>
              setWindowDialog({ type: 'agent-work', directory, goal, runs: false })
            }
            onManageDefinitions={() =>
              setWindowDialog({
                type: 'workspace',
                kind: 'manage',
                id: getState().saved.activeWorkspace,
                tab: 'defined',
              })
            }
            initialQuery={paletteQuery.text}
            line={{ host: lineHost, run: runFromPalette }}
          />
        )}
        {notice && (
          <div
            className={`bar notice ${noticeKind === 'info' ? 'is-info' : ''}`}
            role={noticeKind === 'info' ? 'status' : 'alert'}
          >
            <Icon name={noticeKind === 'info' ? 'info' : 'warning'} />
            <span>{homeText(notice, bootstrap.home)}</span>
            {undoNotice && (
              <button onClick={() => void undoNotice().catch(report)}>{tr('Undo')}</button>
            )}
            {definitionNotice && (
              <button
                onClick={() =>
                  setWindowDialog({ type: 'workspace', kind: 'reset', id: definitionNotice })
                }
              >
                {tr('Reset to Definition…')}
              </button>
            )}
            {unavailableFolder && (
              <button onClick={forgetUnavailableFolder}>{tr('Forget Folder')}</button>
            )}
            <IconButton icon="close" label={tr('Dismiss message')} onClick={dismissNotice} />
          </div>
        )}
        {windowDialog?.type !== 'go-to' && (
          <FolderHistoryRecovery onEnd={() => focusPlane(getState().activePane)} />
        )}
        {deleted && showWorkspaceUndo && (
          <div className="bar workspace-recovery" role="status">
            <span>{tr('Deleted the workspace “{name}”.', { name: deleted.workspace.name })}</span>
            <button
              onClick={() => {
                void transitionWorkspace(restoreWorkspace).catch(report);
              }}
            >
              {tr('Undo')}
            </button>
          </div>
        )}
        {quick && <QuickPreview session={quick} />}
        {trashOpen && <Trash onClose={() => setTrashOpen(false)} />}
        {volumesOpen && (
          <Volumes
            onClose={() => setVolumesOpen(false)}
            open={(path) =>
              openWorkspacePath(
                path,
                {
                  paneID: getState().activePane || undefined,
                  directory: true,
                },
                controller,
              )
            }
          />
        )}
        <WindowDialogs
          dialog={windowDialog}
          onChange={setWindowDialog}
          onClose={(request) =>
            setWindowDialog((current) => {
              if (current !== request) return current;
              return request?.type === 'workspace' && request.returnToManager
                ? { type: 'workspace', kind: 'manage', id: activeWorkspace().id }
                : undefined;
            })
          }
          workspace={controller}
          transitionWorkspace={transitionWorkspace}
        />
      </div>
    </WorkspaceContext.Provider>
  );
}

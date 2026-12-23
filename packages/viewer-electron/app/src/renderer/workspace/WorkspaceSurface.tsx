import { tr } from '@/domain/language/text';
import { DefinitionTerminal } from '@/renderer/terminals/DefinitionTerminal';
import { StoppedTerminal } from '@/renderer/terminals/StoppedTerminal';
import { useTheme } from '@/renderer/ui/theme';
import { gitTerminalProfileID } from '@/domain/comparison/git-actions';
import {
  effectiveWindowLook,
  effectiveWindowSettings,
  effectiveWindowUI,
} from '@/renderer/state/effective-ui';
import type { SpatialOverviewHandle } from './overlays/useSpatialOverview';
import { OverviewSearch } from './overlays/OverviewSearch';
import { useSpatialOverview } from './overlays/useSpatialOverview';
import type { RefObject } from 'react';
import {
  lazy,
  Suspense,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { Workspace } from '@/domain/contracts';
import type { PluridApplicationHandle } from '@plurid/plurid-react';
import { PluridApplication, usePluridApi, usePluridPlane } from '@plurid/plurid-react';
import type { PluridApi, PluridPlane, TreePlane } from '@plurid/plurid-data';
import { PLURID_PUBSUB_TOPIC } from '@plurid/plurid-data';
import {
  activeWorkspace,
  report,
  setActivePane,
  storageAdapter,
  useViewer,
} from '@/renderer/state/store';
import { SearchExplorer } from '@/renderer/explorer/SearchExplorer';
import { CollectionExplorer } from '@/renderer/explorer/CollectionExplorer';
import { FolderExplorer } from '@/renderer/explorer/FolderExplorer';
import { ServerFolder } from '@/renderer/remote/ServerFolder';
import { ServerPreview } from '@/renderer/remote/ServerPreview';
import { ServerTerminal } from '@/renderer/remote/ServerTerminal';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import { PreviewHost } from '@/renderer/previews/PreviewHost';
import { planeIsActive, PreviewActivity } from '@/renderer/previews/activity';
import { PreviewFrame } from './preview-frame';
import { Empty, Loading } from '@/renderer/ui/primitives';
import { Sidebar } from '@/renderer/ui/navigation/Sidebar';
import { PlaneHeader } from './PlaneHeader';
import { PinnedHeader } from './PinnedHeader';
import { frameWorkspace, refitWorkspace } from './framing';
import { focusPlane } from './sessions';
import { applyTiling, reconcileTiling } from './tiling';
import { useWorkspace } from './context';
import { paneTitle } from '@/domain/workspaces/planes';
import { minimapShown, surfaceConfiguration } from './surface-configuration';
import { placeRoots } from './root-placement';
import { routeFileKeyboard } from '@/renderer/explorer/selection';

import { flattenTree, hostID } from './tree';
import {
  terminalStartAllowed,
  terminalStartDeferred,
  useTerminalAuthority,
} from '@/renderer/terminals/start-authority';
import { surfaceRoutes } from './tree';
export { frameWorkspace } from './framing';
export { flattenTree, hostID } from './tree';
const FolderScene = memo(function FolderScene({ id }: { id: string }) {
  // a folder on a server has its own, read-only plane: nothing of it is read as a local folder
  const onServer = useViewer((state) => {
    const pane = activeWorkspace(state).panes.find((item) => item.id === id);
    return !!pane && hasRemoteLocationScheme(pane.path);
  });
  return (
    <div className="folder-plane">
      <Sidebar paneID={id} />
      {onServer ? <ServerFolder id={id} /> : <FolderExplorer id={id} />}
    </div>
  );
});
/** Whether the space lets a plane's content take pointer input (no grab mode, every transform). */
function useInteractive(): boolean {
  const api = usePluridApi();
  return useSyncExternalStore(
    api.store.subscribe,
    () =>
      !api.getSnapshot().ui.grabMode &&
      api.getSnapshot().configuration.space.transformMode === 'ALL',
  );
}
function FolderContent() {
  const plane = usePluridPlane();
  const interactive = useInteractive();
  const active = planeIsActive(plane);
  // A folder's embedded previews follow its plane, as a preview plane does (see PreviewActivity).
  const activity = useMemo(() => ({ active, interactive }), [active, interactive]);
  return (
    <PreviewActivity.Provider value={activity}>
      <FolderScene id={plane.parameters.id ?? ''} />
    </PreviewActivity.Provider>
  );
}
function PreviewContent() {
  const plane = usePluridPlane();
  const record = useViewer((state) =>
    activeWorkspace(state).panes.find((item) => item.id === plane.parameters.id),
  );
  const interactive = useInteractive();
  if (!record) return <Empty title={tr('This plane is closed')} />;
  if (record.type === 'note')
    return (
      <PreviewFrame activate={() => setActivePane(record.id)}>
        <Suspense fallback={<Loading label={tr('Opening note…')} />}>
          <LazyNotePlane pane={record} visible={planeIsActive(plane)} />
        </Suspense>
      </PreviewFrame>
    );
  // a scratch plane renders where a preview does, so Save As makes it the file's in place
  if (record.type === 'scratch')
    return (
      <PreviewFrame activate={() => setActivePane(record.id)}>
        <Suspense fallback={<Loading label={tr('Opening scratch plane…')} />}>
          <LazyScratchPlane pane={record} visible={planeIsActive(plane)} />
        </Suspense>
      </PreviewFrame>
    );
  if (hasRemoteLocationScheme(record.path))
    return (
      <PreviewFrame activate={() => setActivePane(record.id)}>
        <ServerPreview
          path={record.path}
          paneID={record.id}
          active={planeIsActive(plane)}
          interactive={interactive}
        />
      </PreviewFrame>
    );
  return (
    <PreviewFrame activate={() => setActivePane(record.id)}>
      <PreviewHost
        path={record.path}
        evidence={record.type === 'preview' ? record.evidence : undefined}
        reference={record.type === 'preview' ? record.reference : undefined}
        paneID={record.id}
        active={planeIsActive(plane)}
        interactive={interactive}
        editable
      />
    </PreviewFrame>
  );
}
const LazyZoteroPlane = lazy(() => import('@/renderer/previews/ZoteroPlane'));
const LazyResearchPlane = lazy(() => import('@/renderer/previews/ResearchPlane'));
const LazyScratchPlane = lazy(() => import('@/renderer/editing/ScratchPlane'));
const LazyNotePlane = lazy(() => import('@/renderer/notes/NotePlane'));
const LazyDiffPlane = lazy(() => import('@/renderer/diff/DiffPlane'));
const LazyGitChanges = lazy(() => import('@/renderer/git/GitChanges'));
const LazyCanvasPlane = lazy(() => import('@/renderer/canvases/CanvasPlane'));
const LazyToolLibrary = lazy(() => import('@/renderer/canvases/ToolLibrary'));
const LazyChatPlane = lazy(() => import('@/renderer/chat/ChatPlane'));
const LazySessionPlane = lazy(() => import('@/renderer/chat/SessionPlane'));
const LazyServerPlane = lazy(() => import('@/renderer/local-servers/ServerPlane'));
const LazyBrowserPlane = lazy(() => import('@/renderer/browser/BrowserPlane'));
const LazyMediaPlane = lazy(() => import('@/renderer/media/MediaPlane'));
const LazyLayoutPlane = lazy(() => import('@/renderer/layout/LayoutPlane'));
const LazyJournalPlane = lazy(() => import('@/renderer/journal/JournalPlane'));
const LazyOverviewPlane = lazy(() => import('@/renderer/overview/OverviewPlane'));
const LazyHelpPlane = lazy(() => import('@/renderer/help/HelpPlane'));
const LazyTranscriptPlane = lazy(() => import('@/renderer/live-input/TranscriptPlane'));
const LazyCodesPlane = lazy(() => import('@/renderer/codes/CodesPlane'));
const LazyTaskPlane = lazy(() => import('@/renderer/tasks/TaskPlane'));
const LazyReceiptPlane = lazy(() => import('@/renderer/tasks/ReceiptPlane'));
const LazyCheckPlane = lazy(() => import('@/renderer/fabrication/CheckPlane'));

function CheckContent() {
  const plane = usePluridPlane();
  const pane = useViewer((state) =>
    activeWorkspace(state).panes.find((item) => item.id === plane.parameters.id),
  );
  if (pane?.type !== 'check') return <Empty title={tr('This plane is closed')} />;
  return (
    <PreviewFrame activate={() => setActivePane(pane.id)}>
      <Suspense fallback={<Loading label={tr('Opening check…')} />}>
        <LazyCheckPlane pane={pane} active={planeIsActive(plane)} />
      </Suspense>
    </PreviewFrame>
  );
}

function TaskContent() {
  const plane = usePluridPlane();
  const pane = useViewer((state) =>
    activeWorkspace(state).panes.find((item) => item.id === plane.parameters.id),
  );
  if (pane?.type !== 'task' && pane?.type !== 'receipt')
    return <Empty title={tr('This plane is closed')} />;
  const active = planeIsActive(plane);
  return (
    <PreviewFrame activate={() => setActivePane(pane.id)}>
      <Suspense fallback={<Loading label={tr('Opening task context…')} />}>
        {pane.type === 'task' ? (
          <LazyTaskPlane pane={pane} active={active} />
        ) : (
          <LazyReceiptPlane pane={pane} active={active} />
        )}
      </Suspense>
    </PreviewFrame>
  );
}

function JournalContent() {
  const plane = usePluridPlane();
  const pane = useViewer((state) =>
    activeWorkspace(state).panes.find((item) => item.id === plane.parameters.id),
  );
  if (pane?.type !== 'journal') return <Empty title={tr('This plane is closed')} />;
  return (
    <PreviewFrame activate={() => setActivePane(pane.id)}>
      <Suspense fallback={<Loading label={tr('Opening Journal…')} />}>
        <LazyJournalPlane pane={pane} active={planeIsActive(plane)} />
      </Suspense>
    </PreviewFrame>
  );
}

function OverviewContent() {
  const plane = usePluridPlane();
  const pane = useViewer((state) =>
    activeWorkspace(state).panes.find((item) => item.id === plane.parameters.id),
  );
  if (pane?.type !== 'overview') return <Empty title={tr('This plane is closed')} />;
  return (
    <PreviewFrame activate={() => setActivePane(pane.id)}>
      <Suspense fallback={<Loading label={tr('Opening Overview…')} />}>
        <LazyOverviewPlane pane={pane} />
      </Suspense>
    </PreviewFrame>
  );
}

function TranscriptContent() {
  const plane = usePluridPlane();
  const pane = useViewer((state) =>
    activeWorkspace(state).panes.find((item) => item.id === plane.parameters.id),
  );
  if (pane?.type !== 'transcript') return <Empty title={tr('This plane is closed')} />;
  return (
    <PreviewFrame activate={() => setActivePane(pane.id)}>
      <Suspense fallback={<Loading label={tr('Opening the transcript…')} />}>
        <LazyTranscriptPlane pane={pane} />
      </Suspense>
    </PreviewFrame>
  );
}

function CodesContent() {
  const plane = usePluridPlane();
  const pane = useViewer((state) =>
    activeWorkspace(state).panes.find((item) => item.id === plane.parameters.id),
  );
  if (pane?.type !== 'codes') return <Empty title={tr('This plane is closed')} />;
  return (
    <PreviewFrame activate={() => setActivePane(pane.id)}>
      <Suspense fallback={<Loading label={tr('Opening the codes…')} />}>
        <LazyCodesPlane pane={pane} />
      </Suspense>
    </PreviewFrame>
  );
}

function HelpContent() {
  const plane = usePluridPlane();
  const pane = useViewer((state) =>
    activeWorkspace(state).panes.find((item) => item.id === plane.parameters.id),
  );
  if (pane?.type !== 'help') return <Empty title={tr('This plane is closed')} />;
  return (
    <PreviewFrame activate={() => setActivePane(pane.id)}>
      <Suspense fallback={<Loading label={tr('Opening Help…')} />}>
        <LazyHelpPlane pane={pane} />
      </Suspense>
    </PreviewFrame>
  );
}

function BrowserContent() {
  const plane = usePluridPlane();
  const pane = useViewer((state) =>
    activeWorkspace(state).panes.find((item) => item.id === plane.parameters.id),
  );
  if (pane?.type !== 'browser') return <Empty title={tr('This plane is closed')} />;
  return (
    <PreviewFrame activate={() => setActivePane(pane.id)}>
      <Suspense fallback={<Loading label={tr('Opening browser…')} />}>
        <LazyBrowserPlane pane={pane} active={planeIsActive(plane)} />
      </Suspense>
    </PreviewFrame>
  );
}
function MediaContent() {
  const plane = usePluridPlane();
  const pane = useViewer((state) =>
    activeWorkspace(state).panes.find((item) => item.id === plane.parameters.id),
  );
  if (pane?.type !== 'media') return <Empty title={tr('This plane is closed')} />;
  return (
    <PreviewFrame activate={() => setActivePane(pane.id)}>
      <Suspense fallback={<Loading label={tr('Opening media tools…')} />}>
        <LazyMediaPlane pane={pane} active={planeIsActive(plane)} />
      </Suspense>
    </PreviewFrame>
  );
}
function LayoutContent() {
  const plane = usePluridPlane();
  const pane = useViewer((state) =>
    activeWorkspace(state).panes.find((item) => item.id === plane.parameters.id),
  );
  if (pane?.type !== 'layout') return <Empty title={tr('This plane is closed')} />;
  return (
    <PreviewFrame activate={() => setActivePane(pane.id)}>
      <Suspense fallback={<Loading label={tr('Opening Layout…')} />}>
        <LazyLayoutPlane pane={pane} />
      </Suspense>
    </PreviewFrame>
  );
}
function ServerContent() {
  const plane = usePluridPlane();
  const pane = useViewer((state) =>
    activeWorkspace(state).panes.find((item) => item.id === plane.parameters.id),
  );
  if (pane?.type !== 'server') return <Empty title={tr('This plane is closed')} />;
  return (
    <PreviewFrame activate={() => setActivePane(pane.id)}>
      <Suspense fallback={<Loading label={tr('Opening server controls…')} />}>
        <LazyServerPlane pane={pane} active={planeIsActive(plane)} />
      </Suspense>
    </PreviewFrame>
  );
}

function ToolLibraryContent() {
  const plane = usePluridPlane();
  const pane = useViewer((state) =>
    activeWorkspace(state).panes.find((item) => item.id === plane.parameters.id),
  );
  if (pane?.type !== 'tools') return <Empty title={tr('This plane is closed')} />;
  return (
    <PreviewFrame activate={() => setActivePane(pane.id)}>
      <Suspense fallback={<Loading label={tr('Opening tool library…')} />}>
        <LazyToolLibrary pane={pane} />
      </Suspense>
    </PreviewFrame>
  );
}

function CanvasContent() {
  const plane = usePluridPlane();
  const pane = useViewer((state) =>
    activeWorkspace(state).panes.find((item) => item.id === plane.parameters.id),
  );
  if (pane?.type !== 'canvas') return <Empty title={tr('This plane is closed')} />;
  return (
    <PreviewFrame activate={() => setActivePane(pane.id)}>
      <Suspense fallback={<Loading label={tr('Opening canvas…')} />}>
        <LazyCanvasPlane pane={pane} />
      </Suspense>
    </PreviewFrame>
  );
}

function ChatContent() {
  const plane = usePluridPlane();
  const pane = useViewer((state) =>
    activeWorkspace(state).panes.find((item) => item.id === plane.parameters.id),
  );
  if (pane?.type !== 'chat') return <Empty title={tr('This plane is closed')} />;
  return (
    <PreviewFrame activate={() => setActivePane(pane.id)}>
      <Suspense fallback={<Loading label={tr('Opening Chat…')} />}>
        {pane.externalSessionID ? <LazySessionPlane pane={pane} /> : <LazyChatPlane pane={pane} />}
      </Suspense>
    </PreviewFrame>
  );
}

function ComparisonContent() {
  const plane = usePluridPlane();
  const record = useViewer((state) =>
    activeWorkspace(state).panes.find((item) => item.id === plane.parameters.id),
  );
  if (record?.type !== 'diff' && record?.type !== 'git-changes')
    return <Empty title={tr('This plane is closed')} />;
  return (
    <PreviewFrame activate={() => setActivePane(record.id)}>
      <Suspense fallback={<Loading label={tr('Opening comparison…')} />}>
        {record.type === 'diff' ? (
          <LazyDiffPlane pane={record} />
        ) : (
          <LazyGitChanges
            path={record.path}
            paneID={record.id}
            manual={record.activation === 'manual'}
          />
        )}
      </Suspense>
    </PreviewFrame>
  );
}
const LazyTerminalPlane = lazy(() =>
  import('@/renderer/terminals/TerminalPlane').then((module) => ({
    default: module.TerminalPlane,
  })),
);
export function TerminalContent() {
  const plane = usePluridPlane();
  const pane = useViewer((state) =>
    activeWorkspace(state).panes.find((pane) => pane.id === plane.parameters.id),
  );
  useTerminalAuthority();
  const space = useViewer(activeWorkspace);
  const scope = JSON.stringify([
    space.id,
    space.epoch,
    pane?.path,
    pane?.type === 'terminal' && pane.profileID,
  ]);
  if (pane?.type === 'terminal' && pane.definitionPlane !== undefined && space.definition?.key)
    return <DefinitionTerminal pane={pane} />;
  // a shell on a server starts from the person's choice in this window, never from a saved state
  if (pane?.type === 'terminal' && hasRemoteLocationScheme(pane.path))
    return <ServerTerminal key={pane.id} pane={pane} />;
  if (
    pane?.type === 'terminal' &&
    !pane.gitAction &&
    pane.profileID !== gitTerminalProfileID &&
    (pane.startOnOpen === false || terminalStartDeferred(pane.id)) &&
    !terminalStartAllowed(pane.id, scope)
  )
    return <StoppedTerminal key={pane.id} pane={pane} scope={scope} />;
  return pane?.type === 'terminal' ? (
    <Suspense fallback={<Loading label={tr('Opening terminal…')} />}>
      <LazyTerminalPlane pane={pane} />
    </Suspense>
  ) : (
    <Empty title={tr('This plane is closed')} />
  );
}
function SearchContent() {
  const plane = usePluridPlane();
  return <SearchExplorer id={plane.parameters.id ?? ''} />;
}
function CollectionContent() {
  const plane = usePluridPlane();
  const id = plane.parameters.id ?? '';
  const collection = useViewer((state) => {
    const space = activeWorkspace(state);
    const pane = space.panes.find((item) => item.id === id);
    return pane?.type === 'collection'
      ? space.collections?.find((item) => item.id === pane.collectionID)
      : undefined;
  });
  if (collection?.kind === 'zotero')
    return (
      <PreviewFrame activate={() => setActivePane(id)}>
        <Suspense fallback={<Loading label={tr('Opening Zotero Library…')} />}>
          <LazyZoteroPlane key={collection.id} />
        </Suspense>
      </PreviewFrame>
    );
  if (collection?.kind === 'research')
    return (
      <PreviewFrame activate={() => setActivePane(id)}>
        <Suspense fallback={<Loading label={tr('Opening research collection…')} />}>
          <LazyResearchPlane key={JSON.stringify(collection)} paneID={id} collection={collection} />
        </Suspense>
      </PreviewFrame>
    );
  return <CollectionExplorer id={id} />;
}
/**
 * Each plane's content carries its pane's id: a plane is found by it whether or not its
 * header shows (focus, hints, directional focus). `display: contents` leaves the layout as it was.
 */
const marked = (Content: React.ComponentType): React.ComponentType =>
  function MarkedPlane() {
    const plane = usePluridPlane();
    const id = plane.parameters.id ?? '';
    // the plane the space frames, for review runs' checks (tools/review/checks.ts)
    const inView = useViewer((state) => !!id && activeWorkspace(state).activePane === id);
    return (
      <div
        className="pane-marker"
        data-viewer-pane={id}
        data-plane-in-view={inView ? 'true' : undefined}
      >
        <Content />
      </div>
    );
  };
const planes: PluridPlane<React.ComponentType>[] = [
  {
    route: '/checks/:id',
    component: marked(CheckContent),
    pinnable: true,
    head: { title: tr('Job check') },
  },
  { route: '/tasks/:id', component: marked(TaskContent), pinnable: false },
  { route: '/receipts/:id', component: marked(TaskContent), pinnable: false },
  { route: '/servers/:id', component: marked(ServerContent), pinnable: false },
  { route: '/browsers/:id', component: marked(BrowserContent), pinnable: false },
  { route: '/media/:id', component: marked(MediaContent), pinnable: false },
  { route: '/layouts/:id', component: marked(LayoutContent), pinnable: false },
  { route: '/journals/:id', component: marked(JournalContent), pinnable: false },
  { route: '/overviews/:id', component: marked(OverviewContent), pinnable: false },
  { route: '/help/:id', component: marked(HelpContent), pinnable: false },
  { route: '/transcripts/:id', component: marked(TranscriptContent), pinnable: false },
  { route: '/codes/:id', component: marked(CodesContent), pinnable: false },
  { route: '/tools/:id', component: marked(ToolLibraryContent), pinnable: false },
  { route: '/canvases/:id', component: marked(CanvasContent), pinnable: false },
  { route: '/chats/:id', component: marked(ChatContent), pinnable: false },
  { route: '/diffs/:id', component: marked(ComparisonContent), pinnable: false },
  { route: '/git-changes/:id', component: marked(ComparisonContent), pinnable: false },
  { route: '/terminals/:id', component: marked(TerminalContent), pinnable: false },
  { route: '/folders/:id', component: marked(FolderContent), pinnable: false },
  { route: '/searches/:id', component: marked(SearchContent), pinnable: false },
  { route: '/collections/:id', component: marked(CollectionContent), pinnable: false },
  {
    route: '/previews/:id',
    component: marked(PreviewContent),
    head: { title: tr('Viewer') },
    pinnable: ({ parameters }) =>
      activeWorkspace().panes.some((pane) => pane.id === parameters.id && pane.type === 'note'),
  },
];
type PlaneLabels = ReadonlyMap<string, { label: string; path?: string }>;
type LabelledWorkspace = Pick<Workspace, 'panes' | 'collections'>;
/** Planes that show no file, folder or page: their path is an internal name. */
const pathless = ['tools', 'overview', 'journal', 'help', 'transcript'];

/** What the map calls each of the engine's planes, worked out once for a tree and its panes. */
function createPlaneLabels() {
  let last: { tree?: TreePlane[]; panes: Workspace['panes']; labels: PlaneLabels } | undefined;
  return (tree: TreePlane[] | undefined, space: LabelledWorkspace): PlaneLabels => {
    if (last && last.tree === tree && last.panes === space.panes) return last.labels;
    const panes = new Map(space.panes.map((pane) => [pane.id, pane]));
    const labels = new Map<string, { label: string; path?: string }>();
    for (const node of tree ? flattenTree(tree) : []) {
      const pane = panes.get(hostID(node));
      if (!pane) continue;
      const collection =
        pane.type === 'collection'
          ? space.collections?.find((item) => item.id === pane.collectionID)
          : undefined;
      labels.set(node.planeID, {
        label: paneTitle(pane, collection?.name),
        path:
          pane.type === 'browser' ? pane.url : pathless.includes(pane.type) ? undefined : pane.path,
      });
    }
    last = { tree, panes: space.panes, labels };
    return labels;
  };
}

export function WorkspaceSurface({
  engine,
  surface,
  onReady,
  onOverviewChange,
}: {
  engine: RefObject<PluridApplicationHandle | null>;
  surface: RefObject<HTMLDivElement | null>;
  onReady: () => void;
  onOverviewChange?: (overview: SpatialOverviewHandle | undefined) => void;
}) {
  const space = useViewer(activeWorkspace);
  const look = useViewer(effectiveWindowLook);
  const workspace = useWorkspace();
  // this workspace's own settings over the general ones (domain/preferences/overrides.ts)
  const general = useViewer(effectiveWindowUI);
  // the theme's colours for plurid, only a custom theme's: the built-in ones are plurid's look already
  const theme = useTheme(useViewer(effectiveWindowSettings), look);
  const palette = useMemo(
    () =>
      theme.id.startsWith('viewer-')
        ? undefined
        : {
            space: theme.shell.space,
            surface: theme.shell.surface,
            ink: theme.shell.ink,
            accent: theme.shell.accent,
          },
    [theme],
  );
  const preferences = useMemo(() => general.space, [general]);
  // automatic, the minimap comes with the third plane and goes with it
  const minimapVisible = minimapShown(preferences, space.panes.length);
  const [size, setSize] = useState({ width: 992, height: 692 });
  const [api, setApi] = useState<PluridApi | null>(null);
  const labelsVersion = useMemo(
    () => [space.panes, space.collections],
    [space.panes, space.collections],
  );
  const planeLabels = useMemo(createPlaneLabels, [space.collections]);
  const overview = useSpatialOverview({
    root: surface,
    enabled: !!api,
    epoch: space.id + ':' + (space.epoch ?? 0),
    labelsVersion,
    subscribeEngine: (listener) => workspace.subscribeEngine(listener),
    isDocked: () => workspace.isDocked(),
    hasPlanes: () => {
      const current = activeWorkspace();
      return current.panes.length > 0 || current.roots.length > 0;
    },
    minimapApplied: () => api?.getSnapshot().configuration.elements.minimap?.show === true,
    minimapShown: () => minimapVisible,
    viewcubeConcealed: () => api?.getSnapshot().configuration.elements.viewcube?.conceal,
    corner: () => preferences.minimapCorner,
    labelForPlane: (engineID) => planeLabels(engine.current?.tree.get(), space).get(engineID),
    onNavigate: (engineID) => {
      const node = engine.current
        ? flattenTree(engine.current.tree.get()).find((item) => item.planeID === engineID)
        : undefined;
      if (!node || !activeWorkspace().panes.some((item) => item.id === hostID(node))) return;
      workspace.rememberView?.();
      setActivePane(hostID(node));
      focusPlane(hostID(node), true);
    },
  });
  const map = overview.expanded
    ? surface.current?.querySelector<HTMLElement>('[data-plurid-overlay="minimap"]')
    : null;
  const minimap = minimapVisible || overview.requested;
  useEffect(() => onOverviewChange?.(overview), [overview, onOverviewChange]);
  useEffect(() => () => onOverviewChange?.(undefined), [onOverviewChange]);
  // each engine, once ready: new roots open beside the plane in use, and no root moves
  useEffect(() => {
    if (api && engine.current) return placeRoots(engine.current);
  }, [api, engine]);
  useEffect(() => {
    let retiling: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) {
        const next = { width: Math.round(width), height: Math.round(height) };
        setSize((previous) =>
          previous.width === next.width && previous.height === next.height ? previous : next,
        );
        // tiled planes keep their layout in the new size, as tmux's panes do
        if (activeWorkspace().tiling) {
          clearTimeout(retiling);
          retiling = setTimeout(() => applyTiling(engine, surface), 120);
        } else refitWorkspace(engine, surface);
      }
    });
    if (surface.current) observer.observe(surface.current);
    return () => {
      observer.disconnect();
      clearTimeout(retiling);
    };
  }, [surface, engine]);
  // a tiled plane closed, or the workspace opened tiled: the rest take its place
  const tiled = space.tiling?.panes
    .filter((id) => space.panes.some((pane) => pane.id === id))
    .join('\n');
  useEffect(() => {
    if (tiled) reconcileTiling(engine, surface);
  }, [tiled, engine, surface]);
  // The engine needs a stable `view` array: rebuild it only when a route changes.
  const routes = surfaceRoutes(space);
  const view = useMemo(() => (routes ? routes.split('\n') : []), [routes]);
  // A new epoch (workspace reset) needs a fresh adapter for the same workspace ID.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const storage = useMemo(() => storageAdapter(space.id), [space.id, space.epoch]);
  const configuration = useMemo(
    () =>
      surfaceConfiguration({
        look,
        size,
        preferences,
        minimap,
        color: space.spaceColor,
        palette,
        tiled: !!space.tiling,
      }),
    [look, size, preferences, minimap, space.spaceColor, palette, space.tiling],
  );
  useEffect(() => {
    if (!api) return;
    let publishing = false;
    let disposed = false;
    let scheduled = false;
    const synchronize = () => {
      if (publishing || api.store !== engine.current?.store) return;
      const { elements, space: engineSpace } = api.getSnapshot().configuration;
      if (
        elements.toolbar.show === preferences.toolbar &&
        elements.minimap?.show === minimap &&
        elements.viewcube.show === preferences.viewcube &&
        elements.planeBridge?.show === !space.tiling &&
        elements.planeLinks?.show === !space.tiling &&
        elements.plane.controls.show === preferences.planeHeaders &&
        elements.plane.resizable === preferences.resizing &&
        elements.plane.backface === 'visible' &&
        engineSpace.gestures?.wheel === configuration.space?.gestures?.wheel &&
        engineSpace.gestures?.dragHandle === configuration.space?.gestures?.dragHandle &&
        (engineSpace.gestures?.selection?.target ?? 'chrome') === 'chrome' &&
        ['shift', 'ctrl', 'meta'].every((modifier) =>
          (engineSpace.gestures?.selection?.modifiers ?? ['shift', 'ctrl', 'meta']).some(
            (enabled) => enabled === modifier,
          ),
        ) &&
        engineSpace.navigation?.childFraming === 'plane' &&
        engineSpace.bridge?.planeAngle === 90.1 &&
        engineSpace.transformOrigin.show === preferences.origin
      )
        return;
      // Saved engine configuration must not undo the host's preference migration,
      // including when the engine restores its measured tree after hydration.
      publishing = true;
      api.pubsub.publish({ topic: PLURID_PUBSUB_TOPIC.CONFIGURATION, data: configuration });
      publishing = false;
    };
    synchronize();
    // A configuration publish dispatches several engine actions. Reapplying
    // preferences between those actions can restore the previous transform
    // mode through the engine's live configuration bridge.
    const unsubscribe = api.store.subscribe(() => {
      if (publishing || disposed || scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        if (!disposed) synchronize();
      });
    });
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [api, configuration, preferences, minimap, engine, space.tiling]);
  // Stable callbacks: the engine memoizes plane chrome on their identity, so inline
  // functions would re-render every plane header on each store change.
  const handleReady = (api: PluridApi) => {
    setApi(api);
    onReady();
    if (space.layout) {
      requestAnimationFrame(() => {
        try {
          workspace.restoreLayout(space.layout!);
        } catch (error) {
          report(error);
        }
      });
    } else if (!Object.keys(space.arrangement).length)
      requestAnimationFrame(() => frameWorkspace(engine, surface));
    else {
      const active = space.activePane || space.roots[0];
      if (active)
        requestAnimationFrame(() => frameWorkspace(engine, surface, [active], { recover: true }));
    }
  };
  const readyRef = useRef(handleReady);
  readyRef.current = handleReady;
  const onEngineReady = useCallback((api: PluridApi) => readyRef.current(api), []);
  const renderPlaneControls = useCallback(
    (context: Parameters<typeof PlaneHeader>[0]['context']) => <PlaneHeader context={context} />,
    [],
  );
  const renderPinnedControls = useCallback(
    (context: Parameters<typeof PinnedHeader>[0]['context']) => <PinnedHeader context={context} />,
    [],
  );
  const renderEmpty = useCallback(
    () => (
      <Empty title={tr('No open planes')}>
        <div className="empty-actions">
          <button className="primary" disabled={!api} onClick={() => workspace.newRootFolder()}>
            {tr('New Files Plane')}
          </button>
          <button
            disabled={!api}
            onClick={() => {
              void window.viewer
                .chooseFolder()
                .then((path) => {
                  if (path) return workspace.openPath(path);
                })
                .catch(report);
            }}
          >
            {tr('Open Folder…')}
          </button>
        </div>
      </Empty>
    ),
    [api, workspace],
  );
  return (
    <div
      className="workspace-surface"
      data-viewer-overview-only={!minimapVisible || undefined}
      tabIndex={-1}
      ref={surface}
      onKeyDownCapture={(event) => {
        if (!(event.target as Element).closest('.terminal-plane') && event.key !== undefined) {
          const header = (event.target as Element).closest<HTMLElement>('[data-viewer-plane]');
          if (header) routeFileKeyboard(header.dataset.viewerPlane!, event);
          if (event.isPropagationStopped()) return;
        }
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const hit = (event.target as Element).closest<HTMLButtonElement>(
          'button[data-plurid-minimap-plane]',
        );
        if (!hit) return;
        // Keep the engine/window Enter and Space shortcuts from taking a native
        // minimap button's activation. Its click owns one camera navigation.
        event.preventDefault();
        event.stopPropagation();
        hit.click();
      }}
      onClickCapture={(event) => {
        if (overview.expanded) return;
        const hit = (event.target as Element).closest<HTMLElement>('[data-plurid-minimap-plane]');
        if (!hit || !engine.current) return;
        const node = flattenTree(engine.current.tree.get()).find(
          (node) => node.planeID === hit.dataset.pluridMinimapPlane,
        );
        if (node && activeWorkspace().panes.some((pane) => pane.id === hostID(node))) {
          workspace.rememberView?.();
          setActivePane(hostID(node));
          if (event.detail) focusPlane(hostID(node), true);
        }
        // Native minimap navigation frames the plane. Only bind the host context here;
        // issuing a second camera command would interrupt the engine's tween.
      }}
    >
      <PluridApplication
        key={space.id + ':' + (space.epoch ?? 0)}
        ref={engine}
        id={`viewer-${space.id}`}
        planes={planes}
        view={view}
        configuration={configuration}
        useLocalStorage
        storageAdapter={storage}
        onReady={onEngineReady}
        renderPlaneControls={renderPlaneControls}
        renderPinnedControls={renderPinnedControls}
        renderEmpty={renderEmpty}
      />
      {map && engine.current && (
        <OverviewSearch api={engine.current} map={map} close={overview.close} />
      )}
    </div>
  );
}

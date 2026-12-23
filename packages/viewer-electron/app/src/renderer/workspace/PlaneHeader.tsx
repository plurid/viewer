import { inSentence, tr } from '@/domain/language/text';
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { PluridPlaneChromeContext, TreePlane } from '@plurid/plurid-data';
import {
  activeWorkspace,
  refreshClipboard,
  report,
  setActivePane,
  useFolderPresentation,
  useViewer,
} from '@/renderer/state/store';
import { activeLens, useLenses } from '@/renderer/state/lenses';
import { lensCommandID, lensMenuIDs } from '@/renderer/commands/lenses';
import { planeLayoutCommandIDs } from '@/domain/workspaces/plane-layout';
import { focusPlane } from './sessions';
import { useCommands, useCommandRevision } from '@/renderer/commands/context';
import type { CommandRequest } from '@/renderer/commands/registry';
import { Icon } from '@/renderer/ui/Icon';
import { FileName } from '@/renderer/ui/FileName';
import { IconButton } from '@/renderer/ui/primitives';
import { ContextMenu } from '@/renderer/ui/ContextMenu';
import { setPreviewControlsSlot } from '@/renderer/previews/controls';
import { useWorkspace } from './context';
import { baseName, paneTitle } from '@/domain/workspaces/planes';
import { displayLocation, hasRemoteLocationScheme } from '@/domain/remote/location';
import { serverOf, useServers } from '@/renderer/remote/servers';
import { serverTerminalTitle } from '@/domain/remote/terminal';
import { hostID } from './tree';
import { buffersGeneration, heldBuffer, subscribeBuffers } from '@/renderer/editing/buffers';
import { GitBranch } from '@/renderer/git/status';
import { DiscoverButton, PinnedTools } from '@/renderer/commands/PinnedTools';
import { effectiveWindowUI } from '@/renderer/state/effective-ui';
import { RelatedPlanes } from './RelatedPlanes';
import { useShortcutGlyphs } from '@/renderer/keys/hints';
import { headerItem, headerMenu, spillMenu, useHeaderOverflow } from './header-overflow';

/** The View menu's choices, which lead "…" as the View submenu once the button gives way. */
const viewModeIDs = [
  'view-list',
  'view-grid',
  'view-columns',
  'view-gallery',
  'view-map',
  'view-sizes',
  'view-side-by-side',
  'view-stacked',
];

/** Chooses and edits a folder's lenses; shown once the folder has one, and on the Map. */
function LensButton({
  path,
  map,
  open,
  onOpen,
}: {
  path: string;
  map: boolean;
  open: boolean;
  onOpen(event: React.MouseEvent<HTMLButtonElement>, ids: string[], initialID?: string): void;
}) {
  const { data } = useLenses(path);
  const presentation = useFolderPresentation(path);
  if (!data?.lenses.length && !map) return null;
  const current = activeLens(data, {
    group: map ? 'lens' : presentation.group,
    lens: presentation.lens,
  });
  const ids = lensMenuIDs(data);
  return (
    <button
      {...headerItem('lens', 7, ids)}
      className="plane-view-button plane-lens-button"
      aria-label={current ? tr('Lens: {name}', { name: current.lens.name }) : tr('Lenses')}
      title={current ? tr('Lens: {name}', { name: current.lens.name }) : tr('Lenses')}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={(event) => onOpen(event, ids, current && lensCommandID(current.lens.id))}
    >
      <Icon name="lens" size={15} />
      {current && <span className="plane-lens-name">{current.lens.name}</span>}
      <Icon name="down" size={10} />
    </button>
  );
}
export function PlaneHeader({ context }: { context: PluridPlaneChromeContext }) {
  const workspace = useWorkspace();
  const node = context.treePlane as TreePlane;
  const id = hostID(node);
  const pane = useViewer((state) => activeWorkspace(state).panes.find((item) => item.id === id));
  const partner = useViewer((state) => {
    const panes = activeWorkspace(state).panes;
    const other =
      pane?.type === 'folder' && pane.pair
        ? panes.find((item) => item.id === pane.pair)
        : undefined;
    return other?.type === 'folder' && other.pair === id ? other : undefined;
  });
  const collection = useViewer((state) =>
    activeWorkspace(state).collections?.find(
      (value) => pane?.type === 'collection' && value.id === pane.collectionID,
    ),
  );
  // a dot for text not saved: a file's edits, or a scratch plane's text
  useSyncExternalStore(subscribeBuffers, buffersGeneration);
  // a folder on a server: its plane has no view modes, lenses or Git of its own, and its search
  // is a walk on the server (server-search)
  const onServer = pane?.type === 'folder' && hasRemoteLocationScheme(pane.path);
  // a file read from a server: its title says where it is as the person would type it
  const serverFile = pane?.type === 'preview' && hasRemoteLocationScheme(pane.path);
  // a terminal on a server: its title names the server, as the place it runs
  const serverTerminal = pane?.type === 'terminal' && hasRemoteLocationScheme(pane.path);
  const server = serverOf(
    pane?.path ?? '',
    useServers(onServer || serverFile || serverTerminal).connections,
  );
  const unsaved =
    pane?.type === 'scratch'
      ? !!heldBuffer(pane.bufferID)?.text
      : (pane?.type === 'preview' || pane?.type === 'diff') && !!pane.bufferID;
  // as this window shows them: its profile's and its workspace's own over the general settings
  const dragging = useViewer((state) => effectiveWindowUI(state).space.dragging);
  const copyToPair = useShortcutGlyphs('copy-to-pair');
  const moveToPair = useShortcutGlyphs('move-to-pair');
  const controls = useViewer((state) => effectiveWindowUI(state).space.headerControls);
  const registry = useCommands();
  const revision = useCommandRevision(id);
  // some commands' availability depends on which plane is active
  const active = useViewer((state) => state.activePane === id);
  const [menu, setMenu] = useState<{
    kind: 'view' | 'actions' | 'lens' | 'layout';
    anchor: HTMLButtonElement;
    x: number;
    y: number;
    request: CommandRequest;
    initialID?: string;
  } | null>(null);
  // Pinned, the plane's content floats in the pinned layer and this header stays behind in the
  // space, hidden: a format's tools then stand in its content, as where a plane has no header.
  const pinned = !!node.pinned;
  const slot = useCallback(
    (element: HTMLDivElement | null) => setPreviewControlsSlot(id, pinned ? null : element),
    [id, pinned],
  );
  const header = useRef<HTMLDivElement>(null);
  const lead = useHeaderOverflow(header);
  const request = useMemo(
    (): CommandRequest => ({
      paneID: id,
      scope:
        pane?.type === 'folder'
          ? 'folder'
          : pane?.type === 'search' || pane?.type === 'collection'
            ? 'files'
            : 'preview',
      context: { paneID: id, selection: [], path: pane?.path },
    }),
    [id, pane?.type, pane?.path],
  );
  // listing evaluates every command; once per change of this plane's commands, not per render
  const available = useMemo(
    () => registry.list(request),
    // `revision`, `pane` and `active` are the inputs the listed commands read
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [registry, request, revision, pane, active],
  );
  const parentShown = controls.parent && available.some((item) => item.id === 'parent-plane');
  const run = (command: string) => {
    setActivePane(id);
    void registry
      .invoke(command, request)
      .then(() => {
        // text commands leave the focus in the editor
        if (
          ![
            'search',
            'server-search',
            'close-plane',
            'parent-plane',
            'edit-file',
            'save-file',
            'save-file-as',
            'revert-file',
            'done-editing',
          ].includes(command)
        )
          focusPlane(id, true);
      })
      .catch(report);
  };
  const openMenu = (
    event: React.MouseEvent<HTMLButtonElement>,
    ids?: string[],
    kind: 'view' | 'actions' | 'lens' | 'layout' = ids ? 'view' : 'actions',
    initialID?: string,
  ) => {
    if (menu?.kind === kind) {
      setMenu(null);
      return;
    }
    setActivePane(id);
    void refreshClipboard(true);
    const rect = event.currentTarget.getBoundingClientRect();
    const target = registry.context(id);
    setMenu({
      kind,
      initialID: kind === 'view' && pane?.type === 'folder' ? 'view-' + view : initialID,
      anchor: event.currentTarget,
      x: rect.left,
      y: rect.bottom + 5,
      request: {
        ...request,
        context: target ?? request.context,
        scope: target?.selection.length ? 'files' : request.scope,
        ids,
      },
    });
  };
  // how a folder shows its items, whether it is on this Mac or on a server
  const view =
    pane?.type === 'folder' ? (pane.sizes && !onServer ? 'sizes' : pane.mode) : undefined;
  const viewButton = view && pane?.type === 'folder' && controls.view && (
    <button
      {...headerItem('view', 4, viewModeIDs)}
      className="plane-view-button"
      aria-label={tr('View mode')}
      title={tr('View as {view}', {
        view: inSentence(tr(view[0]!.toUpperCase() + view.slice(1))),
      })}
      aria-haspopup="dialog"
      aria-expanded={menu?.kind === 'view'}
      onClick={(event) => openMenu(event, viewModeIDs)}
    >
      <Icon name={view} size={17} />
      <Icon name="down" size={10} />
    </button>
  );
  return (
    <div
      ref={header}
      className="plane-controls"
      data-viewer-plane={id}
      data-scroll-selected={context.scrollSelected || undefined}
      onPointerDown={() => setActivePane(id)}
    >
      {parentShown && (
        <IconButton
          {...headerItem('parent', 2, ['parent-plane'])}
          icon="parent-plane"
          label={tr('Back to parent plane')}
          onClick={() => run('parent-plane')}
        />
      )}
      <RelatedPlanes id={id} parentShown={parentShown} />
      {pane?.type === 'folder' && (controls.sidebar || controls.back || controls.forward) && (
        <div className="plane-navigation">
          {controls.sidebar && (
            <IconButton
              {...headerItem('sidebar', 6, ['plane-sidebar'])}
              icon="sidebar"
              label={
                pane.sidebar?.visible !== false
                  ? tr('Hide plane navigation')
                  : tr('Show plane navigation')
              }
              aria-pressed={pane.sidebar?.visible !== false}
              onClick={() => run('plane-sidebar')}
            />
          )}
          {controls.back && (
            <IconButton
              {...headerItem('back', 3, ['back'])}
              icon="left"
              label={tr('Back')}
              disabled={!available.some((item) => item.id === 'back')}
              onClick={() => run('back')}
            />
          )}
          {controls.forward && (
            <IconButton
              {...headerItem('forward', 5, ['forward'])}
              icon="right"
              className="plane-forward"
              label={tr('Forward')}
              disabled={!available.some((item) => item.id === 'forward')}
              onClick={() => run('forward')}
            />
          )}
        </div>
      )}
      <span
        className="plane-heading"
        data-plurid-drag-handle={dragging ? '' : undefined}
        data-plurid-selection-handle=""
        data-dragging={dragging}
        onPointerDownCapture={(event) => {
          if (
            event.button !== 0 ||
            event.shiftKey ||
            event.metaKey ||
            event.ctrlKey ||
            event.altKey ||
            event.defaultPrevented
          )
            return;
          // The engine evaluates this press on its native bubble listener. Select first,
          // keeping a deliberate multi-selection when this plane already belongs to it.
          workspace.selectForDrag(id);
          setActivePane(id);
        }}
        title={
          (onServer || serverFile || serverTerminal) && pane
            ? server
              ? displayLocation(pane.path, server.connection)
              : baseName(pane.path)
            : pane?.type === 'help' || pane?.type === 'transcript'
              ? undefined
              : pane?.path
        }
        onDoubleClick={() => {
          if (pane?.type === 'folder') run('path');
        }}
      >
        <Icon
          name={
            onServer
              ? 'network'
              : pane?.type === 'folder'
                ? 'folder'
                : pane?.type === 'terminal'
                  ? 'terminal'
                  : pane?.type === 'server'
                    ? 'code'
                    : pane?.type === 'help'
                      ? 'help'
                      : pane?.type === 'transcript'
                        ? 'microphone'
                        : 'file'
          }
          size={16}
        />
        {onServer && server && baseName(pane.path) === '/' ? (
          // the server's top folder goes by the server's name
          <span className="plane-title">{server.connection.name}</span>
        ) : serverTerminal && pane ? (
          <span className="plane-title">
            {serverTerminalTitle(server?.connection.name ?? tr('Server'), pane.path)}
          </span>
        ) : (pane?.type === 'folder' || pane?.type === 'preview') &&
          paneTitle(pane, collection?.name) === baseName(pane.path) ? (
          // a file's or a folder's own name loses its middle and keeps its extension
          <FileName className="plane-title" name={baseName(pane.path)} />
        ) : (
          <span className="plane-title">
            {pane ? paneTitle(pane, collection?.name) : tr('Plane')}
          </span>
        )}
        {unsaved && (
          <span
            className="plane-unsaved"
            role="img"
            aria-label={tr('Unsaved')}
            title={tr('Unsaved')}
          />
        )}
        {partner && (
          // a commander's pair: which plane ⌃⌘C copies to
          <span
            className="plane-pair"
            role="img"
            aria-label={tr('Paired with {baseName}', { baseName: baseName(partner.path) })}
            title={
              pane?.type === 'folder' && pane.pairSync
                ? tr('Paired with {baseName}{value}{value2}; they follow each other', {
                    baseName: baseName(partner.path),
                    value: copyToPair ? tr(': {keys} copies there', { keys: copyToPair }) : '',
                    value2: moveToPair ? tr(', {keys} moves', { keys: moveToPair }) : '',
                  })
                : tr('Paired with {baseName}{value}{value2}', {
                    baseName: baseName(partner.path),
                    value: copyToPair ? tr(': {keys} copies there', { keys: copyToPair }) : '',
                    value2: moveToPair ? tr(', {keys} moves', { keys: moveToPair }) : '',
                  })
            }
          >
            {pane?.type === 'folder' && pane.pairSync ? '⇉' : '⇄'}
          </span>
        )}
      </span>
      {onServer ? (
        <>
          {viewButton}
          {controls.search && (
            <IconButton
              {...headerItem('search', 4, ['server-search'])}
              icon="search"
              className="plane-search-button"
              label={
                registry.context(id)?.searchOpen ? tr('Close search') : tr('Search this folder')
              }
              aria-pressed={!!registry.context(id)?.searchOpen}
              onClick={() => run('server-search')}
            />
          )}
        </>
      ) : pane?.type === 'folder' ? (
        <>
          <span className="plane-header-item" {...headerItem('git', 8, ['git-changes'])}>
            <GitBranch path={pane.path} paneID={pane.id} />
          </span>
          {viewButton}
          <LensButton
            path={pane.path}
            map={view === 'map'}
            open={menu?.kind === 'lens'}
            onOpen={(event, ids, current) => openMenu(event, ids, 'lens', current)}
          />
          {controls.search && (
            <IconButton
              {...headerItem('search', 4, ['search'])}
              icon="search"
              className="plane-search-button"
              label={
                registry.context(id)?.searchOpen ? tr('Close search') : tr('Search this folder')
              }
              aria-pressed={!!registry.context(id)?.searchOpen}
              onClick={() => run('search')}
            />
          )}
        </>
      ) : (
        <div className="plane-module-controls" ref={slot} />
      )}
      {(controls.layout || controls.frame || controls.dock) && (
        <div className="plane-spatial-controls">
          {controls.layout && (
            <IconButton
              {...headerItem('layout', 8, planeLayoutCommandIDs)}
              icon="arrange"
              label={tr('Layout')}
              className="plane-layout-button"
              aria-haspopup="dialog"
              aria-expanded={menu?.kind === 'layout'}
              onClick={(event) => openMenu(event, planeLayoutCommandIDs, 'layout')}
            />
          )}
          {controls.frame && (
            <IconButton icon="frame" label={tr('Frame plane')} onClick={() => run('frame-plane')} />
          )}
          {controls.dock && (
            <IconButton
              icon="dock"
              // a help tag in sentence case, as every header button's: the command's name is a
              // menu item's, in Title Case
              label={
                available.find((item) => item.id === 'dock')?.label === tr('Reveal Space')
                  ? tr('Reveal space')
                  : tr('Dock plane')
              }
              onClick={() => run('dock')}
            />
          )}
        </div>
      )}
      {controls.pins && pane && <PinnedTools pane={pane} scope={request.scope} />}
      {controls.discover && pane && <DiscoverButton pane={pane} scope={request.scope} />}
      {(controls.actions || lead.length > 0) && (
        <IconButton
          {...(controls.actions ? headerMenu : spillMenu)}
          icon="more"
          label={
            pane?.type === 'folder'
              ? tr('Folder actions')
              : pane?.type === 'search'
                ? tr('Search actions')
                : pane?.type === 'terminal'
                  ? tr('Terminal actions')
                  : pane?.type === 'journal'
                    ? tr('Journal actions')
                    : pane?.type === 'overview'
                      ? tr('Overview actions')
                      : pane?.type === 'help'
                        ? tr('Help actions')
                        : pane?.type === 'transcript'
                          ? tr('Transcript actions')
                          : pane?.type === 'layout'
                            ? tr('Layout actions')
                            : pane?.type === 'server'
                              ? tr('Server actions')
                              : tr('Preview actions')
          }
          aria-haspopup="dialog"
          aria-expanded={menu?.kind === 'actions'}
          onClick={(event) => openMenu(event)}
        />
      )}
      {controls.close && (
        <IconButton icon="close" label={tr('Close plane')} onClick={() => run('close-plane')} />
      )}
      {menu && (
        <ContextMenu
          key={menu.kind}
          position={menu}
          request={menu.request}
          anchor={menu.anchor}
          onClose={() => setMenu(null)}
          choiceList={menu.kind !== 'actions'}
          initialID={menu.initialID}
          label={
            {
              view: tr('View mode'),
              lens: tr('Lenses'),
              layout: tr('Layout'),
              actions: tr('Plane actions'),
            }[menu.kind]
          }
          lead={menu.kind === 'actions' ? lead : undefined}
        />
      )}
    </div>
  );
}

import { countedText, tr } from '@/domain/language/text';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import type { DragEvent, HTMLAttributes, ReactNode, RefObject } from 'react';
import type { FileEntry, FolderPane, ShownView } from '@/domain/contracts';
import { browsable, indexEntries, reconcileSelection } from '@/domain/files/entries';
import type { FileGrouping } from '@/domain/files/entries';
import { plural } from '@/domain/plural';
import type { FolderPresentation } from '@/domain/preferences/folder-presentation';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import { useCommands } from '@/renderer/commands/context';
import { editable } from '@/renderer/commands/editing';
import { serverCommandID } from '@/renderer/commands/on-server';
import type { CommandRequest } from '@/renderer/commands/registry';
import { preloadPreviewFor } from '@/renderer/previews/module-loading';
import {
  activeWorkspace,
  getState,
  historyNavigate,
  navigate,
  refreshClipboard,
  report,
  setActivePane,
} from '@/renderer/state/store';
import { ContextMenu } from '@/renderer/ui/ContextMenu';
import { browseSession, useBrowseField } from '@/renderer/workspace/sessions';
import { useColumnNavigation } from './column-navigation';
import { useFileDrop } from './file-drop';
import { folderDragNavigation } from './folder-drag';
import { routeExplorerInput } from './input';
import { useListNavigation } from './ListNavigation';
import type { MapControls } from './map/MapView';
import { mouseHistoryDirection, mouseHistoryTarget } from './mouse-navigation';
import { recordScroll, useScrollRestore } from './scroll-restore';
import { fixedSections, gridRows, gridStep } from './sections';
import type { ViewSections } from './sections';
import { blankFileSpace, useFileKeyboard, useFileSelection } from './selection';
import type { FileModifiers } from './selection';
import { SelectionSize } from './sizes';
import { ColumnsView, GalleryView, GridView, ListView, fileRowID } from './views';
import type { FileViewProps } from './views';

const plain: FileModifiers = { shiftKey: false, metaKey: false, ctrlKey: false };

interface MenuState {
  x: number;
  y: number;
  request: CommandRequest;
}

/** The menu a files plane shows at the pointer, for its items, its folder or a group. */
export function useFileMenu(): {
  open(event: { clientX: number; clientY: number }, request: CommandRequest): void;
  close(): void;
  content: ReactNode;
} {
  const [menu, setMenu] = useState<MenuState>();
  const open = useCallback(
    (event: { clientX: number; clientY: number }, request: CommandRequest) =>
      setMenu({ x: event.clientX, y: event.clientY, request }),
    [],
  );
  const close = useCallback(() => setMenu(undefined), []);
  return {
    open,
    close,
    content: menu && (
      <ContextMenu
        position={menu}
        request={menu.request}
        label={tr('File actions')}
        onClose={close}
      />
    ),
  };
}

export interface FileBrowserInput {
  id: string;
  path: string;
  /** The plane, with its folder's mode and order. */
  pane: FolderPane | undefined;
  presentation: FolderPresentation;
  surface: RefObject<HTMLDivElement | null>;
  menu: ReturnType<typeof useFileMenu>;
  /** The folder as listed. */
  listing: { entries: FileEntry[]; loading: boolean; unavailable: boolean };
  /** Every item the view may show: the folder's, or what a search found. */
  sources: readonly FileEntry[];
  /** `sources` as the view shows them: filtered, in order and grouped. */
  items: FileEntry[];
  /** Whether a folder opens in place in the list: not among what a search found. */
  expands: boolean;
  /** How the items are grouped, and the headings of a lens. */
  group: FileGrouping | 'lens';
  lensSections?: ViewSections;
  open(entry: FileEntry, linked?: boolean): void;
  /** Starts a drag of the item under the pointer: of the selection, when it is in it. */
  drag(entries: FileEntry[], event: DragEvent): void;
  /** Shows what takes the space, in place of the folder's view. */
  sizes?: boolean;
  /** What a row says after the name, in the place of the list's columns. */
  detail?: FileViewProps['detail'];
  /** Where an item is, beside its name. */
  where?: FileViewProps['where'];
  /** The Map's own keys and camera, on a plane that has the Map. */
  map?: RefObject<MapControls | null>;
  /**
   * A plane on a server, with its connection while it is connected: where a drop here ends. What
   * a command acts on there is only what the plane shows, and nothing while the server is away.
   */
  server?: { connection: string | undefined };
}

/**
 * What a files plane does with its items, whether they are on this Mac or on a server: the
 * selection, the keys, the clicks and menus, folders opened in place, columns, drops and scrolling.
 * The plane gives the items, already filtered and in order, and its own commands.
 */
export function useFileBrowser(input: FileBrowserInput) {
  const { id, path, pane, presentation, surface, menu, listing, sources, items, group } = input;
  const { open, server, map } = input;
  const registry = useCommands();
  const session = browseSession(id, path);
  const [selection, setSelection] = useBrowseField(id, path, 'selection');
  const selecting = useFileSelection(session, setSelection);
  // the rows' DOM ids, so the focused plane names its cursor row to VoiceOver
  const rowPrefix = useId();
  const mode: ShownView | undefined = input.sizes ? 'sizes' : pane?.mode;
  const cache = session.cache;
  const ready = !listing.loading && !listing.unavailable;
  const tree = useListNavigation(id, path, items, mode === 'list' && input.expands && ready);
  const entries = mode === 'list' ? tree.entries : items;
  const { lensSections } = input;
  const sections = useMemo(
    () =>
      mode === 'sizes'
        ? undefined
        : group === 'lens'
          ? lensSections
          : mode === 'map'
            ? undefined
            : fixedSections(entries, group, tree.depths),
    [group, lensSections, mode, entries, tree.depths],
  );
  const sourceIndex = useMemo(() => indexEntries(sources), [sources]);
  const listingIndex = useMemo(() => indexEntries(listing.entries), [listing.entries]);
  const chosen = useMemo(
    () => selection.flatMap((file) => sourceIndex.paths.get(file) ?? cache.get(file) ?? []),
    [sourceIndex, selection, cache],
  );
  const onServer = !!server;
  const connected = !!server?.connection;
  const selected = useMemo(() => {
    if (!onServer) return chosen;
    if (!connected || !chosen.length) return [];
    const shown = new Set(entries.map((entry) => entry.path));
    return chosen.filter(
      (entry) =>
        shown.has(entry.path) ||
        // in a column further on, which no filter of this folder hides
        (mode === 'columns' && entry.parent !== path && session.columnTrail.includes(entry.parent)),
    );
  }, [onServer, connected, chosen, entries, mode, path, session]);
  const selectionSet = useMemo(() => new Set(selection), [selection]);
  // the selected file's preview code loads now, so Space or a Columns preview never waits for it
  const single = selected.length === 1 ? selected[0] : undefined;
  useEffect(() => preloadPreviewFor(single), [single]);
  const columns = useColumnNavigation(id, path, entries, mode === 'columns' && ready, selecting);
  const inColumns = mode === 'columns';
  const directory = () => (inColumns ? columns.directory() : path);
  const scope = () => (inColumns ? columns.scope() : entries);
  const dragNavigation = useMemo(() => folderDragNavigation(id), [id]);
  const drops = useFileDrop(directory, dragNavigation, server && (() => server.connection));
  useEffect(() => {
    if (!ready) return;
    setSelection((value) => {
      const next = reconcileSelection(value, cache, path, listingIndex);
      return next.length === value.length && next.every((file, index) => file === value[index])
        ? value
        : next;
    });
  }, [listingIndex, ready, path, cache, setSelection]);
  useScrollRestore(surface, session, mode, ready);
  const chooseColumn = columns.choose;
  const select = useCallback(
    (entry: FileEntry, event: FileModifiers, among = entries) => {
      setActivePane(id);
      surface.current?.focus({ preventScroll: true });
      if (inColumns) chooseColumn(entry, event, among);
      else selecting.click(entry, event, among);
    },
    [entries, id, selecting, inColumns, chooseColumn, surface],
  );
  const command = (name: string) => {
    menu.close();
    void (async () => {
      if (name === 'paste' || name === 'paste-move') await refreshClipboard();
      const run = hasRemoteLocationScheme(path) ? serverCommandID(name) : name;
      await registry.invoke(run, { paneID: id });
    })().catch(report);
  };
  const handleKey = useFileKeyboard(id, (event) => {
    if (!pane) return;
    // On the Map, Option-arrows nudge the selection; Command-[ and ] still go back and forward.
    const direction = (
      { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' } as const
    )[event.key as 'ArrowLeft'];
    if (
      mode === 'map' &&
      direction &&
      event.altKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      selection.length &&
      !editable(event.target)
    ) {
      event.preventDefault();
      event.stopPropagation();
      map?.current?.nudge(direction, event.shiftKey ? 64 : 8);
      return;
    }
    routeExplorerInput(event, {
      settings: getState().settings.settings,
      command,
      clear: () => selecting.clear(),
      type: (text) => {
        const entry = selecting.type(scope(), text);
        if (entry && inColumns) columns.reveal(entry);
      },
      horizontal: inColumns
        ? (direction) => {
            if (direction === 'right') columns.right();
            else if (!columns.left()) command('parent');
          }
        : mode === 'list'
          ? (direction) =>
              tree.horizontal(direction, (entry) => selecting.click(entry, plain, entries))
          : mode === 'sizes'
            ? // down into the folder under the cursor and back up, as the view is for
              (direction) => {
                const entry = entries.find((item) => item.path === session.cursor);
                if (direction === 'left') command('parent');
                else if (entry && browsable(entry)) input.open(entry);
              }
            : undefined,
      move: (key, range) => {
        const page = Math.max(
          1,
          Math.floor(
            (surface.current?.querySelector('.file-scroll')?.clientHeight || 360) /
              (surface.current?.querySelector('[data-file-path]')?.getBoundingClientRect().height ||
                36),
          ),
        );
        if (mode === 'map') map?.current?.move(key, range);
        else if (inColumns) columns.move(key, range);
        else if (mode === 'grid' && ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(key)) {
          // By row and column, as the grid lays its groups out; a page is the rows that fit.
          const current = entries.findIndex((entry) => entry.path === session.cursor);
          const rowsAway =
            (['ArrowUp', 'PageUp'].includes(key) ? -1 : 1) * (key.startsWith('Page') ? page : 1);
          const columnCount =
            Number(surface.current?.querySelector<HTMLElement>('.grid-scroll')?.dataset.columns) ||
            1;
          const target = gridStep(gridRows(entries, sections, columnCount), current, rowsAway);
          const distance = target === undefined ? 1 : Math.abs(target - current);
          if (target === current) return;
          selecting.move(entries, key, range, distance, distance);
        } else selecting.move(entries, key, range, 1, page);
      },
    });
  });
  const viewProps: FileViewProps = {
    paneID: id,
    idPrefix: rowPrefix,
    entries,
    presentation,
    depths: tree.depths,
    expanded: tree.expanded,
    ...(input.expands ? { toggle: tree.toggle } : {}),
    selection,
    cursor: session.cursor,
    selectionSet,
    select,
    region: (found, base) => selecting.region(found, base),
    open,
    showHidden: pane?.showHidden ?? false,
    sections,
    where: input.where,
    detail: input.detail,
    context: (entry, event) => {
      event.preventDefault();
      selecting.target(entry);
      if (inColumns) columns.reveal(entry);
      setActivePane(id);
      void refreshClipboard(true);
      menu.open(event, {
        paneID: id,
        scope: 'files',
        context: {
          selection: selectionSet.has(entry.path) ? selected : [entry],
          directory: directory(),
        },
      });
    },
    drag: (entry, event) => {
      // on a server nothing the plane does not show goes along
      if (onServer && selectionSet.has(entry.path)) return input.drag(selected, event);
      const files = selectionSet.has(entry.path) ? selection : [entry.path];
      input.drag(
        files.flatMap((file) => cache.get(file) || sourceIndex.paths.get(file) || []),
        event,
      );
    },
  };
  const copied = (name: string) => (event: React.ClipboardEvent) => {
    if (editable(event.target) || (name !== 'paste' && !selection.length)) return;
    event.preventDefault();
    command(name);
  };
  const surfaceProps: HTMLAttributes<HTMLDivElement> & { 'data-file-owner': string } = {
    'data-file-owner': id,
    onScrollCapture: (event) => {
      if (mode) recordScroll(session, mode, event.target as HTMLElement);
    },
    tabIndex: 0,
    role: 'group',
    'aria-activedescendant': session.cursor ? fileRowID(rowPrefix, session.cursor) : undefined,
    onFocus: () => setActivePane(id),
    onPointerDown: () => setActivePane(id),
    // Opening a folder can detach the clicked row before the space handles the event.
    // Keep content activation here so that detached row is not treated as the backdrop.
    onDoubleClick: (event) => event.stopPropagation(),
    // The mouse's side buttons go back and forward, as in Finder.
    onMouseDown: (event) => {
      if (mouseHistoryDirection(event.button)) event.preventDefault();
    },
    onMouseUp: (event) => {
      const direction = mouseHistoryDirection(event.button);
      if (!direction) return;
      event.preventDefault();
      event.stopPropagation();
      setActivePane(id);
      const current = activeWorkspace().panes.find((item) => item.id === id);
      const target = current?.type === 'folder' && mouseHistoryTarget(current, direction);
      if (!target) return;
      if ('history' in target) historyNavigate(id, target.history);
      else navigate(id, target.parent);
    },
    onKeyDownCapture: handleKey,
    onClick: (event) => {
      if (
        event.button === 0 &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        blankFileSpace(event.target)
      ) {
        selecting.clear();
        surface.current?.focus({ preventScroll: true });
      }
    },
    onContextMenu: (event) => {
      if (!blankFileSpace(event.target)) return;
      event.preventDefault();
      setActivePane(id);
      void refreshClipboard(true);
      menu.open(event, {
        paneID: id,
        scope: 'folder',
        context: { selection: [], directory: directory() },
      });
    },
    onCopy: copied('copy'),
    onCut: copied('cut'),
    onPaste: copied('paste'),
    ...drops,
  };
  return {
    session,
    selection,
    selecting,
    selected,
    entries,
    /** Whether the view shows each file's size: the Map never does, List while it has the column. */
    showsSizes: mode === 'list' ? presentation.list.visible.size : mode !== 'map',
    tree,
    columns,
    directory,
    scope,
    viewProps,
    surfaceProps,
  };
}
export type FileBrowser = ReturnType<typeof useFileBrowser>;

/** A files plane's items in the view it is in. The Map is a folder of this Mac's own. */
export function FileBrowserView({
  browser,
  path,
  mode,
}: {
  browser: FileBrowser;
  path: string;
  mode: ShownView;
}): ReactNode {
  const { viewProps, columns, tree } = browser;
  switch (mode) {
    case 'columns':
      return <ColumnsView path={path} navigation={columns} {...viewProps} />;
    case 'grid':
      return <GridView {...viewProps} />;
    case 'gallery':
      return <GalleryView {...viewProps} />;
    default:
      return (
        <>
          <ListView {...viewProps} />
          {tree.monitors}
        </>
      );
  }
}

const none: readonly FileEntry[] = [];
/** The line under a files plane's items: how many there are, how many are chosen and their size. */
export function FolderStatus({
  browser,
  count = browser.entries.length,
  fallback,
  size,
}: {
  browser: FileBrowser;
  /** How many the folder has, when collapsed groups keep some out of the view. */
  count?: number;
  fallback: string;
  /** The size of what is chosen, where the view has its own. */
  size?: ReactNode;
}): ReactNode {
  const { selected, showsSizes } = browser;
  // a file's size is beside its name already; a folder's is said here once it is measured
  const said = showsSizes && selected.length === 1 && !selected[0]!.directory;
  return (
    <footer className="folder-status">
      <span>
        {plural(count, 'item')}
        {selected.length
          ? ` · ${countedText(selected.length, '{count} selected', '{count} selected')}`
          : ''}
      </span>
      {size ?? <SelectionSize entries={said ? none : selected} fallback={fallback} />}
    </footer>
  );
}

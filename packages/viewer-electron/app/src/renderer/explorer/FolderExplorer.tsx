import { tr, trMessage } from '@/domain/language/text';
import { openInApp } from '@/renderer/state/recent-files';
import { panePresentation } from '@/domain/preferences/folder-presentation';
import { registerFolderHandle } from './folder-handles';
import { matchesQuery } from '@/domain/search/query';
import { useFileQuery } from './useFileQuery';
import { chooseOpening } from './opening';
import { SearchCoverage } from './SearchCoverage';
import { FolderInsights } from './FolderInsights';
import { askModelAboutFolder, sampleCommands } from '@/renderer/commands/model-suggestions';
import { markStartup } from '@/renderer/app/startup';
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type DragEvent,
  type MouseEvent,
} from 'react';
import type { FileEntry, FolderPane, ShownView } from '@/domain/contracts';
import { formatBytes, groupEntries, sortEntries } from '@/domain/files/entries';
import {
  activeWorkspace,
  getState,
  navigate,
  report,
  setActivePane,
  updatePane,
  useViewer,
  useFolderPresentation,
} from '@/renderer/state/store';
import { browseSession, updateBrowseSession, useBrowseField } from '@/renderer/workspace/sessions';
import { useWorkspace } from '@/renderer/workspace/context';
import { IconButton, Empty, Failure, Loading, tryAgainLabel } from '@/renderer/ui/primitives';
import { Icon } from '@/renderer/ui/Icon';
import { dragPicture, showDragLabel } from '@/renderer/ui/DragLabel';
import {
  FolderAccessButton,
  needsFolderAccess,
} from '@/renderer/ui/permissions/FolderAccessButton';
import { FileBrowserView, FolderStatus, useFileBrowser, useFileMenu } from './file-browser';
import { refreshFolder, useFolder } from './useFolder';
import { folderCommandPath } from '@/renderer/commands/folder-target';
import { useSearch } from './useSearch';
import { hiddenBytes, sizeOf, UsageCell, UsageLine, useDiskUsage, useUsageRows } from './usage';
import { useCommands, useCommandSource } from '@/renderer/commands/context';
import { folderCommands } from '@/renderer/commands/folder';
import { revealFile } from './anchors';
import { useFileDialogs } from './FileDialogs';
import { FileTable } from './FileTable';
import { FILE_DRAG, rememberDrag } from './file-drop';
import { useContextPublish } from './context-publish';
import { useLensGrouping } from './folder-sections';
import type { ViewSection } from './sections';
import { lensCommands, lensGroupMenuIDs } from '@/renderer/commands/lenses';
import { useLensDialogs } from './LensDialogs';
import { MapView, type MapControls } from './map/MapView';
import { activeLens } from '@/renderer/state/lenses';
import { resolveLens } from '@/domain/files/lenses';
import { measuredOnRequest } from '@/renderer/previews/FolderCard';
import { preloadPreviewModulesWhenIdle } from '@/renderer/previews/module-loading';

/** Drags files of this Mac: the system's own drag, so other apps take them too. */
function dragFiles(entries: FileEntry[], event: DragEvent): void {
  const files = entries.map((entry) => entry.path);
  rememberDrag(entries);
  if (event.isTrusted) {
    event.preventDefault();
    void window.viewer
      .fileDragStart(files, dragPicture(event.currentTarget, entries))
      .catch(report);
    return;
  }
  showDragLabel(event, entries);
  event.dataTransfer.setData(FILE_DRAG, JSON.stringify(files));
  event.dataTransfer.effectAllowed = 'copyMove';
  const shortcuts = entries.flatMap((entry) => (entry.directory ? [{ path: entry.path }] : []));
  if (shortcuts.length)
    event.dataTransfer.setData('application/x-viewer-shortcuts', JSON.stringify(shortcuts));
  event.dataTransfer.setData('text/plain', files.join('\n'));
  event.dataTransfer.effectAllowed = shortcuts.length ? 'all' : 'copyMove';
}

export const FolderExplorer = memo(function FolderExplorer({ id }: { id: string }) {
  const storedPane = useViewer((state) =>
    activeWorkspace(state).panes.find((item) => item.id === id),
  ) as FolderPane | undefined;
  const workspace = useWorkspace();
  const registry = useCommands();
  const activeID = useViewer((state) => state.activePane);
  const recipes = useViewer((state) => state.settings.settings.recipes);
  const presentation = useFolderPresentation(storedPane?.path || '');
  const pane = useMemo(
    () => (storedPane ? { ...storedPane, ...panePresentation(presentation) } : undefined),
    [storedPane, presentation],
  );
  const foldersFirst = presentation.foldersFirst;
  const listing = useFolder(pane?.path || getState().bootstrap.home);
  const path = pane?.path || '';
  const [query, setQuery] = useBrowseField(id, path, 'query');
  const [subtree, setSubtree] = useBrowseField(id, path, 'subtree');
  const input = useRef<HTMLInputElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  // a deep path shows its end, where the folder in view is, as the path bar scrolls
  const crumbBar = useRef<HTMLElement>(null);
  const fileDialogs = useFileDialogs();
  const [searchOpen, setSearchOpen] = useBrowseField(id, path, 'searchOpen');
  const [pathOpen, setPathOpen] = useBrowseField(id, path, 'pathOpen');
  const menu = useFileMenu();
  const search = useSearch(path, query, subtree, pane?.showHidden || false);
  const sources = subtree && query.trim() ? search.entries : listing.entries;
  const showHidden = pane?.showHidden;
  const sort = pane?.sort;
  const descending = pane?.descending;
  // Typing stays responsive in large folders; the filtered list follows a moment later.
  const filter = useDeferredValue(query);
  // the file query language (domain/search/query.ts): ext:md, size>10mb, modified<7d, tag:red
  const filterQuery = useFileQuery(filter, path);
  const visible = useMemo(() => {
    return sort
      ? sortEntries(
          sources.filter(
            (entry) =>
              (showHidden || !entry.hidden) &&
              (subtree || matchesQuery(filterQuery.query, entry, filterQuery.facts)),
          ),
          sort,
          descending ?? false,
          foldersFirst,
        )
      : [];
  }, [sources, showHidden, sort, descending, subtree, filterQuery, foldersFirst]);
  const hasRows = visible.length > 0;
  useEffect(() => {
    if (!hasRows) return;
    markStartup('viewer:first-rows');
    preloadPreviewModulesWhenIdle();
  }, [hasRows]);
  // Results from subfolders are not this folder's items, so a lens cannot group them.
  const groupBy =
    presentation.group === 'lens' && subtree && query.trim() ? 'none' : presentation.group;
  const lensDialogs = useLensDialogs();
  const openMenu = menu.open;
  const sectionContext = useCallback(
    (section: Pick<ViewSection, 'group' | 'label'>, event: MouseEvent) => {
      setActivePane(id);
      openMenu(event, {
        paneID: id,
        scope: 'folder',
        ids: lensGroupMenuIDs,
        context: {
          selection: [],
          directory: path,
          lensGroup: { id: section.group ?? null, label: section.label },
        },
      });
    },
    [id, path, openMenu],
  );
  const lensGrouping = useLensGrouping(
    path,
    listing.entries,
    visible,
    { group: groupBy, lens: presentation.lens },
    !!filter.trim(),
    sectionContext,
  );
  // The Map and the Gallery have no heading to expand, so a group collapsed in the list keeps its
  // items there; they left the Map, and the Gallery lost the group's label as well.
  const view: ShownView | undefined = pane?.sizes ? 'sizes' : pane?.mode;
  const collapsing = view !== 'map' && view !== 'gallery' && view !== 'sizes';
  const baseEntries = useMemo(
    () =>
      groupBy === 'lens'
        ? ((collapsing ? lensGrouping.entries : lensGrouping.ordered) ?? visible)
        : groupEntries(visible, groupBy),
    [groupBy, collapsing, lensGrouping.entries, lensGrouping.ordered, visible],
  );
  // every item is in a collapsed group: the headings show, not an empty folder
  const allCollapsed = groupBy === 'lens' && collapsing && !!visible.length;
  // Sizes: what takes the space, largest first (usage.tsx)
  const inSizes = view === 'sizes';
  const home = useViewer((state) => state.bootstrap.home);
  const measured = !measuredOnRequest(path, home);
  const usage = useDiskUsage(path, inSizes && !listing.unavailable, measured);
  const holding = useBrowseField(id, path, 'selection')[0].length > 0;
  const usageRows = useUsageRows(visible, usage.usage, inSizes, holding);
  const usageDetail = useCallback(
    (entry: FileEntry) => (
      <UsageCell
        item={usageRows.items.get(entry.path)}
        largest={usageRows.largest}
        total={usage.usage?.bytes ?? 0}
        running={!!usage.usage?.running}
      />
    ),
    [usageRows, usage.usage],
  );
  // The Map shows the chosen lens even when the list is grouped another way.
  const mapDocument = activeLens(lensGrouping.view.data, {
    group: 'lens',
    lens: presentation.lens,
  });
  const commandLens = lensGrouping.document ?? mapDocument;
  const commandResolved = useMemo(
    () =>
      commandLens === lensGrouping.document
        ? lensGrouping.resolved
        : commandLens && resolveLens(commandLens.lens, listing.entries),
    [commandLens, lensGrouping.document, lensGrouping.resolved, listing.entries],
  );
  const mapControls = useRef<MapControls | null>(null);
  const opening = useViewer((state) => state.settings.settings.fileOpening);
  const open = useCallback(
    (entry: FileEntry, linked = false, another = false, edit = false) => {
      // an application starts rather than opening as a folder (nativeOpening)
      chooseOpening(
        entry,
        opening,
        linked,
        () => void openInApp(entry.path).catch(report),
        () => {
          if (entry.directory && !linked) return navigate(id, entry.path);
          const origin = activeWorkspace().id;
          void revealFile(id, entry.path)
            .then((link) => {
              if (
                activeWorkspace().id === origin &&
                activeWorkspace().panes.some((pane) => pane.id === id && pane.path === path)
              )
                return workspace.open(entry, id, {
                  another,
                  link,
                  ...(edit ? { activate: true, edit: true } : {}),
                });
            })
            .catch(report);
        },
      );
    },
    [workspace, id, path, opening],
  );
  const browser = useFileBrowser({
    id,
    path,
    pane,
    presentation,
    surface,
    menu,
    listing,
    sources,
    items: inSizes ? usageRows.entries : baseEntries,
    expands: !query && !inSizes,
    sizes: inSizes,
    detail: inSizes ? usageDetail : undefined,
    group: groupBy,
    lensSections: lensGrouping.sections,
    open,
    drag: dragFiles,
    map: mapControls,
  });
  const { entries, selected, selecting, columns } = browser;
  const modelSuggestions = useViewer((state) => state.settings.settings.browsing.modelSuggestions);
  useEffect(() => {
    if (!modelSuggestions || listing.loading || listing.unavailable || !listing.entries.length)
      return;
    // a folder the person stays in, not one passed on the way to another
    const timer = setTimeout(
      () => askModelAboutFolder(path, listing.entries, sampleCommands(registry, id, path)),
      1500,
    );
    return () => clearTimeout(timer);
  }, [modelSuggestions, listing.loading, listing.unavailable, listing.entries, path, id, registry]);
  // an insight's action selects what it covers first; in Columns, from the folder's own column
  const reveal = columns.reveal;
  const selectInsight = useCallback(
    (files: readonly FileEntry[]) => {
      if (!files.length) return selecting.clear();
      if (view === 'columns') reveal(files[0]!);
      selecting.all(files);
    },
    [selecting, view, reveal],
  );
  useEffect(() => {
    if (searchOpen) input.current?.focus();
  }, [searchOpen]);
  const closeSearch = () => {
    search.cancel();
    setQuery('');
    setSearchOpen(false);
    surface.current?.focus({ preventScroll: true });
  };
  useCommandSource(
    `folder:${id}`,
    {
      context: () => ({
        scope: selected.length ? 'files' : 'folder',
        workspaceID: activeWorkspace().id,
        rootID: workspace.rootID(id),
        paneID: id,
        folder: pane,
        searchOpen,
        directory: browser.directory(),
        path,
        selection: selected,
        clipboard: getState().clipboard,
        jobs: getState().jobs,
      }),
      definitions: () => [
        ...folderCommands({
          open: (entries, linked, another) => {
            for (const entry of entries) open(entry, linked, another);
          },
          contents: (entry) => navigate(id, entry.path),
          edit: (entry) => open(entry, true, false, true),
          ...fileDialogs.actions,
          search: (context) => {
            const target = folderCommandPath(context) || path;
            if (target !== path) {
              navigate(id, target);
              browseSession(id, target);
              updateBrowseSession(id, target, { searchOpen: true });
              return;
            }
            if (searchOpen) closeSearch();
            else setSearchOpen(true);
          },
          path: (context) => {
            const target = folderCommandPath(context) || path;
            if (target !== path) {
              navigate(id, target);
              browseSession(id, target);
              updateBrowseSession(id, target, { pathOpen: true });
            } else setPathOpen((value) => !value);
          },
          refresh: (context) => refreshFolder(folderCommandPath(context) || path),
          selectAll: () => {
            selecting.all(browser.scope());
          },
          invertSelection: () => selecting.invert(browser.scope()),
        }),
        ...lensCommands({
          folder: () => path,
          data: () => lensGrouping.view.data,
          document: () => commandLens,
          resolved: () => commandResolved,
          prompt: lensDialogs.open,
          selectGroup: (group) =>
            selecting.all(
              entries.filter(
                (entry) => (commandResolved?.placements.get(entry.path)?.group ?? null) === group,
              ),
            ),
        }),
      ],
      valid: (invocation, live) =>
        invocation.workspaceID === live.workspaceID &&
        invocation.path === live.path &&
        !!live.folder,
    },
    [
      pane,
      selected,
      entries,
      searchOpen,
      recipes,
      lensGrouping.view.data,
      commandLens,
      commandResolved,
    ],
  );
  // what :select and :deselect reach: the items shown and the selection
  const handleState = useRef({ entries, selected, selecting, path });
  handleState.current = { entries, selected, selecting, path };
  useEffect(
    () =>
      registerFolderHandle(id, {
        path: () => handleState.current.path,
        entries: () => handleState.current.entries,
        selected: () => handleState.current.selected,
        select: (chosen) => handleState.current.selecting.all(chosen),
      }),
    [id],
  );
  useContextPublish(id, activeID === id, selected, path);
  useLayoutEffect(() => {
    const bar = crumbBar.current;
    if (bar) bar.scrollLeft = bar.scrollWidth;
  }, [path, pathOpen]);
  if (!pane || !view) return <Empty title={tr('This files plane is no longer open')} />;
  // an unreadable folder says why in its empty state, with the way back; the bar above is for an
  // error over a listing that stays
  const unreadable = listing.unavailable && !query;
  const crumbs = path.split(/[\\/]/).filter(Boolean);
  const separator = path.includes('\\') ? '\\' : '/';
  return (
    <div
      className="folder-explorer"
      ref={surface}
      aria-label={tr('Folder {path}', { path })}
      {...browser.surfaceProps}
    >
      {pathOpen && (
        <div className="breadcrumb-row">
          <nav className="breadcrumbs" aria-label={tr('Folder path')} ref={crumbBar}>
            <button title={tr('Go to root')} onClick={() => navigate(id, separator)}>
              {separator}
            </button>
            {crumbs.map((crumb, index) => (
              <span key={index}>
                <Icon name="right" size={12} />
                <button
                  title={separator + crumbs.slice(0, index + 1).join(separator)}
                  aria-current={index === crumbs.length - 1 ? 'location' : undefined}
                  onClick={() =>
                    navigate(id, separator + crumbs.slice(0, index + 1).join(separator))
                  }
                >
                  {crumb}
                </button>
              </span>
            ))}
          </nav>
        </div>
      )}
      {searchOpen && (
        <div className="search-row">
          <Icon name="search" size={16} />
          <input
            ref={input}
            aria-label={tr('Find files')}
            placeholder={
              subtree
                ? tr('Search subfolders by name, or ext:pdf size>10mb…')
                : tr('Filter by name, or ext:pdf size>10mb…')
            }
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <button
            className={subtree ? 'selected' : ''}
            aria-pressed={subtree}
            onClick={() => setSubtree(!subtree)}
            title={tr('Include subfolders')}
          >
            {tr('Subfolders')}
          </button>
          <IconButton icon="close" label={tr('Close search')} onClick={closeSearch} />
          {search.running && (
            <IconButton icon="stop" label={tr('Cancel search')} onClick={search.cancel} />
          )}
        </div>
      )}
      {searchOpen && query && filterQuery.problem && (
        <p className="search-problem" role="status">
          {trMessage(filterQuery.problem)}
        </p>
      )}
      {listing.error && !unreadable && (
        <div className="folder-error" role="alert">
          <Icon name="warning" />
          <span>{trMessage(listing.error)}</span>
          {needsFolderAccess(listing.errorCode) ? (
            <FolderAccessButton
              folder={path}
              onGranted={(folder) => {
                if (folder !== path) navigate(id, folder);
                else listing.refresh();
              }}
            />
          ) : (
            <button onClick={listing.refresh}>{tryAgainLabel}</button>
          )}
        </div>
      )}
      {subtree && query.trim() && !filterQuery.problem && (
        <SearchCoverage
          result={search.indexed}
          streamed={search.streamed}
          cancelled={search.cancelled}
          request={{ query, root: path, showHidden: pane.showHidden, recursive: true }}
        />
      )}
      {!listing.loading && !listing.unavailable && !query.trim() && (
        <FolderInsights
          paneID={id}
          folder={path}
          entries={listing.entries}
          select={selectInsight}
        />
      )}
      {inSizes && !listing.unavailable && (
        <UsageLine
          shown={usage}
          automatic={measured}
          hidden={showHidden ? 0 : hiddenBytes(listing.entries, usageRows.items)}
        />
      )}
      <div className="folder-content">
        <FileTable
          paneID={id}
          enabled={view === 'list'}
          sort={pane.sort}
          descending={pane.descending}
          onSort={(sort) =>
            updatePane(id, { sort, descending: pane.sort === sort && !pane.descending })
          }
        >
          {listing.loading && !subtree ? (
            <Loading label={tr('Reading folder…')} />
          ) : unreadable ? (
            needsFolderAccess(listing.errorCode) ? (
              <Failure
                title={tr("Can't open this folder")}
                detail={tr('Viewer needs your permission to open this folder.')}
              >
                <FolderAccessButton
                  folder={path}
                  onGranted={(folder) => {
                    if (folder !== path) navigate(id, folder);
                    else listing.refresh();
                  }}
                />
              </Failure>
            ) : (
              <Failure
                title={tr("Can't open this folder")}
                detail={listing.error}
                onRetry={listing.refresh}
              />
            )
          ) : view === 'columns' ? (
            <FileBrowserView browser={browser} path={path} mode={view} />
          ) : !entries.length && !allCollapsed ? (
            <Empty
              icon={query ? 'search' : 'folder'}
              title={
                query
                  ? search.running
                    ? tr('Searching…')
                    : subtree && search.partial
                      ? tr('No matches in the folders searched so far')
                      : tr('No matching files')
                  : tr('This folder is empty')
              }
              detail={
                query
                  ? subtree
                    ? tr('Try a different name.')
                    : tr('Try a different name, or turn on Subfolders.')
                  : tr('Create a folder or drop files here.')
              }
            />
          ) : view === 'map' ? (
            <MapView
              {...browser.viewProps}
              path={path}
              document={mapDocument}
              listing={listing.entries}
              controls={mapControls}
              prompt={lensDialogs.open}
              regionContext={(region, event) =>
                sectionContext({ group: region.id, label: region.name }, event)
              }
            />
          ) : (
            <FileBrowserView browser={browser} path={path} mode={view} />
          )}
        </FileTable>
      </div>
      <FolderStatus
        browser={browser}
        count={groupBy === 'lens' && collapsing ? visible.length : undefined}
        fallback={search.summary || (pane.showHidden ? tr('Hidden files shown') : '')}
        size={
          inSizes && selected.length ? (
            <span className="tabular">
              {tr('{formatBytes} on disk', {
                formatBytes: formatBytes(sizeOf(selected, usageRows.items)),
              })}
            </span>
          ) : undefined
        }
      />
      {menu.content}
      {fileDialogs.content}
      {lensDialogs.content}
    </div>
  );
});

import { currentLanguage, tr, trMessage } from '@/domain/language/text';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { FileEntry, FolderPane, OperationJob } from '@/domain/contracts';
import { groupEntries, sortEntries } from '@/domain/files/entries';
import { panePresentation } from '@/domain/preferences/folder-presentation';
import { remoteSearchFolder, remoteSearchNotes, remoteSearchState } from '@/domain/remote/search';
import {
  displayLocation,
  parseRemoteLocation,
  remoteAncestry,
  remoteBaseName,
  remoteJoin,
  remoteName,
  remoteParent,
} from '@/domain/remote/location';
import { matchesQuery } from '@/domain/search/query';
import { useCommandSource } from '@/renderer/commands/context';
import { folderCommandPath } from '@/renderer/commands/folder-target';
import { revealFile } from '@/renderer/explorer/anchors';
import {
  FileBrowserView,
  FolderStatus,
  useFileBrowser,
  useFileMenu,
} from '@/renderer/explorer/file-browser';
import { FileTable } from '@/renderer/explorer/FileTable';
import { SearchCoverage } from '@/renderer/explorer/SearchCoverage';
import { refreshFolder, reloadFolder, useFolder } from '@/renderer/explorer/useFolder';
import {
  activeWorkspace,
  getState,
  navigate,
  report,
  settledJob,
  updatePane,
  useFolderPresentation,
  useViewer,
} from '@/renderer/state/store';
import { Icon } from '@/renderer/ui/Icon';
import {
  Button,
  Empty,
  Failure,
  IconButton,
  Loading,
  NameDialog,
  tryAgainLabel,
} from '@/renderer/ui/primitives';
import { useWorkspace } from '@/renderer/workspace/context';
import { browseSession, updateBrowseSession, useBrowseField } from '@/renderer/workspace/sessions';
import { folderProblem } from './folder-problem';
import { confirmsServerTrash, serverFolderCommands } from './folder-commands';
import { opensAsServerFile } from './open';
import { endServerDrag, startServerDrag } from './server-drag';
import { openServerTerminal } from './server-terminals';
import { ServerInformation } from './ServerInformation';
import { ServerState } from './ServerState';
import { ServerTrashConfirmation, ServerTrashList } from './ServerTrashDialogs';
import { serverAddress, serverOf, serverUsable, useServers } from './servers';
import { movedItems, serverMoves } from './trash';
import type { ServerTrashMove } from './trash';
import { useServerQuery, useServerSearch } from './useServerSearch';
import './server-folder.css';

const checkedName = (name: string): string => {
  if (!remoteName.safeParse(name).success)
    throw new Error(tr('Enter a name the server can use: without “/”, and not “.” or “..”.'));
  return name;
};

/** The items a finished job made, named in the folders the plane shows them in. */
const madeItems = (job: OperationJob): string[] =>
  job.completed.flatMap(({ source, destination }) =>
    destination ? [remoteJoin(remoteParent(source), remoteBaseName(destination))] : [],
  );

/**
 * Selects what a job on a server made, once it has: a renamed item under its new name, copies, a
 * new folder. `from` are the items it began with; a selection the person changed meanwhile, or a
 * plane that went elsewhere, is left as it is.
 */
async function selectMade(
  id: string,
  path: string,
  jobID: string,
  from: readonly string[],
): Promise<void> {
  const session = browseSession(id, path);
  const job = await settledJob(jobID);
  const made = madeItems(job);
  const unchanged = () => {
    const pane = activeWorkspace().panes.find((item) => item.id === id);
    return (
      pane?.path === path &&
      browseSession(id, path) === session &&
      // a renamed item has left the listing, and the selection with it
      session.selection.every((file) => from.includes(file))
    );
  };
  if (!made.length || !unchanged()) return;
  const folders = [...new Set(made.map(remoteParent))];
  const listed = (await Promise.all(folders.map(reloadFolder))).flat();
  const entries = listed.filter((entry) => made.includes(entry.path));
  const last = entries.at(-1);
  if (!last || !unchanged()) return;
  for (const entry of entries) session.cache.set(entry.path, entry);
  updateBrowseSession(id, path, {
    selection: entries.map((entry) => entry.path),
    anchor: last.path,
    cursor: last.path,
  });
}

/** What a plane's dialog is asking about. */
type Asking =
  | { kind: 'trash'; entries: readonly FileEntry[] }
  | { kind: 'rename'; entry: FileEntry }
  | { kind: 'new-folder'; directory: string }
  | { kind: 'info'; entry: FileEntry }
  | { kind: 'trash-list' };

/**
 * A folder on a server. Its items are shown, selected, opened, dragged and searched as those of a
 * folder on this Mac are (`useFileBrowser`), and the connection's state stands in their place while
 * they can not be shown. What it changes is a job among the file operations: a name, a new folder,
 * copies beside items, and items moved to the Trash of the account there. It lists through the same
 * watch as a folder on this Mac, which the desktop answers by polling the server.
 */
export const ServerFolder = memo(function ServerFolder({ id }: { id: string }) {
  const storedPane = useViewer((state) =>
    activeWorkspace(state).panes.find((item) => item.id === id),
  ) as FolderPane | undefined;
  const path = storedPane?.path ?? '';
  const workspace = useWorkspace();
  const servers = useServers();
  const snapshot = serverOf(path, servers.connections);
  const usable = serverUsable(snapshot?.state);
  const connectionID = snapshot?.connection.id;
  const listing = useFolder(path);
  const presentation = useFolderPresentation(path, id);
  const pane = useMemo(
    () => (storedPane ? { ...storedPane, ...panePresentation(presentation) } : undefined),
    [storedPane, presentation],
  );
  const { foldersFirst } = presentation;
  // a server has no lenses to group by (`planePresentation`)
  const group = presentation.group === 'lens' ? 'none' : presentation.group;
  const { showHidden = false, sort = 'name', descending = false } = pane ?? {};
  const surface = useRef<HTMLDivElement>(null);
  const menu = useFileMenu();
  // the search row, as a folder's on this Mac: kept while the plane is open, never saved
  const [searchOpen, setSearchOpen] = useBrowseField(id, path, 'searchOpen');
  const [query, setQuery] = useBrowseField(id, path, 'query');
  const [subtree, setSubtree] = useBrowseField(id, path, 'subtree');
  const input = useRef<HTMLInputElement>(null);
  const [searchRun, setSearchRun] = useState(0);
  const filter = useServerQuery(query);
  // with Subfolders the items are the matches of a search on the server, a walk of its folders
  const results = searchOpen && subtree && !!query.trim() && !filter.problem;
  const search = useServerSearch({
    plane: id,
    root: path,
    query,
    enabled: results && usable,
    showHidden,
    run: searchRun,
  });
  const sources = results ? search.entries : listing.entries;
  const items = useMemo(
    () =>
      groupEntries(
        sortEntries(
          sources.filter(
            (entry) =>
              (showHidden || !entry.hidden) &&
              // `path:` looks at the path on the server, as the search there does
              (results ||
                matchesQuery(filter.query, {
                  ...entry,
                  path: parseRemoteLocation(entry.path).path,
                })),
          ),
          sort,
          descending,
          foldersFirst,
        ),
        group,
      ),
    [results, sources, filter.query, showHidden, sort, descending, foldersFirst, group],
  );
  const open = useCallback(
    (entry: FileEntry, linked = false, another = false) => {
      if (entry.directory && !linked) return navigate(id, entry.path);
      if (!entry.directory && !opensAsServerFile(entry)) return;
      const origin = activeWorkspace().id;
      void revealFile(id, entry.path)
        .then((link) => {
          const here = activeWorkspace();
          if (here.id !== origin) return;
          if (!here.panes.some((item) => item.id === id && item.path === path)) return;
          return workspace.open(entry, id, { another, link });
        })
        .catch(report);
    },
    [id, path, workspace],
  );
  // where a match is, below the folder searched
  const where = useCallback((entry: FileEntry) => remoteSearchFolder(path, entry), [path]);
  // an item is acted on only while the list that holds it is shown
  const listed = usable && !listing.unavailable && (results || !listing.loading);
  const browser = useFileBrowser({
    id,
    path,
    pane,
    presentation,
    surface,
    menu,
    listing: {
      entries: listing.entries,
      loading: listing.loading,
      unavailable: listing.unavailable || !usable,
    },
    sources,
    items,
    expands: !query.trim(),
    group,
    open,
    drag: (entries, event) => startServerDrag(event, entries),
    where: results ? where : undefined,
    server: { connection: listed ? connectionID : undefined },
  });
  const { entries, selected, selecting } = browser;
  const refresh = useCallback(
    (folder: string) => {
      refreshFolder(folder);
      if (results) setSearchRun((run) => run + 1);
    },
    [results],
  );
  useEffect(() => {
    if (searchOpen) input.current?.focus();
  }, [searchOpen]);
  const closeSearch = () => {
    search.stop();
    setQuery('');
    setSearchOpen(false);
    surface.current?.focus({ preventScroll: true });
  };
  const jobs = useViewer((state) => state.jobs);
  const moves = useMemo(() => serverMoves(jobs, connectionID), [jobs, connectionID]);
  const [asking, setAsking] = useState<Asking>();
  const asked = useCallback(() => setAsking(undefined), []);
  // the move this plane just asked for, a file operation, offered back until the folder changes
  const [moved, setMoved] = useState<string>();
  useEffect(() => {
    setMoved(undefined);
  }, [path]);
  const moveToTrash = async (entries: readonly FileEntry[]) => {
    try {
      const locations = entries.map((entry) => entry.path);
      setMoved(await window.viewer.remoteOperate({ type: 'trash', locations }));
    } catch (error) {
      report(error);
    }
  };
  const select = (job: string, from: readonly FileEntry[]) =>
    void selectMade(
      id,
      path,
      job,
      from.map((entry) => entry.path),
    ).catch(report);
  const rename = async (entry: FileEntry, name: string) => {
    if (name === entry.name) return;
    const request = { type: 'rename', location: entry.path, name: checkedName(name) } as const;
    select(await window.viewer.remoteOperate(request), [entry]);
  };
  const newFolder = async (directory: string, name: string) => {
    const request = {
      type: 'create-folder',
      location: directory,
      name: checkedName(name),
    } as const;
    select(await window.viewer.remoteOperate(request), selected);
  };
  const duplicate = async (entries: readonly FileEntry[]) => {
    try {
      const locations = entries.map((entry) => entry.path);
      select(await window.viewer.remoteOperate({ type: 'duplicate', locations }), entries);
    } catch (error) {
      report(error);
    }
  };
  const undo = (item: ServerTrashMove) => window.viewer.undo(item.job);
  // there once the server has moved the items, and gone once the move is undone
  const offered = moves.find((item) => item.job === moved);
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
      definitions: () =>
        serverFolderCommands({
          open: (entries, linked, another) => {
            for (const entry of entries) open(entry, linked, another);
          },
          info: (context) => {
            const [entry] = context.selection;
            if (entry) setAsking({ kind: 'info', entry });
          },
          refresh: (context) => refresh(folderCommandPath(context) ?? path),
          selectAll: () => selecting.all(browser.scope()),
          invertSelection: () => selecting.invert(browser.scope()),
          owns: (paneID) => paneID === id,
          trash: (entries) => {
            if (confirmsServerTrash()) setAsking({ kind: 'trash', entries });
            else return moveToTrash(entries);
          },
          rename: (entry) => setAsking({ kind: 'rename', entry }),
          duplicate,
          newFolder: (directory) => setAsking({ kind: 'new-folder', directory }),
          undo,
          showTrash: () => setAsking({ kind: 'trash-list' }),
          search: (context) => {
            const target = folderCommandPath(context) ?? path;
            if (target !== path) {
              navigate(id, target);
              browseSession(id, target);
              updateBrowseSession(id, target, { searchOpen: true });
            } else if (searchOpen) closeSearch();
            else setSearchOpen(true);
          },
          terminal: (context) => openServerTerminal(workspace, context),
        }),
      valid: (invocation, live) =>
        invocation.paneID === live.paneID &&
        invocation.workspaceID === live.workspaceID &&
        invocation.path === live.path &&
        !!live.folder,
    },
    [pane, selected, entries, searchOpen, results, moves[0]?.job, snapshot?.state],
  );
  if (!pane) return <Empty title={tr('This files plane is no longer open')} />;
  const name = snapshot?.connection.name ?? tr('Server');
  let ancestry: string[] = [];
  try {
    ancestry = remoteAncestry(path);
  } catch {
    ancestry = [];
  }
  const hiddenCount = listing.entries.length - items.length;
  const address = snapshot ? displayLocation(path, snapshot.connection) : path;
  const complete = usable && !results && !listing.loading && !listing.unavailable;
  const dialog = (): ReactNode => {
    switch (asking?.kind) {
      case 'trash':
        return (
          <ServerTrashConfirmation
            entries={asking.entries}
            server={name}
            onConfirm={() => void moveToTrash(asking.entries)}
            onClose={asked}
          />
        );
      case 'rename':
        return (
          <NameDialog
            title={tr('Rename “{name}” on {name2}', { name: asking.entry.name, name2: name })}
            initial={asking.entry.name}
            selection="stem"
            action={tr('Rename')}
            onClose={asked}
            onSubmit={(value) => rename(asking.entry, value)}
          />
        );
      case 'new-folder':
        return (
          <NameDialog
            title={tr('New Folder on {name}', { name })}
            initial={tr('untitled folder')}
            action={tr('Create')}
            onClose={asked}
            onSubmit={(value) => newFolder(asking.directory, value)}
          />
        );
      case 'info':
        return (
          snapshot && (
            <ServerInformation
              entry={asking.entry}
              connection={snapshot.connection}
              onClose={asked}
            />
          )
        );
      case 'trash-list':
        return (
          connectionID && (
            <ServerTrashList connection={connectionID} server={name} onClose={asked} />
          )
        );
      default:
        return null;
    }
  };
  return (
    <div
      className="folder-explorer server-folder"
      ref={surface}
      aria-label={tr('Server folder {address}', { address })}
      {...browser.surfaceProps}
      onDragEnd={endServerDrag}
    >
      <div className="breadcrumb-row">
        <nav className="breadcrumbs" aria-label={tr('Server folder path')}>
          <span className="server-crumb">
            <Icon name="network" size={14} />
            <button
              type="button"
              title={snapshot ? serverAddress(snapshot) : undefined}
              aria-current={ancestry.length <= 1 ? 'location' : undefined}
              onClick={() => ancestry[0] && navigate(id, ancestry[0])}
            >
              {name}
            </button>
          </span>
          {ancestry.slice(1).map((location, index, all) => (
            <span key={location}>
              <Icon name="right" size={12} />
              <button
                type="button"
                title={parseRemoteLocation(location).path}
                aria-current={index === all.length - 1 ? 'location' : undefined}
                onClick={() => navigate(id, location)}
              >
                {remoteBaseName(location)}
              </button>
            </span>
          ))}
        </nav>
      </div>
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
            <IconButton icon="stop" label={tr('Cancel search')} onClick={search.stop} />
          )}
        </div>
      )}
      {searchOpen && query && filter.problem && (
        <p className="search-problem" role="status">
          {trMessage(filter.problem)}
        </p>
      )}
      {results && usable && (
        <SearchCoverage
          request={{ query, root: address, showHidden, recursive: true }}
          cancelled={search.cancelled}
          server={{
            state: remoteSearchState(search.batch, search.cancelled),
            notes: search.batch ? remoteSearchNotes(search.batch) : [],
          }}
        />
      )}
      {usable && snapshot?.state === 'slow' && (
        <p className="server-note" role="status">
          {tr('{name} is answering slowly.', { name })}
        </p>
      )}
      {offered && (
        <p className="server-note server-moved" role="status">
          <span>
            {tr(
              offered.count === 1
                ? '{items} is in the Trash on {name}.'
                : '{items} are in the Trash on {name}.',
              { items: movedItems(offered), name },
            )}
          </span>
          <Button variant="secondary" onClick={() => void undo(offered).catch(report)}>
            {tr('Undo')}
          </Button>
        </p>
      )}
      {usable && listing.error && !listing.unavailable && (
        <div className="folder-error" role="alert">
          <Icon name="warning" />
          <span>{trMessage(listing.error)}</span>
          <button type="button" onClick={listing.refresh}>
            {tryAgainLabel}
          </button>
        </div>
      )}
      {complete && listing.truncated && (
        <p className="server-note" role="status">
          {tr('The first {count} items are shown. This folder holds more.', {
            count: listing.entries.length.toLocaleString(currentLanguage()),
          })}
        </p>
      )}
      {complete && !!listing.unreadable && (
        <p className="server-note" role="status">
          {listing.unreadable === 1
            ? tr('1 item is not shown: its name is not text Viewer can read.')
            : tr('{unreadable} items are not shown: their names are not text Viewer can read.', {
                unreadable: listing.unreadable.toLocaleString(currentLanguage()),
              })}
        </p>
      )}
      <div className="folder-content">
        <FileTable
          paneID={id}
          enabled={pane.mode === 'list' && listed}
          sort={sort}
          descending={descending}
          onSort={(key) => updatePane(id, { sort: key, descending: sort === key && !descending })}
        >
          {!usable ? (
            <ServerState snapshot={snapshot} loaded={servers.loaded} />
          ) : listing.loading && !results ? (
            <Loading label={tr('Reading folder…')} />
          ) : listing.unavailable ? (
            <Failure
              title={tr('Can’t open this folder')}
              detail={folderProblem(path, listing.error, listing.errorCode)}
              onRetry={listing.refresh}
            >
              {remoteParent(path) !== path && (
                <button type="button" onClick={() => navigate(id, remoteParent(path))}>
                  {tr('Go to Parent Folder')}
                </button>
              )}
            </Failure>
          ) : pane.mode === 'columns' || entries.length ? (
            <FileBrowserView browser={browser} path={path} mode={pane.mode} />
          ) : (
            <Empty
              icon={query.trim() ? 'search' : 'folder'}
              title={
                query.trim()
                  ? search.running
                    ? tr('Searching…')
                    : results && search.partial
                      ? tr('No matches in the folders searched so far')
                      : tr('No matching files')
                  : hiddenCount
                    ? tr('Only hidden items here')
                    : tr('This folder is empty')
              }
              detail={
                query.trim()
                  ? subtree
                    ? tr('Try a different name.')
                    : tr('Try a different name, or turn on Subfolders.')
                  : hiddenCount
                    ? hiddenCount === 1
                      ? tr('{hiddenCount} hidden item. Show Hidden Files lists them.', {
                          hiddenCount: hiddenCount.toLocaleString(currentLanguage()),
                        })
                      : tr('{hiddenCount} hidden items. Show Hidden Files lists them.', {
                          hiddenCount: hiddenCount.toLocaleString(currentLanguage()),
                        })
                    : tr('Create a folder or drop files here.')
              }
            />
          )}
        </FileTable>
      </div>
      {listed && (
        <FolderStatus browser={browser} fallback={showHidden ? tr('Hidden files shown') : ''} />
      )}
      {menu.content}
      {dialog()}
    </div>
  );
});

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import type { FileEntry, FolderPane, SortKey } from '../../domain/contracts';
import {
  fileFamily,
  formatBytes,
  kindLabel,
  listDate,
  sortEntries,
} from '../../domain/files/entries';
import { isActiveJob } from '../../domain/operations/jobs';
import type { RemoteConnectionSnapshot } from '../../domain/remote/contracts';
import {
  remoteSearchFolder,
  remoteSearchNotes,
  remoteSearchState,
} from '../../domain/remote/search';
import { matchesQuery } from '../../domain/search/query';
import {
  displayLocation,
  hasRemoteLocationScheme,
  parseRemoteLocation,
  remoteAncestry,
  remoteBaseName,
  remoteJoin,
  remoteName,
  remoteParent,
} from '../../domain/remote/location';
import { serverSettingsFocus } from '../../domain/remote/settings-focus';
import type { CommandContext, CommandDefinition, CommandRequest } from '../commands/registry';
import { useCommandSource } from '../commands/context';
import { editable } from '../commands/editing';
import { mouseHistoryDirection, mouseHistoryTarget } from '../explorer/mouse-navigation';
import { TypedName, blankFileSpace, fileControlOwnsKey } from '../explorer/selection';
import { useFolder } from '../explorer/useFolder';
import { effectiveWindowSettings } from '../state/effective-ui';
import {
  activeWorkspace,
  getState,
  historyNavigate,
  navigate,
  refreshClipboard,
  report,
  setActivePane,
  updatePane,
  useFolderPresentation,
  useViewer,
} from '../state/store';
import { ContextMenu } from '../ui/ContextMenu';
import { FileName } from '../ui/FileName';
import { Icon } from '../ui/Icon';
import type { IconName } from '../ui/Icon';
import { overlayOpen } from '../ui/modal';
import {
  Button,
  Empty,
  Failure,
  IconButton,
  Loading,
  NameDialog,
  tryAgainLabel,
} from '../ui/primitives';
import { useWorkspace } from '../workspace/context';
import { useBrowseField } from '../workspace/sessions';
import { SearchCoverage } from '../explorer/SearchCoverage';
import { openServerFile, opensAsServerFile } from './open';
import { ServerGrid } from './ServerGrid';
import { ServerTrashConfirmation, ServerTrashList } from './ServerTrashDialogs';
import { savedServerCommands } from './saved-server-commands';
import { serverMoves } from './trash';
import { openServerTerminal, serverTerminalCommand } from './server-terminals';
import { serverToPairCommands } from './transfer-commands';
import { serverClipboardCommands } from './clipboard';
import { endServerDrag, startServerDrag, useServerDrop } from './server-drag';
import type { ServerTrashMove } from './trash';
import {
  serverAddress,
  serverConnecting,
  serverOf,
  serverRequest,
  serversAvailable,
  serversSnapshot,
  serverUsable,
  useServers,
} from './servers';
import { useServerQuery, useServerSearch } from './useServerSearch';
import './server-folder.css';

const rowHeight = 36;
const columns: readonly { id: SortKey; label: string }[] = [
  { id: 'name', label: 'Name' },
  { id: 'modified', label: 'Date Modified' },
  { id: 'kind', label: 'Kind' },
  { id: 'size', label: 'Size' },
];

const clock = (time: number) =>
  new Date(time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** What stands in a server plane's place while its folders can not be listed, and the way on. */
export function ServerState({
  snapshot,
  loaded,
}: {
  snapshot: RemoteConnectionSnapshot | undefined;
  loaded: boolean;
}): ReactNode {
  const [problem, setProblem] = useState('');
  const state = snapshot?.state;
  useEffect(() => setProblem(''), [state]);
  if (!serversAvailable()) {
    return (
      <Empty
        icon="network"
        title="This copy of Viewer does not connect to servers"
        detail="Folders on SSH servers open in the direct download of Viewer."
      />
    );
  }
  if (!loaded) {
    return <Loading label="Reading saved servers…" />;
  }
  if (!snapshot) {
    return (
      <Failure
        icon="network"
        title="This server is no longer saved"
        detail="Add it again in Settings to open its folders."
      >
        <button type="button" onClick={() => void window.viewer.openSettings('servers')}>
          Open Settings
        </button>
      </Failure>
    );
  }
  const { id, name } = snapshot.connection;
  const ask = (type: 'connect' | 'disconnect') => () => {
    setProblem('');
    serverRequest({ type, id }).catch((error: Error) => setProblem(error.message));
  };
  // one panel a state: what it is, the one thing to do about it, and why that did not work
  const panel = (
    title: string,
    detail: string,
    action: ReactNode,
    extra?: ReactNode,
    icon: IconName = 'network',
  ) => (
    <Empty icon={icon} title={title} detail={detail}>
      {extra}
      <div className="empty-actions">{action}</div>
      {problem && (
        <p className="server-state-problem" role="alert">
          {problem}
        </p>
      )}
    </Empty>
  );
  if (serverConnecting(state)) {
    return (
      <div className="server-state">
        <Loading
          label={state === 'connecting' ? `Connecting to ${name}…` : `Reconnecting to ${name}…`}
        />
        {state === 'reconnecting' && (
          <p className="server-state-detail">
            The connection was lost at {clock(snapshot.since)}. Viewer is trying again.
          </p>
        )}
        <Button variant="secondary" onClick={ask('disconnect')}>
          {state === 'connecting' ? 'Cancel' : 'Stop Trying'}
        </Button>
        {problem && (
          <p className="server-state-problem" role="alert">
            {problem}
          </p>
        )}
      </div>
    );
  }
  const address = serverAddress(snapshot);
  // the one thing to do about a state is a button that looks like one
  const again = (
    <Button variant="secondary" onClick={ask('connect')}>
      {tryAgainLabel}
    </Button>
  );
  switch (state) {
    case 'needs-sign-in':
      return panel(
        `${name} needs you to sign in`,
        'Viewer asks for the password or the key’s passphrase on this window.',
        <Button variant="primary" onClick={ask('connect')}>
          Sign In…
        </Button>,
      );
    case 'offline':
      return panel(
        `${name} is offline`,
        `${address} has not answered since ${clock(snapshot.since)}.`,
        again,
      );
    case 'unreachable':
      return panel(
        `Can’t reach ${name}`,
        `Check the address (${address}), your network, and that the server accepts SSH connections.`,
        <>
          {again}
          <Button
            variant="quiet"
            onClick={() => void window.viewer.openSettings(serverSettingsFocus({ id }))}
          >
            Server Settings…
          </Button>
        </>,
      );
    case 'host-key-changed':
      // no way past it here: the saved key is cleared outside Viewer, by the person
      return panel(
        `${name} presents a different host key`,
        'It is not the key saved for this server, so Viewer will not connect. If the server was reinstalled, remove its old key from ~/.ssh/known_hosts, then try again.',
        again,
        snapshot.hostKey && (
          <p className="server-state-key">
            {snapshot.hostKey.type} {snapshot.hostKey.fingerprint}
          </p>
        ),
        'warning',
      );
    default:
      return panel(
        `Not connected to ${name}`,
        address,
        <Button variant="primary" onClick={ask('connect')}>
          Connect
        </Button>,
      );
  }
}

const confirmsTrash = () => effectiveWindowSettings(getState()).browsing.confirmTrash;

function serverCommands(actions: {
  refresh(): void;
  open(entry: FileEntry): void;
  cursor(): FileEntry | undefined;
  /** Whether a plane is the one these commands belong to: its cursor and moves are its own. */
  owns(paneID: string | undefined): boolean;
  trash(entry: FileEntry): void | Promise<void>;
  rename(entry: FileEntry): void;
  duplicate(entry: FileEntry): Promise<void>;
  undo(move: ServerTrashMove): Promise<void>;
  showTrash(): void;
  /** Opens the plane's search row, or closes it and ends its search. */
  search(): void;
  terminal(context: CommandContext): void;
}): CommandDefinition[] {
  // a key's label asks every command by its name about the plane in front: a plane that is not
  // a server folder's has no answer here
  const pane = (id: string | undefined): FolderPane | undefined => {
    const found = activeWorkspace().panes.find((item) => item.id === id);
    return found?.type === 'folder' && hasRemoteLocationScheme(found.path) ? found : undefined;
  };
  const server = (id: string | undefined) => {
    const current = pane(id);
    return current && serverOf(current.path, serversSnapshot().connections);
  };
  /** The moves to the Trash of the plane's server that the window's file operations can undo. */
  const moves = (id: string | undefined) => serverMoves(getState().jobs, server(id)?.connection.id);
  return [
    {
      id: 'open-selection',
      label: 'Open',
      group: 'Files',
      icon: 'folder',
      servers: true,
      when: () => {
        const entry = actions.cursor();
        return !!entry && (entry.directory || opensAsServerFile(entry));
      },
      run: () => {
        const entry = actions.cursor();
        if (entry) actions.open(entry);
      },
    },
    {
      id: 'back',
      label: 'Back',
      group: 'Navigation',
      icon: 'left',
      servers: true,
      when: (context) => (pane(context.paneID)?.historyIndex ?? 0) > 0,
      run: (context) => historyNavigate(context.paneID!, -1),
    },
    {
      id: 'forward',
      label: 'Forward',
      group: 'Navigation',
      icon: 'right',
      servers: true,
      when: (context) => {
        const current = pane(context.paneID);
        return !!current && current.historyIndex < current.history.length - 1;
      },
      run: (context) => historyNavigate(context.paneID!, 1),
    },
    {
      id: 'parent',
      label: 'Parent Folder',
      group: 'Navigation',
      icon: 'up',
      shortcut: '⌘↑',
      servers: true,
      when: (context) => {
        const current = pane(context.paneID);
        return !!current && remoteParent(current.path) !== current.path;
      },
      run: (context) => navigate(context.paneID!, remoteParent(pane(context.paneID)!.path)),
    },
    {
      id: 'hidden',
      label: (context) =>
        pane(context.paneID)?.showHidden ? 'Hide Hidden Files' : 'Show Hidden Files',
      group: 'Folder',
      icon: 'eye',
      aliases: ['hf'],
      shortcut: '⇧⌘.',
      servers: true,
      when: (context) => !!pane(context.paneID),
      run: (context) =>
        updatePane(context.paneID!, { showHidden: !pane(context.paneID)!.showHidden }),
    },
    {
      id: 'refresh',
      label: 'Refresh',
      group: 'Folder',
      icon: 'refresh',
      aliases: ['rf'],
      servers: true,
      when: (context) => serverUsable(server(context.paneID)?.state),
      run: actions.refresh,
    },
    {
      id: 'copy-server-path',
      label: 'Copy Server Path',
      group: 'Folder',
      icon: 'copy',
      aliases: ['copy path'],
      servers: true,
      when: (context) => !!server(context.paneID),
      run: async (context) => {
        const current = pane(context.paneID)!;
        const item = actions.cursor()?.path ?? current.path;
        const snapshot = server(context.paneID)!;
        await window.viewer.clipboardWriteText(displayLocation(item, snapshot.connection));
      },
    },
    ...savedServerCommands((context) => server(context.paneID)),
    {
      // not `rename`: that one is for this Mac's files, and an agent may ask for it
      id: 'server-rename',
      label: 'Rename…',
      group: 'Files',
      icon: 'rename',
      aliases: ['rn', 'rename'],
      servers: true,
      humanOnly: true,
      remember: false,
      when: (context) =>
        actions.owns(context.paneID) &&
        !!actions.cursor() &&
        serverUsable(server(context.paneID)?.state),
      run: () => {
        const entry = actions.cursor();
        if (entry) actions.rename(entry);
      },
    },
    {
      // not `duplicate`: that one is for this Mac's files, and an agent may ask for it
      id: 'server-duplicate',
      label: 'Duplicate',
      group: 'Files',
      icon: 'copy',
      aliases: ['du', 'duplicate', 'copy'],
      shortcut: '⌘D',
      servers: true,
      humanOnly: true,
      remember: false,
      when: (context) =>
        actions.owns(context.paneID) &&
        !!actions.cursor() &&
        serverUsable(server(context.paneID)?.state),
      run: () => {
        const entry = actions.cursor();
        if (entry) return actions.duplicate(entry);
      },
    },
    {
      // not `trash`: an agent may propose that for this Mac's files, and nothing on a server
      id: 'server-trash',
      label: () => (confirmsTrash() ? 'Move to Server Trash…' : 'Move to Server Trash'),
      group: 'Files',
      icon: 'trash',
      aliases: ['trash', 'remove', 'delete'],
      shortcut: '⌘⌫',
      servers: true,
      humanOnly: true,
      remember: false,
      when: (context) =>
        actions.owns(context.paneID) &&
        !!actions.cursor() &&
        serverUsable(server(context.paneID)?.state),
      run: () => {
        const entry = actions.cursor();
        if (entry) return actions.trash(entry);
      },
    },
    {
      id: 'server-trash-undo',
      label: (context) => {
        const move = moves(context.paneID)[0];
        return move ? `Undo Move of “${move.name}” to Server Trash` : 'Undo Move to Server Trash';
      },
      group: 'Files',
      icon: 'restore',
      aliases: ['undo', 'put back', 'restore'],
      servers: true,
      humanOnly: true,
      remember: false,
      // offered while disconnected too: running it then says to connect first
      when: (context) => actions.owns(context.paneID) && moves(context.paneID).length > 0,
      run: (context) => actions.undo(moves(context.paneID)[0]!),
    },
    {
      id: 'server-trash-list',
      label: 'Server Trash…',
      group: 'Server',
      icon: 'trash',
      aliases: ['put back', 'restore', 'deleted'],
      servers: true,
      humanOnly: true,
      when: (context) =>
        actions.owns(context.paneID) && serverUsable(server(context.paneID)?.state),
      run: actions.showTrash,
    },
    serverTerminalCommand({ owns: actions.owns, open: actions.terminal }),
    {
      // not `search`: an agent may ask for that one, and a server is the person's alone
      id: 'server-search',
      label: (context) => (context.searchOpen ? 'Close Folder Search' : 'Search This Folder…'),
      group: 'Navigation',
      icon: 'search',
      aliases: ['sf', 'filter', 'search'],
      servers: true,
      humanOnly: true,
      // while disconnected only to close the row: a search there waits for the connection
      when: (context) =>
        actions.owns(context.paneID) &&
        (!!context.searchOpen || serverUsable(server(context.paneID)?.state)),
      run: actions.search,
    },
    // the two views a server folder has: its list, and its tiles with the pictures' thumbnails
    ...(['list', 'grid'] as const).map((mode): CommandDefinition => ({
      id: `view-${mode}`,
      label: mode === 'list' ? 'List View' : 'Grid View',
      group: 'View',
      icon: mode,
      servers: true,
      when: (context) => !!pane(context.paneID),
      run: (context) => updatePane(context.paneID!, { mode }),
    })),
    ...serverToPairCommands({
      owns: actions.owns,
      cursor: actions.cursor,
      usable: (paneID) => serverUsable(server(paneID)?.state),
    }),
    ...serverClipboardCommands({
      owns: actions.owns,
      cursor: actions.cursor,
      usable: (paneID) => serverUsable(server(paneID)?.state),
      folder: (paneID) => pane(paneID)?.path,
    }),
  ];
}

/**
 * A folder on a server: its path, its items in a list or as tiles with their pictures' thumbnails
 * (`ServerGrid`), and the connection's state when they can not be shown. What it changes is a job
 * among the file operations: an item's name, an item's place, by moving it to the Trash of the
 * account there, and a copy of an item beside it. It lists through the same watch as a folder on
 * this Mac, which the desktop answers by polling the server.
 */
export const ServerFolder = memo(function ServerFolder({ id }: { id: string }) {
  const pane = useViewer((state) => activeWorkspace(state).panes.find((item) => item.id === id)) as
    FolderPane | undefined;
  const path = pane?.path ?? '';
  const workspace = useWorkspace();
  const servers = useServers();
  const snapshot = serverOf(path, servers.connections);
  const usable = serverUsable(snapshot?.state);
  const listing = useFolder(path);
  const foldersFirst = useFolderPresentation(path).foldersFirst;
  const [cursor, setCursor] = useState<string>();
  const [view, setView] = useState({ top: 0, height: 720 });
  const surface = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const typed = useRef<TypedName>(undefined);
  // the tiles a row of the Grid holds
  const across = useRef(1);
  const pick = useCallback((entry: FileEntry) => {
    setCursor(entry.path);
    surface.current?.focus({ preventScroll: true });
  }, []);
  const showHidden = pane?.showHidden ?? false;
  const sort = pane?.sort ?? 'name';
  const descending = pane?.descending ?? false;
  // the search row, as a folder's on this Mac: kept while the plane is open, never saved
  const [searchOpen, setSearchOpen] = useBrowseField(id, path, 'searchOpen');
  const [query, setQuery] = useBrowseField(id, path, 'query');
  const [subtree, setSubtree] = useBrowseField(id, path, 'subtree');
  const input = useRef<HTMLInputElement>(null);
  const [searchRun, setSearchRun] = useState(0);
  const filter = useServerQuery(query);
  // with Subfolders the rows are the matches of a search on the server, a walk of its folders
  const results = searchOpen && subtree && !!query.trim() && !filter.problem;
  const search = useServerSearch({
    plane: id,
    root: path,
    query,
    enabled: results && usable,
    showHidden,
    run: searchRun,
  });
  const visible = useMemo(
    () =>
      sortEntries(
        (results ? search.entries : listing.entries).filter(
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
    [
      results,
      search.entries,
      listing.entries,
      filter.query,
      showHidden,
      sort,
      descending,
      foldersFirst,
    ],
  );
  // an item is under the cursor only while the list that holds it is shown
  const listed = usable && !listing.unavailable && (results || !listing.loading);
  const cursorEntry = listed ? visible.find((entry) => entry.path === cursor) : undefined;
  const live = useRef({ cursorEntry, visible });
  live.current = { cursorEntry, visible };
  useEffect(() => {
    typed.current = new TypedName();
    setCursor(undefined);
    setView((current) => ({ ...current, top: 0 }));
    if (scroller.current) {
      scroller.current.scrollTop = 0;
    }
  }, [path]);
  const open = useCallback(
    (entry: FileEntry) => {
      if (entry.directory) {
        navigate(id, entry.path);
      } else if (opensAsServerFile(entry)) {
        void openServerFile(entry, workspace, id).catch(report);
      }
    },
    [id, workspace],
  );
  const relist = listing.refresh;
  const refresh = useCallback(() => {
    relist();
    if (results) setSearchRun((run) => run + 1);
  }, [relist, results]);
  useEffect(() => {
    if (searchOpen) input.current?.focus();
  }, [searchOpen]);
  const stopSearch = search.stop;
  const closeSearch = useCallback(() => {
    stopSearch();
    setQuery('');
    setSearchOpen(false);
    surface.current?.focus({ preventScroll: true });
  }, [stopSearch, setQuery, setSearchOpen]);
  const toggleSearch = useCallback(() => {
    if (searchOpen) closeSearch();
    else setSearchOpen(true);
  }, [searchOpen, closeSearch, setSearchOpen]);
  const connectionID = snapshot?.connection.id;
  const jobs = useViewer((state) => state.jobs);
  const moves = useMemo(() => serverMoves(jobs, connectionID), [jobs, connectionID]);
  const [menu, setMenu] = useState<{ x: number; y: number; request: CommandRequest }>();
  const [confirming, setConfirming] = useState<FileEntry>();
  const [showingTrash, setShowingTrash] = useState(false);
  // the move this plane just asked for, a file operation, offered back until the folder changes
  const [moved, setMoved] = useState<string>();
  useEffect(() => setMoved(undefined), [path]);
  const moveToTrash = useCallback(async (entry: FileEntry) => {
    try {
      setMoved(await window.viewer.remoteOperate({ type: 'trash', location: entry.path }));
    } catch (error) {
      report(error);
    }
  }, []);
  const trash = useCallback(
    (entry: FileEntry) => {
      if (confirmsTrash()) setConfirming(entry);
      else return moveToTrash(entry);
    },
    [moveToTrash],
  );
  const undo = useCallback((item: ServerTrashMove) => window.viewer.undo(item.job), []);
  const showTrash = useCallback(() => setShowingTrash(true), []);
  const [renaming, setRenaming] = useState<FileEntry>();
  // the rename this plane started: the cursor goes with the item once the server has renamed it,
  // unless the person has moved it to another item meanwhile. A name another item has stops the
  // job at its prompt in File Operations; Keep Both there gives the item another name.
  const [renamed, setRenamed] = useState<{ job: string; from: string }>();
  const renameEnded = useViewer((state) => {
    const job = state.jobs.find((item) => item.id === renamed?.job);
    return !!job && !isActiveJob(job);
  });
  useEffect(() => {
    if (!renamed || !renameEnded) return;
    const job = getState().jobs.find((item) => item.id === renamed.job);
    const named = job?.status === 'completed' ? job.completed[0]?.destination : undefined;
    if (named) {
      const to = remoteJoin(remoteParent(renamed.from), remoteBaseName(named));
      setCursor((current) => (current === renamed.from ? to : current));
    }
    setRenamed(undefined);
  }, [renamed, renameEnded]);
  const rename = useCallback(async (entry: FileEntry, name: string) => {
    if (name === entry.name) return;
    if (!remoteName.safeParse(name).success)
      throw new Error('Enter a name the server can use: without “/”, and not “.” or “..”.');
    const job = await window.viewer.remoteOperate({ type: 'rename', location: entry.path, name });
    setRenamed({ job, from: entry.path });
  }, []);
  // the copy this plane asked for: the cursor goes to it once the server has made it, when it is
  // still on the original (a long copy leaves time to move on, also to another folder)
  const [duplicated, setDuplicated] = useState<{ job: string; from: string }>();
  const duplicateEnded = useViewer((state) => {
    const job = state.jobs.find((item) => item.id === duplicated?.job);
    return !!job && !isActiveJob(job);
  });
  useEffect(() => {
    if (!duplicated || !duplicateEnded) return;
    const job = getState().jobs.find((item) => item.id === duplicated.job);
    const made = job?.status === 'completed' ? job.completed[0]?.destination : undefined;
    if (made) {
      const copy = remoteJoin(remoteParent(duplicated.from), remoteBaseName(made));
      setCursor((current) => (current === duplicated.from ? copy : current));
    }
    setDuplicated(undefined);
  }, [duplicated, duplicateEnded]);
  const duplicate = useCallback(async (entry: FileEntry) => {
    try {
      const job = await window.viewer.remoteOperate({ type: 'duplicate', location: entry.path });
      setDuplicated({ job, from: entry.path });
    } catch (error) {
      report(error);
    }
  }, []);
  // there once the server has moved the item, and gone once the move is undone
  const offered = moves.find((item) => item.job === moved);
  useCommandSource(
    `folder:${id}`,
    {
      context: () => ({
        scope: 'folder',
        workspaceID: activeWorkspace().id,
        rootID: workspace.rootID(id),
        paneID: id,
        folder: pane,
        searchOpen,
        directory: path,
        path,
        selection: live.current.cursorEntry ? [live.current.cursorEntry] : [],
        clipboard: null,
        jobs: [],
      }),
      definitions: () =>
        serverCommands({
          refresh,
          open,
          cursor: () => live.current.cursorEntry,
          owns: (paneID) => paneID === id,
          trash,
          rename: setRenaming,
          duplicate,
          undo,
          showTrash,
          search: toggleSearch,
          terminal: (context) => openServerTerminal(workspace, context),
        }),
    },
    [
      path,
      searchOpen,
      results,
      cursorEntry?.path,
      moves[0]?.job,
      snapshot?.state,
      pane?.showHidden,
      pane?.historyIndex,
      pane?.history.length,
    ],
  );
  // what is dropped on the plane, while its server is connected (server-drag.ts)
  const drop = useServerDrop(() =>
    usable && connectionID ? { folder: path, server: connectionID } : undefined,
  );
  const reveal = (index: number) => {
    const element = scroller.current;
    if (!element) return;
    const top = index * rowHeight;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + rowHeight > element.scrollTop + element.clientHeight)
      element.scrollTop = top + rowHeight - element.clientHeight;
  };
  const move = (index: number) => {
    const entry = visible[Math.max(0, Math.min(visible.length - 1, index))];
    if (!entry) return;
    setCursor(entry.path);
    reveal(visible.indexOf(entry));
  };
  // in the Grid, up and down go a row of tiles, and left and right go one tile
  const grid = pane?.mode === 'grid';
  const step = grid ? across.current : 1;
  const key = (event: KeyboardEvent<HTMLElement>) => {
    // the keys are the files' anywhere on the plane, but for a field's, a button's and a dialog's
    if (
      event.defaultPrevented ||
      !event.currentTarget.contains(event.target as Node) ||
      editable(event.target) ||
      fileControlOwnsKey(event) ||
      overlayOpen()
    )
      return;
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
    const index = cursorEntry ? visible.indexOf(cursorEntry) : -1;
    const command = event.metaKey && !event.altKey && !event.ctrlKey;
    if (command && event.key === 'ArrowUp') {
      if (remoteParent(path) !== path) navigate(id, remoteParent(path));
    } else if ((command && event.key === 'ArrowDown') || (!command && event.key === 'Enter')) {
      if (cursorEntry) open(cursorEntry);
    } else if (event.key === 'ArrowDown' && !command) move(index < 0 ? 0 : index + step);
    else if (event.key === 'ArrowUp' && !command)
      move(index < 0 ? visible.length - 1 : Math.max(0, index - step));
    else if (grid && event.key === 'ArrowRight') move(index + 1);
    else if (grid && event.key === 'ArrowLeft') move(Math.max(0, index - 1));
    else if (event.key === 'Home') move(0);
    else if (event.key === 'End') move(visible.length - 1);
    else if (event.key === 'PageDown') move(index + Math.floor(view.height / rowHeight));
    else if (event.key === 'PageUp') move(Math.max(0, index - Math.floor(view.height / rowHeight)));
    else if (event.key === 'Escape' && cursorEntry) setCursor(undefined);
    else if (
      listed &&
      plain &&
      !event.nativeEvent.isComposing &&
      Array.from(event.key).length === 1 &&
      event.key !== ' '
    ) {
      const entry = typed.current?.find(visible, cursorEntry?.path, event.key);
      if (entry) move(visible.indexOf(entry));
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  if (!pane) return null;
  const name = snapshot?.connection.name ?? 'Server';
  let ancestry: string[] = [];
  try {
    ancestry = remoteAncestry(path);
  } catch {
    ancestry = [];
  }
  const first = Math.max(0, Math.floor(view.top / rowHeight) - 8);
  const last = Math.min(visible.length, Math.ceil((view.top + view.height) / rowHeight) + 8);
  const hiddenCount = listing.entries.length - visible.length;
  const where = snapshot ? displayLocation(path, snapshot.connection) : path;
  return (
    <div
      className="folder-explorer server-folder"
      ref={surface}
      data-file-owner={id}
      tabIndex={0}
      role="group"
      aria-label={`Server folder ${where}`}
      onFocus={() => setActivePane(id)}
      onPointerDown={() => setActivePane(id)}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={key}
      onClick={(event) => {
        const extending = event.metaKey || event.ctrlKey || event.shiftKey;
        if (event.button !== 0 || extending || !blankFileSpace(event.target)) return;
        setCursor(undefined);
        surface.current?.focus({ preventScroll: true });
      }}
      // the mouse's side buttons go back and forward, as in a folder on this Mac
      onMouseDown={(event) => {
        if (mouseHistoryDirection(event.button)) event.preventDefault();
      }}
      onMouseUp={(event) => {
        const direction = mouseHistoryDirection(event.button);
        if (!direction) return;
        event.preventDefault();
        event.stopPropagation();
        const target = mouseHistoryTarget(pane, direction, remoteParent);
        if (!target) return;
        if ('history' in target) historyNavigate(id, target.history);
        else navigate(id, target.parent);
      }}
      onContextMenu={(event) => {
        if (!(event.target instanceof Element)) return;
        const row = event.target.closest<HTMLElement>('[data-server-item]');
        const entry = row && visible.find((item) => item.path === row.dataset.serverItem);
        if (!entry && !blankFileSpace(event.target)) return;
        event.preventDefault();
        setActivePane(id);
        // the commands act on the item under the cursor: this one, or none for the folder's own
        setCursor(entry?.path);
        void refreshClipboard(true);
        setMenu({
          x: event.clientX,
          y: event.clientY,
          request: {
            paneID: id,
            scope: entry ? 'files' : 'folder',
            context: { selection: entry ? [entry] : [], directory: path },
          },
        });
      }}
    >
      <div className="breadcrumb-row">
        <nav className="breadcrumbs" aria-label="Server folder path">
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
            aria-label="Find files"
            placeholder={
              subtree
                ? 'Search subfolders by name, or ext:pdf size>10mb…'
                : 'Filter by name, or ext:pdf size>10mb…'
            }
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <button
            className={subtree ? 'selected' : ''}
            aria-pressed={subtree}
            onClick={() => setSubtree(!subtree)}
            title="Include subfolders"
          >
            Subfolders
          </button>
          <IconButton icon="close" label="Close search" onClick={closeSearch} />
          {search.running && <IconButton icon="stop" label="Cancel search" onClick={search.stop} />}
        </div>
      )}
      {searchOpen && query && filter.problem && (
        <p className="search-problem" role="status">
          {filter.problem}
        </p>
      )}
      {results && usable && (
        <SearchCoverage
          request={{ query, root: where, showHidden, recursive: true }}
          cancelled={search.cancelled}
          server={{
            state: remoteSearchState(search.batch, search.cancelled),
            notes: search.batch ? remoteSearchNotes(search.batch) : [],
          }}
        />
      )}
      {usable && snapshot?.state === 'slow' && (
        <p className="server-note" role="status">
          {name} is answering slowly.
        </p>
      )}
      {offered && (
        <p className="server-note server-moved" role="status">
          <span>
            “{offered.name}” is in the Trash on {name}.
          </span>
          <Button variant="secondary" onClick={() => void undo(offered).catch(report)}>
            Undo
          </Button>
        </p>
      )}
      {menu && (
        <ContextMenu
          position={menu}
          request={menu.request}
          label="File actions"
          onClose={() => setMenu(undefined)}
        />
      )}
      {confirming && (
        <ServerTrashConfirmation
          entry={confirming}
          server={name}
          onConfirm={() => void moveToTrash(confirming)}
          onClose={() => setConfirming(undefined)}
        />
      )}
      {renaming && (
        <NameDialog
          title={`Rename “${renaming.name}” on ${name}`}
          initial={renaming.name}
          selection="stem"
          action="Rename"
          onClose={() => setRenaming(undefined)}
          onSubmit={(value) => rename(renaming, value)}
        />
      )}
      {showingTrash && connectionID && (
        <ServerTrashList
          connection={connectionID}
          server={name}
          onClose={() => setShowingTrash(false)}
        />
      )}
      {usable && listing.error && !listing.unavailable && (
        <div className="folder-error" role="alert">
          <Icon name="warning" />
          <span>{listing.error}</span>
          <button type="button" onClick={listing.refresh}>
            {tryAgainLabel}
          </button>
        </div>
      )}
      {usable && !results && !listing.loading && !listing.unavailable && listing.truncated && (
        <p className="server-note" role="status">
          The first {listing.entries.length.toLocaleString()} items are shown. This folder holds
          more.
        </p>
      )}
      {usable && !results && !listing.loading && !listing.unavailable && !!listing.unreadable && (
        <p className="server-note" role="status">
          {listing.unreadable === 1
            ? '1 item is not shown: its name is not text Viewer can read.'
            : `${listing.unreadable.toLocaleString()} items are not shown: their names are not text Viewer can read.`}
        </p>
      )}
      <div
        className="folder-content"
        onDragOver={drop.onDragOver}
        onDragLeave={drop.onDragLeave}
        onDrop={drop.onDrop}
      >
        {!usable ? (
          <ServerState snapshot={snapshot} loaded={servers.loaded} />
        ) : listing.loading && !results ? (
          <Loading label="Reading folder…" />
        ) : listing.unavailable ? (
          <Failure
            title="Can’t open this folder"
            detail={
              listing.errorCode === 'ENOENT'
                ? 'It is no longer on the server.'
                : listing.errorCode === 'VIEWER_REMOTE_DENIED'
                  ? 'The server does not let this account read it.'
                  : listing.error
            }
            onRetry={listing.refresh}
          >
            {remoteParent(path) !== path && (
              <button type="button" onClick={() => navigate(id, remoteParent(path))}>
                Go to Parent Folder
              </button>
            )}
          </Failure>
        ) : grid && visible.length ? (
          <ServerGrid
            key={path}
            entries={visible}
            cursor={cursor}
            select={pick}
            open={open}
            across={across}
          />
        ) : (
          <>
            <div className="file-head" role="row">
              {columns.map((column) => (
                <button
                  type="button"
                  key={column.id}
                  aria-sort={
                    sort === column.id ? (descending ? 'descending' : 'ascending') : undefined
                  }
                  onClick={() =>
                    updatePane(id, {
                      sort: column.id,
                      descending: sort === column.id && !descending,
                    })
                  }
                >
                  {column.label}
                  {sort === column.id && <Icon name={descending ? 'down' : 'up'} size={11} />}
                </button>
              ))}
            </div>
            {visible.length ? (
              <div
                className="file-scroll"
                ref={scroller}
                role="listbox"
                aria-label="Items"
                onScroll={(event) => {
                  const element = event.currentTarget;
                  setView({ top: element.scrollTop, height: element.clientHeight || 720 });
                }}
              >
                <div className="server-rows" style={{ height: visible.length * rowHeight }}>
                  <div style={{ transform: `translateY(${first * rowHeight}px)` }}>
                    {visible.slice(first, last).map((entry) => (
                      <div
                        key={entry.path}
                        className={`file-row ${entry.path === cursor ? 'is-selected' : ''}`}
                        role="option"
                        aria-selected={entry.path === cursor}
                        title={entry.error || undefined}
                        onClick={() => {
                          setCursor(entry.path);
                          surface.current?.focus({ preventScroll: true });
                        }}
                        onDoubleClick={() => open(entry)}
                        data-server-item={entry.path}
                        data-server-folder={entry.directory ? entry.path : undefined}
                        draggable
                        onDragStart={(event) => startServerDrag(event, entry)}
                        onDragEnd={endServerDrag}
                      >
                        <span className="file-name">
                          <span className={`file-icon family-${fileFamily(entry)}`}>
                            <Icon name={fileFamily(entry) as IconName} size={18} />
                            {entry.kind === 'symlink' && (
                              <Icon
                                name={entry.error ? 'warning' : 'alias'}
                                size={11}
                                className="symlink-mark"
                              />
                            )}
                          </span>
                          <FileName name={entry.name} className="filename" />
                          {results && (
                            // where a match is, below the folder searched
                            <span className="server-result-where">
                              {remoteSearchFolder(path, entry)}
                            </span>
                          )}
                        </span>
                        <span className="file-modified file-date">
                          {entry.modified ? listDate(entry.modified) : ''}
                        </span>
                        <span className="file-kind">
                          {entry.kind === 'symlink' && entry.error
                            ? 'Broken alias'
                            : kindLabel(entry)}
                        </span>
                        <span className="file-size tabular">
                          {entry.directory ? '' : formatBytes(entry.size)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <Empty
                icon={query.trim() ? 'search' : 'folder'}
                title={
                  query.trim()
                    ? search.running
                      ? 'Searching…'
                      : results && search.partial
                        ? 'No matches in the folders searched so far'
                        : 'No matching files'
                    : hiddenCount
                      ? 'Only hidden items here'
                      : 'This folder is empty'
                }
                detail={
                  query.trim()
                    ? subtree
                      ? 'Try a different name.'
                      : 'Try a different name, or turn on Subfolders.'
                    : hiddenCount
                      ? `${hiddenCount.toLocaleString()} hidden ${hiddenCount === 1 ? 'item' : 'items'}. Show Hidden Files lists them.`
                      : undefined
                }
              />
            )}
          </>
        )}
      </div>
    </div>
  );
});

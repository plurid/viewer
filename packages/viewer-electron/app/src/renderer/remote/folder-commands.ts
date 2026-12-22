import { tr } from '@/domain/language/text';
import type { FileEntry, FolderPane } from '@/domain/contracts';
import { displayLocation, hasRemoteLocationScheme } from '@/domain/remote/location';
import { folderCommandPath } from '@/renderer/commands/folder-target';
import { folderCommands } from '@/renderer/commands/folder';
import type { FolderActions } from '@/renderer/commands/folder';
import { onServer } from '@/renderer/commands/on-server';
import type { CommandContext, CommandDefinition } from '@/renderer/commands/registry';
import { effectiveWindowSettings } from '@/renderer/state/effective-ui';
import { activeWorkspace, getState } from '@/renderer/state/store';
import { serverClipboardCommands } from './clipboard';
import { opensAsServerFile } from './open';
import { savedServerCommands } from './saved-server-commands';
import { serverOf, serversSnapshot, serverUsable } from './servers';
import { serverTerminalCommand } from './server-terminals';
import { serverToPairCommands } from './transfer-commands';
import { movedItems, serverMoves } from './trash';
import type { ServerTrashMove } from './trash';

export const confirmsServerTrash = (): boolean =>
  effectiveWindowSettings(getState()).browsing.confirmTrash;

export interface ServerFolderActions extends Pick<
  FolderActions,
  'open' | 'info' | 'refresh' | 'selectAll' | 'invertSelection'
> {
  /** Whether a plane is the one these commands belong to: its items and moves are its own. */
  owns(paneID: string | undefined): boolean;
  trash(entries: readonly FileEntry[]): void | Promise<void>;
  rename(entry: FileEntry): void;
  duplicate(entries: readonly FileEntry[]): Promise<void>;
  /** Asks for the name of a folder to make in `directory`. */
  newFolder(directory: string): void;
  undo(move: ServerTrashMove): Promise<void>;
  showTrash(): void;
  /** Opens the plane's search row, or closes it and ends its search. */
  search(context: CommandContext): void;
  terminal(context: CommandContext): void;
}

const unused = () => {
  throw new Error(tr('This action is not available in a folder on a server.'));
};

/** Whether an item on a server opens in Viewer: a folder, a file, or a link that leads to one. */
const opens = (entry: FileEntry) => entry.directory || opensAsServerFile(entry);

/**
 * What a plane showing a server's folder offers: the folder's own commands that read and arrange
 * (`onServer`), and, in place of those that change this Mac's files, commands of their own. An
 * agent may ask for the former's IDs on this Mac, so nothing on a server answers to them.
 */
export function serverFolderCommands(actions: ServerFolderActions): CommandDefinition[] {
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
  const usable = (id: string | undefined) => serverUsable(server(id)?.state);
  const items = (context: CommandContext) =>
    actions.owns(context.paneID) && context.selection.length > 0 && usable(context.paneID);
  /** The moves to the Trash of the plane's server that the window's file operations can undo. */
  const moves = (id: string | undefined) => serverMoves(getState().jobs, server(id)?.connection.id);
  const more: Readonly<Record<string, Partial<CommandDefinition>>> = {
    'open-selection': { when: (context) => items(context) && context.selection.some(opens) },
    linked: { when: (context) => items(context) && context.selection.some(opens) },
    'another-plane': { when: (context) => items(context) && context.selection.some(opens) },
    // these read what is on the server, for the person alone
    'quick-preview': {
      humanOnly: true,
      when: (context) => items(context) && context.selection.some(opensAsServerFile),
    },
    info: {
      humanOnly: true,
      when: (context) => items(context) && context.selection.length === 1,
    },
    refresh: { when: (context) => !!pane(context.paneID) && usable(context.paneID) },
  };
  const shared = onServer(
    folderCommands({
      open: actions.open,
      info: actions.info,
      refresh: actions.refresh,
      selectAll: actions.selectAll,
      invertSelection: actions.invertSelection,
      dialog: unused,
      trash: unused,
      openWith: unused,
      destination: unused,
      search: unused,
      path: unused,
    }),
  ).map((definition) => {
    const found = { ...definition, ...more[definition.id] };
    return {
      ...found,
      when: (context: CommandContext) => actions.owns(context.paneID) && found.when(context),
    };
  });
  return [
    ...shared,
    {
      id: 'copy-server-path',
      label: tr('Copy Server Path'),
      group: 'Folder',
      icon: 'copy',
      aliases: ['copy path'],
      servers: true,
      when: (context) => !!server(context.paneID),
      run: async (context) => {
        const { connection } = server(context.paneID)!;
        const places = actions.owns(context.paneID)
          ? context.selection.map((entry) => entry.path)
          : [];
        if (!places.length) places.push(folderCommandPath(context) ?? pane(context.paneID)!.path);
        await window.viewer.clipboardWriteText(
          places.map((place) => displayLocation(place, connection)).join('\n'),
        );
      },
    },
    ...savedServerCommands((context) => server(context.paneID)),
    {
      // not `rename`: that one is for this Mac's files, and an agent may ask for it
      id: 'server-rename',
      label: tr('Rename…'),
      group: 'Files',
      icon: 'rename',
      aliases: ['rn', 'rename'],
      shortcut: '↵',
      servers: true,
      humanOnly: true,
      remember: false,
      when: (context) => items(context) && context.selection.length === 1,
      run: (context) => actions.rename(context.selection[0]!),
    },
    {
      // not `duplicate`: that one is for this Mac's files, and an agent may ask for it
      id: 'server-duplicate',
      label: tr('Duplicate'),
      group: 'Files',
      icon: 'copy',
      aliases: ['du', 'duplicate', 'copy'],
      shortcut: '⌘D',
      servers: true,
      humanOnly: true,
      remember: false,
      when: items,
      run: (context) => actions.duplicate(context.selection),
    },
    {
      // not `new-folder`: an agent may ask for that one on this Mac
      id: 'server-new-folder',
      label: tr('New Folder…'),
      group: 'Folder',
      icon: 'folder-plus',
      aliases: ['nf', 'mkdir', 'new folder'],
      shortcut: '⇧⌘N',
      servers: true,
      humanOnly: true,
      remember: false,
      when: (context) => actions.owns(context.paneID) && usable(context.paneID),
      run: (context) => actions.newFolder(folderCommandPath(context) ?? pane(context.paneID)!.path),
    },
    {
      // not `trash`: an agent may propose that for this Mac's files, and nothing on a server
      id: 'server-trash',
      label: () =>
        confirmsServerTrash() ? tr('Move to Server Trash…') : tr('Move to Server Trash'),
      group: 'Files',
      icon: 'trash',
      aliases: ['trash', 'remove', 'delete'],
      shortcut: '⌘⌫',
      servers: true,
      humanOnly: true,
      remember: false,
      when: items,
      run: (context) => actions.trash(context.selection),
    },
    {
      id: 'server-trash-undo',
      label: (context) => {
        const move = moves(context.paneID)[0];
        return move
          ? tr('Undo Move of {movedItems} to Server Trash', { movedItems: movedItems(move) })
          : tr('Undo Move to Server Trash');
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
      label: tr('Server Trash…'),
      group: 'Server',
      icon: 'trash',
      aliases: ['put back', 'restore', 'deleted'],
      servers: true,
      humanOnly: true,
      when: (context) => actions.owns(context.paneID) && usable(context.paneID),
      run: actions.showTrash,
    },
    serverTerminalCommand({ owns: actions.owns, open: actions.terminal }),
    {
      // not `search`: an agent may ask for that one, and a server is the person's alone
      id: 'server-search',
      label: (context) =>
        context.searchOpen ? tr('Close Folder Search') : tr('Search This Folder…'),
      group: 'Navigation',
      icon: 'search',
      aliases: ['sf', 'filter', 'search'],
      servers: true,
      humanOnly: true,
      // while disconnected only to close the row: a search there waits for the connection
      when: (context) =>
        actions.owns(context.paneID) && (!!context.searchOpen || usable(context.paneID)),
      run: actions.search,
    },
    ...serverToPairCommands({ owns: actions.owns, usable }),
    ...serverClipboardCommands({
      owns: actions.owns,
      usable,
      folder: (context) => context.directory ?? pane(context.paneID)?.path,
    }),
  ];
}

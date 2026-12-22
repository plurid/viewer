import { tr } from '@/domain/language/text';
import { hasRemoteLocationScheme, remoteBaseName } from '@/domain/remote/location';
import { baseName } from '@/domain/workspaces/planes';
import type { CommandContext, CommandDefinition } from '@/renderer/commands/registry';
import { pairOf, report } from '@/renderer/state/store';
import { serverOf, serversSnapshot, serverUsable } from './servers';

/** A copy or a move between this Mac and a server, or between servers. */
export type TransferKind = 'copy' | 'move';

/**
 * The commands that copy and move between this Mac and a server, and between servers. Only the
 * person starts one: an agent is never offered them, and a custom action cannot run them.
 */
export const serverTransferCommandIDs = [
  'copy-to-server-pair',
  'move-to-server-pair',
  'server-copy-to-pair',
  'server-move-to-pair',
] as const;

/** A folder's name as a command says it: a server's root by the server's name. */
export function placeName(location: string): string {
  if (!hasRemoteLocationScheme(location)) return baseName(location) || 'the Other Folder';
  let name = '';
  try {
    name = remoteBaseName(location);
  } catch {
    return 'the Other Folder';
  }
  if (name && name !== '/') return name;
  return serverOf(location, serversSnapshot().connections)?.connection.name ?? 'the Server';
}

/** Whether the server a place is on is connected, or the place is on this Mac. */
function reachable(location: string): boolean {
  if (!hasRemoteLocationScheme(location)) return true;
  return serverUsable(serverOf(location, serversSnapshot().connections)?.state);
}

/** Starts a copy or a move as a job of File Operations, which shows how it goes. */
export async function startTransfer(
  kind: TransferKind,
  sources: readonly string[],
  destination: string,
): Promise<void> {
  try {
    await window.viewer.remoteOperate({ type: kind, sources: [...sources], destination });
  } catch (error) {
    report(error);
  }
}

const labels = { copy: tr('Copy'), move: tr('Move') } as const;

/**
 * Copy and Move to the other plane of a pair, from a plane of this Mac to a server's. Not the
 * pair's `copy-to-pair` and `move-to-pair` with their ⌃⌘C and ⌃⌘X: an agent may propose those for
 * this Mac's files, and a key names one command.
 */
export function macToServerCommands(
  paneScope: (context: CommandContext) => boolean,
): CommandDefinition[] {
  const partner = (context: CommandContext) =>
    context.paneID && context.folder ? pairOf(context.paneID) : undefined;
  const offered = (context: CommandContext) => {
    const other = partner(context);
    return (
      paneScope(context) &&
      !!other &&
      hasRemoteLocationScheme(other.path) &&
      context.selection.length > 0 &&
      reachable(other.path)
    );
  };
  return (['copy', 'move'] as const).map((kind): CommandDefinition => ({
    id: `${kind}-to-server-pair`,
    label: (context) =>
      tr('{value} to {placeName}', {
        value: labels[kind],
        placeName: placeName(partner(context)?.path ?? ''),
      }),
    group: 'Pair',
    icon: kind,
    aliases: [`${kind} to server`, 'upload', 'commander'],
    humanOnly: true,
    remember: false,
    when: offered,
    run: async (context) => {
      const other = partner(context);
      if (!other || !offered(context)) return;
      await startTransfer(
        kind,
        context.selection.map((entry) => entry.path),
        other.path,
      );
    },
  }));
}

/**
 * Copy and Move to the other plane of a pair, from a server folder: to a folder of this Mac, of
 * another server, or of the same one.
 */
export function serverToPairCommands(actions: {
  owns(paneID: string | undefined): boolean;
  usable(paneID: string | undefined): boolean;
}): CommandDefinition[] {
  const partner = (paneID: string | undefined) => (paneID ? pairOf(paneID) : undefined);
  const offered = (context: CommandContext) => {
    const other = partner(context.paneID);
    return (
      actions.owns(context.paneID) &&
      context.selection.length > 0 &&
      actions.usable(context.paneID) &&
      !!other &&
      reachable(other.path)
    );
  };
  return (['copy', 'move'] as const).map((kind): CommandDefinition => ({
    // not `copy-to-pair`: that one is for this Mac's files, and an agent may ask for it
    id: `server-${kind}-to-pair`,
    label: (context) =>
      tr('{value} to {placeName}', {
        value: labels[kind],
        placeName: placeName(partner(context.paneID)?.path ?? ''),
      }),
    group: 'Files',
    icon: kind,
    aliases:
      kind === 'copy' ? ['copy to other', 'download', 'commander'] : ['move to other', 'commander'],
    servers: true,
    humanOnly: true,
    remember: false,
    when: offered,
    run: async (context) => {
      const other = partner(context.paneID);
      if (!other || !offered(context)) return;
      await startTransfer(
        kind,
        context.selection.map((entry) => entry.path),
        other.path,
      );
    },
  }));
}

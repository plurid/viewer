import type { TerminalPane } from '../../domain/contracts';
import type { RemoteConnectionSnapshot } from '../../domain/remote/contracts';
import { hasRemoteLocationScheme } from '../../domain/remote/location';
import { serverTerminalProfileID } from '../../domain/remote/terminal';
import type { CommandContext, CommandDefinition } from '../commands/registry';
import { captureTarget } from '../commands/target';
import { activeWorkspace } from '../state/store';
import type { WorkspaceController } from '../workspace/context';
import { serverOf, serversSnapshot, serverUsable } from './servers';

/**
 * Terminal planes on servers whose shell the person asked for in this window: opened by the
 * command, or started from their Start panel. Any other such plane, one a workspace reopened
 * among them, shows its Start panel and connects nothing.
 */
const started = new Set<string>();

export const serverTerminalStarted = (id: string): boolean => started.has(id);

/** The person chose to start this plane's shell. */
export function startServerTerminal(id: string): void {
  started.add(id);
}

/** Whether a plane is a terminal on a server. */
export function isServerTerminal(pane: { type: string; path: string } | undefined): boolean {
  return pane?.type === 'terminal' && hasRemoteLocationScheme(pane.path);
}

/**
 * Opens a terminal plane on the folder a server folder's plane shows, as Open Terminal Plane does
 * on this Mac, and lets its shell start at once: the person chose it.
 */
export function openServerTerminal(
  workspace: Pick<WorkspaceController, 'newTerminal' | 'rootID'>,
  context: CommandContext,
): void {
  const target = captureTarget(context, workspace);
  const before = new Set(activeWorkspace().panes.map((pane) => pane.id));
  workspace.newTerminal(target, serverTerminalProfileID);
  for (const pane of activeWorkspace().panes) {
    if (!before.has(pane.id) && pane.type === 'terminal' && pane.path === target.directory) {
      startServerTerminal(pane.id);
    }
  }
}

/**
 * A server folder's Open Terminal Plane: the person's alone, never a custom action's or an
 * agent's, and offered only while the server is connected.
 */
export function serverTerminalCommand(actions: {
  owns(paneID: string | undefined): boolean;
  open(context: CommandContext): void;
}): CommandDefinition {
  return {
    id: 'server-terminal',
    label: 'Open Terminal Plane',
    group: 'Terminal',
    icon: 'terminal',
    aliases: ['tp', 'terminal plane', 'shell plane', 'ssh'],
    servers: true,
    humanOnly: true,
    remember: false,
    when: (context) => {
      if (!actions.owns(context.paneID) || !context.directory) return false;
      return serverUsable(serverOf(context.directory, serversSnapshot().connections)?.state);
    },
    run: (context) => actions.open(context),
  };
}

/** The request a terminal plane on a server starts its shell with. */
export function serverTerminalRequest(
  pane: Pick<TerminalPane, 'id' | 'path'>,
  request: { workspaceID: string; rootID: string; cols: number; rows: number },
) {
  return {
    id: pane.id,
    workspaceID: request.workspaceID,
    rootID: request.rootID,
    location: pane.path,
    cols: request.cols,
    rows: request.rows,
  };
}

/** Why a click could not connect a terminal's server, as one line under its button. */
export function serverStartFailure(snapshot: RemoteConnectionSnapshot): string {
  const name = snapshot.connection.name;
  switch (snapshot.state) {
    case 'needs-sign-in':
      return `${name} needs you to sign in.`;
    case 'host-key-changed':
      return `${name} presents a different host key, so Viewer will not connect. Open one of its folders to see what to do.`;
    case 'offline':
    case 'unreachable':
      return `Can’t reach ${name}. Check your network, and that the server accepts SSH connections.`;
    default:
      return `Not connected to ${name}.`;
  }
}

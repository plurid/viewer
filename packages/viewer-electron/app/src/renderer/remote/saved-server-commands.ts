import { tr } from '@/domain/language/text';
import type { RemoteConnectionSnapshot } from '@/domain/remote/contracts';
import { serverSettingsFocus } from '@/domain/remote/settings-focus';
import type { CommandContext, CommandDefinition } from '@/renderer/commands/registry';
import { getState } from '@/renderer/state/store';
import {
  serverConnecting,
  serverOf,
  serverRequest,
  serversSnapshot,
  serverUsable,
} from './servers';

/** The server a command is about. */
type FindServer = (context: CommandContext) => RemoteConnectionSnapshot | undefined;

/** The commands a server's row in the sidebar offers, in its menu's order. */
export const serverRowCommandIDs = [
  'server-connect',
  'server-disconnect',
  'server-settings',
  'server-remove',
] as const;

/**
 * Connect, disconnect and remove one saved server: a server folder's plane offers them for the
 * server it shows, and the sidebar for the row they were asked on. Removing opens Settings, which
 * alone may remove one (ADR 0023) and asks first.
 */
export function savedServerCommands(find: FindServer): CommandDefinition[] {
  const name = (context: CommandContext) => find(context)?.connection.name ?? tr('Server');
  return [
    {
      id: 'server-connect',
      label: (context) => tr('Connect to {name}', { name: name(context) }),
      group: 'Server',
      icon: 'network',
      servers: true,
      when: (context) => {
        const state = find(context)?.state;
        return !!state && !serverUsable(state) && !serverConnecting(state);
      },
      run: async (context) => {
        await serverRequest({ type: 'connect', id: find(context)!.connection.id });
      },
    },
    {
      id: 'server-disconnect',
      label: (context) => tr('Disconnect from {name}', { name: name(context) }),
      group: 'Server',
      icon: 'network',
      servers: true,
      when: (context) => {
        const state = find(context)?.state;
        return serverUsable(state) || serverConnecting(state);
      },
      run: async (context) => {
        await serverRequest({ type: 'disconnect', id: find(context)!.connection.id });
      },
    },
    {
      id: 'server-remove',
      label: (context) => tr('Remove {name}…', { name: name(context) }),
      group: 'Server',
      icon: 'close',
      aliases: ['remove server', 'delete server', 'forget server'],
      servers: true,
      humanOnly: true,
      remember: false,
      when: (context) => !!find(context),
      run: (context) =>
        window.viewer.openSettings(
          serverSettingsFocus({ id: find(context)!.connection.id, remove: true }),
        ),
    },
  ];
}

/**
 * The window's own: a sidebar row's commands, and Server Settings… wherever the person is, open
 * at the server of the row or of the plane in front.
 */
export function serverWindowCommands(): CommandDefinition[] {
  const connections = () => serversSnapshot().connections;
  const row: FindServer = (context) =>
    connections().find((snapshot) => snapshot.connection.id === context.server);
  const shown: FindServer = (context) =>
    row(context) ?? serverOf(context.folder?.path ?? context.path ?? '', connections());
  const [connect, disconnect, remove] = savedServerCommands(row);
  return [
    connect!,
    disconnect!,
    {
      id: 'server-settings',
      label: tr('Server Settings…'),
      group: 'Server',
      icon: 'settings',
      aliases: ['add server', 'edit server', 'remove server', 'saved servers', 'ssh servers'],
      servers: true,
      when: (context) =>
        getState().bootstrap.serversAvailable === true &&
        (context.scope !== 'sidebar' || !!context.server),
      run: (context) => {
        const id = shown(context)?.connection.id;
        return window.viewer.openSettings(id ? serverSettingsFocus({ id }) : 'servers');
      },
    },
    remove!,
  ];
}

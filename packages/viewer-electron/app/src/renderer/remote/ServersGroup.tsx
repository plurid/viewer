import { tr } from '@/domain/language/text';
import { useId, useState } from 'react';
import type { MouseEvent } from 'react';
import type { RemoteConnectionSnapshot } from '@/domain/remote/contracts';
import { remoteScheme } from '@/domain/remote/location';
import type { RemoteConnectionState } from '@/domain/remote/status';
import { activeWorkspace, getState, report, useViewer } from '@/renderer/state/store';
import { Icon } from '@/renderer/ui/Icon';
import { IconButton } from '@/renderer/ui/primitives';
import { useWorkspace } from '@/renderer/workspace/context';
import { openServerFolder } from './open';
import {
  serverAddress,
  serverConnecting,
  serverRequest,
  serverStart,
  serverUsable,
  useServers,
} from './servers';
import './servers-group.css';

/** Counts clicks on servers, so one that waited for its connection knows whether another came after. */
let clicks = 0;

/** What a plane shows: its folder, or the plane itself when it shows none. */
function shownIn(paneID: string): string | undefined {
  const pane = activeWorkspace().panes.find((item) => item.id === paneID);
  return pane?.type === 'folder' ? pane.path : pane?.id;
}

/** A server's state in a word, for the row's tooltip and for a screen reader. */
export const serverStateLabels: Record<RemoteConnectionState, string> = {
  saved: tr('Not connected'),
  disconnected: tr('Not connected'),
  connecting: tr('Connecting'),
  reconnecting: tr('Reconnecting'),
  ready: tr('Connected'),
  slow: tr('Connected, answering slowly'),
  offline: tr('Offline'),
  'needs-sign-in': tr('Needs sign-in'),
  'host-key-changed': tr('Host key changed'),
  unreachable: tr('Can’t be reached'),
};

const tone = (state: RemoteConnectionState): 'on' | 'busy' | 'problem' | 'off' =>
  serverUsable(state)
    ? 'on'
    : serverConnecting(state)
      ? 'busy'
      : state === 'saved' || state === 'disconnected'
        ? 'off'
        : 'problem';

/**
 * The sidebar's Servers group: the saved servers, shown once there is one. A click opens the
 * server's folder, connecting first when it must; that click is what lets a connection ask for a
 * password.
 */
export function ServersGroup({
  paneID,
  current,
  onMenu,
}: {
  paneID?: string;
  current?: string;
  /** A right-click on a server's row, for the sidebar's menu. */
  onMenu?(event: MouseEvent, serverID: string): void;
}) {
  const available = useViewer((state) => state.bootstrap.serversAvailable === true);
  const servers = useServers(available);
  const workspace = useWorkspace();
  const [folded, setFolded] = useState(false);
  const listID = useId();
  // a copy of Viewer without servers asks for none, so it has none to list
  if (!servers.connections.length) {
    return null;
  }
  const open = async (snapshot: RemoteConnectionSnapshot) => {
    const click = ++clicks;
    const target = paneID ?? getState().activePane;
    const before = shownIn(target);
    let latest = snapshot;
    if (!serverUsable(snapshot.state) && !serverConnecting(snapshot.state)) {
      // a refused sign-in is the plane's to explain, with the way to try again
      const reply = await serverRequest({ type: 'connect', id: snapshot.connection.id }).catch(
        () => undefined,
      );
      latest =
        reply?.connections.find((item) => item.connection.id === snapshot.connection.id) ??
        snapshot;
      // connecting can take seconds: a plane that was taken elsewhere meanwhile stays there
      if (click !== clicks || shownIn(target) !== before) {
        return;
      }
    }
    await openServerFolder(serverStart(latest), workspace, paneID);
  };
  return (
    <section aria-label={tr('Servers')} className="sidebar-group sidebar-servers">
      <div className="sidebar-section-header">
        <button
          type="button"
          className="sidebar-section-title"
          aria-expanded={!folded}
          aria-controls={folded ? undefined : listID}
          onClick={() => setFolded(!folded)}
        >
          <Icon name={folded ? 'right' : 'down'} size={12} />
          <span>{tr('Servers')}</span>
        </button>
      </div>
      {!folded && (
        <div id={listID}>
          {servers.connections.map((snapshot) => {
            const { id, name } = snapshot.connection;
            const state = serverStateLabels[snapshot.state];
            const active = serverUsable(snapshot.state) || serverConnecting(snapshot.state);
            return (
              <div
                className="server-location"
                key={id}
                onContextMenu={(event) => onMenu?.(event, id)}
              >
                <button
                  type="button"
                  className={`location ${current?.startsWith(remoteScheme + id + '/') ? 'selected' : ''}`}
                  title={`${serverAddress(snapshot)} · ${state}`}
                  aria-label={`${name}, ${state}`}
                  onClick={() => void open(snapshot).catch(report)}
                >
                  <Icon name="network" size={16} />
                  <span>{name}</span>
                  <span className="server-dot" data-tone={tone(snapshot.state)} aria-hidden />
                </button>
                {active && (
                  <IconButton
                    icon="eject"
                    label={tr('Disconnect from {name}', { name })}
                    onClick={() => void serverRequest({ type: 'disconnect', id }).catch(report)}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

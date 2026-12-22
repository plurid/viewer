import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { RemoteConnectionSnapshot } from '@/domain/remote/contracts';
import { serverSettingsFocus } from '@/domain/remote/settings-focus';
import type { IconName } from '@/renderer/ui/Icon';
import { Button, Empty, Failure, Loading, tryAgainLabel } from '@/renderer/ui/primitives';
import { serverAddress, serverConnecting, serverRequest, serversAvailable } from './servers';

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
        title={tr('This copy of Viewer does not connect to servers')}
        detail={tr('Folders on SSH servers open in the direct download of Viewer.')}
      />
    );
  }
  if (!loaded) {
    return <Loading label={tr('Reading saved servers…')} />;
  }
  if (!snapshot) {
    return (
      <Failure
        icon="network"
        title={tr('This server is no longer saved')}
        detail={tr('Add it again in Settings to open its folders.')}
      >
        <button type="button" onClick={() => void window.viewer.openSettings('servers')}>
          {tr('Open Settings')}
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
          {trMessage(problem)}
        </p>
      )}
    </Empty>
  );
  if (serverConnecting(state)) {
    return (
      <div className="server-state">
        <Loading
          label={
            state === 'connecting'
              ? tr('Connecting to {name}…', { name })
              : tr('Reconnecting to {name}…', { name })
          }
        />
        {state === 'reconnecting' && (
          <p className="server-state-detail">
            {tr('The connection was lost at {clock}. Viewer is trying again.', {
              clock: clock(snapshot.since),
            })}
          </p>
        )}
        <Button variant="secondary" onClick={ask('disconnect')}>
          {state === 'connecting' ? tr('Cancel') : tr('Stop Trying')}
        </Button>
        {problem && (
          <p className="server-state-problem" role="alert">
            {trMessage(problem)}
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
        tr('{name} needs you to sign in', { name }),
        tr('Viewer asks for the password or the key’s passphrase on this window.'),
        <Button variant="primary" onClick={ask('connect')}>
          {tr('Sign In…')}
        </Button>,
      );
    case 'offline':
      return panel(
        tr('{name} is offline', { name }),
        tr('{address} has not answered since {clock}.', { address, clock: clock(snapshot.since) }),
        again,
      );
    case 'unreachable':
      return panel(
        tr('Can’t reach {name}', { name }),
        tr(
          'Check the address ({address}), your network, and that the server accepts SSH connections.',
          { address },
        ),
        <>
          {again}
          <Button
            variant="quiet"
            onClick={() => void window.viewer.openSettings(serverSettingsFocus({ id }))}
          >
            {tr('Server Settings…')}
          </Button>
        </>,
      );
    case 'host-key-changed':
      // no way past it here: the saved key is cleared outside Viewer, by the person
      return panel(
        tr('{name} presents a different host key', { name }),
        tr(
          'It is not the key saved for this server, so Viewer will not connect. If the server was reinstalled, remove its old key from ~/.ssh/known_hosts, then try again.',
        ),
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
        tr('Not connected to {name}', { name }),
        address,
        <Button variant="primary" onClick={ask('connect')}>
          {tr('Connect')}
        </Button>,
      );
  }
}

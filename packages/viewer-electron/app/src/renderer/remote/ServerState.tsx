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

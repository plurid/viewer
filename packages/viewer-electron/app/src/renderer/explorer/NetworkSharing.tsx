import { useState } from 'react';
import type { NetworkShare, NetworkSharingSnapshot } from '@/domain/files/network-sharing';
import {
  guestWarning,
  sharingAddresses,
  sharingServiceText,
  windowsSharingAddressProblem,
} from '@/domain/files/network-sharing';
import { errorMessage } from '@/domain/errors';
import { Button, CopyButton, Dialog, PathField } from '@/renderer/ui/primitives';
import { Icon } from '@/renderer/ui/Icon';
import {
  networkSharingEnabled,
  sharedFolder,
  useFreshSharingFolder,
  useSharingFolder,
  useNetworkSharing,
} from './network-sharing-state';
import './network-sharing.css';

export function SharedMark({ path }: { path: string }) {
  const snapshot = useNetworkSharing();
  useSharingFolder(path);
  const share = sharedFolder(path);
  if (!share) return null;
  const warning = guestWarning(share, snapshot.service, snapshot.guestAccess);
  const description = [
    share.inside ? `Inside the shared folder ${share.name}.` : `Shared as ${share.name}.`,
    warning && snapshot.service === 'off' ? undefined : sharingServiceText(snapshot.service),
    warning,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <span
      className="network-shared-mark"
      role="img"
      aria-label="Shared"
      aria-description={description}
      title={description}
    >
      <Icon name="network" size={11} />
    </span>
  );
}

function ShareDetails({
  share,
  snapshot,
  folderPath,
}: {
  share: NetworkShare;
  snapshot: NetworkSharingSnapshot;
  folderPath: string;
}) {
  const warning = guestWarning(share, snapshot.service, snapshot.guestAccess);
  const addresses = sharingAddresses(share, snapshot.host, snapshot.ipv4, snapshot.interfaces);
  const windowsProblem = windowsSharingAddressProblem(share);
  const permissionPath = share.accessPath ?? folderPath;
  return (
    <>
      {warning && <p className="network-sharing-warning">{warning}</p>}
      {share.inside && <p>Inside the shared folder {share.name}</p>}
      {warning && permissionPath !== folderPath && (
        <>
          <p className="muted">Guest permissions refer to the folder shown below.</p>
          <PathField path={permissionPath} label="Copy permissions folder path" />
        </>
      )}
      <div>
        <dl className="network-sharing-details">
          <dt>Share name</dt>
          <dd>{share.name}</dd>
          <dt>Who can connect</dt>
          <dd>
            {share.guests && snapshot.guestAccess !== 'off'
              ? 'Registered users and guests'
              : 'Registered users only'}
          </dd>
          <dt>Access</dt>
          <dd>{share.readOnly ? 'Read-only' : 'Read and write, subject to folder permissions'}</dd>
        </dl>
      </div>
      {(!warning || snapshot.service !== 'off') && <p>{sharingServiceText(snapshot.service)}</p>}
      {share.guests && snapshot.guestAccess === 'off' && (
        <p>Guest access is enabled for this share but disabled for this Mac.</p>
      )}
      {windowsProblem && <p className="muted">{windowsProblem}</p>}
      {snapshot.network === 'offline' && (
        <p>
          This Mac is not on a network. Connect it to the same network as the other computer to use
          these addresses.
        </p>
      )}
      {addresses.length ? (
        <ul className="network-sharing-addresses">
          {addresses.map(({ system, address, label }) => (
            <li key={address}>
              <span>
                {system}
                {label ? ' (' + label + ')' : ''}
              </span>
              <span className="network-sharing-address">
                <span>{address}</span>
                <CopyButton copy={{ text: address }} label={`Copy ${system} address ${address}`} />
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Viewer couldn't find a network address for this Mac.</p>
      )}
    </>
  );
}

export function NetworkSharingSection({ path }: { path: string }) {
  const { snapshot, folder, checking, refresh } = useFreshSharingFolder(path);
  const shares =
    networkSharingEnabled() && snapshot.status === 'ready' ? (folder?.shares ?? []) : [];
  if (!networkSharingEnabled()) return null;
  if (!checking && snapshot.status === 'ready' && folder?.status === 'ready' && !shares.length)
    return null;
  return (
    <section className="network-sharing-section" aria-label="Network sharing">
      <h3>Network sharing</h3>
      {checking ? (
        <p role="status">Checking network sharing…</p>
      ) : snapshot.status !== 'ready' || folder?.status !== 'ready' ? (
        <p>Viewer couldn't check whether this folder is shared.</p>
      ) : null}
      {shares.map((share) => (
        <ShareDetails key={share.name} share={share} snapshot={snapshot} folderPath={path} />
      ))}
      <Button variant="secondary" onClick={refresh}>
        Refresh Sharing
      </Button>
    </section>
  );
}

export function NetworkSharingDialog({ path, onClose }: { path: string; onClose(): void }) {
  const { snapshot, folder, checking, refresh } = useFreshSharingFolder(path);
  const [error, setError] = useState('');
  const shares = snapshot.status === 'ready' ? (folder?.shares ?? []) : [];
  return (
    <Dialog title="Network Sharing" onClose={onClose} className="network-sharing-dialog">
      <div className="network-sharing-body">
        <p>
          Use macOS File Sharing to let another computer open this folder. Viewer opens System
          Settings; you choose whether to share it there.
        </p>
        <PathField path={path} label="Copy folder path" />
        <div role="status" aria-live="polite">
          {checking ? (
            <p>Checking network sharing…</p>
          ) : snapshot.status === 'ready' && folder?.status === 'ready' ? (
            shares.length ? (
              <>
                <p>
                  {shares.every((share) => share.inside)
                    ? 'This folder is inside a shared folder.'
                    : 'This folder is shared.'}
                </p>
                {shares.map((share) => (
                  <ShareDetails
                    key={share.name}
                    share={share}
                    snapshot={snapshot}
                    folderPath={path}
                  />
                ))}
              </>
            ) : (
              <p>This folder is not shared.</p>
            )
          ) : (
            <p>Viewer couldn't check whether this folder is shared.</p>
          )}
        </div>
        <ol>
          <li>
            In System Settings, open General, then Sharing. Turn File Sharing on and open its
            information button.
          </li>
          <li>
            Under Shared Folders, click + and choose this folder. To stop sharing, select it there
            and click the remove button.
          </li>
          <li>
            Choose who can connect and whether they can read or write. On macOS 13 to 15,
            Control-click the folder under Shared Folders, choose Advanced Options, and clear “Allow
            guest users” unless you mean to share with everyone on the network. The location may
            differ on other macOS versions.
          </li>
        </ol>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
      <footer>
        <Button variant="secondary" onClick={refresh}>
          Refresh
        </Button>
        <Button variant="quiet" onClick={onClose}>
          Done
        </Button>
        <Button
          variant="primary"
          data-autofocus
          onClick={() => {
            setError('');
            void window.viewer
              .networkSharing({ kind: 'settings', path })
              .catch((cause: unknown) => setError(errorMessage(cause)));
          }}
        >
          Open File Sharing Settings
        </Button>
      </footer>
    </Dialog>
  );
}

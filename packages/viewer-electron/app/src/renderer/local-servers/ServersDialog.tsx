import { tr } from '@/domain/language/text';
import { useEffect, useSyncExternalStore } from 'react';
import { Dialog } from '@/renderer/ui/primitives';
import { PathLabel } from '@/renderer/ui/PathLabel';
import { report } from '@/renderer/state/store';
import type { WorkspaceController } from '@/renderer/workspace/context';
import { connectLocalServers, localServerSessions } from './runtime';

export function ServersDialog({
  workspace,
  onClose,
}: {
  workspace: WorkspaceController;
  onClose(): void;
}) {
  const sessions = localServerSessions();
  useSyncExternalStore(sessions.subscribeAll, sessions.generation);
  useEffect(() => {
    connectLocalServers();
    void sessions.load().catch(report);
  }, [sessions]);
  const servers = sessions.all();
  return (
    <Dialog title={tr('Local Servers')} onClose={onClose} wide>
      <div className="dialog-copy">
        <p>
          {tr(
            'Servers keep running when their planes close. Stop one here or reopen its controls.',
          )}
        </p>
        {!servers.length && <p className="muted">{tr('No local servers in this window.')}</p>}
      </div>
      {servers.length > 0 && (
        <div className="server-list">
          {servers.map((server) => (
            <div className="server-list-row" key={server.id}>
              <div>
                <strong>
                  <PathLabel path={server.root} />
                </strong>
                <span className="muted">
                  {server.state === 'running' ? server.url : tr('Stopped')}
                </span>
              </div>
              <button
                onClick={() => {
                  workspace.openServer(server.paneID);
                  onClose();
                }}
              >
                {tr('Show Plane')}
              </button>
              <button
                disabled={server.state !== 'running'}
                onClick={() => void sessions.action(server.paneID, 'stop').catch(report)}
              >
                {tr('Stop')}
              </button>
            </div>
          ))}
        </div>
      )}
    </Dialog>
  );
}

import { tr, trMessage } from '@/domain/language/text';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { TerminalStart } from '@/domain/automation/actions';
import type { TerminalPane } from '@/domain/contracts';
import { errorText } from '@/renderer/ui/error-text';
import type { RemoteConnectionSnapshot } from '@/domain/remote/contracts';
import { displayLocation } from '@/domain/remote/location';
import { serverTerminalEnded } from '@/domain/remote/terminal';
import { closeTerminal } from '@/renderer/terminals/sessions';
import { Button, Empty, Loading, PathField } from '@/renderer/ui/primitives';
import {
  serverStartFailure,
  serverTerminalRequest,
  serverTerminalStarted,
  startServerTerminal,
} from './server-terminals';
import { serverOf, serverRequest, serversSnapshot, serverUsable, useServers } from './servers';
import '@/renderer/terminals/stopped-terminal.css';
import './server-terminal.css';

const LazyTerminalPlane = lazy(() =>
  import('@/renderer/terminals/TerminalPlane').then((module) => ({
    default: module.TerminalPlane,
  })),
);

/** Connects first when the server is not connected: the click is what lets it ask for a password. */
async function connected(location: string): Promise<RemoteConnectionSnapshot> {
  const before = serverOf(location, serversSnapshot().connections);
  if (!before) throw new Error(tr('This server is no longer saved. Add it again in Settings.'));
  if (serverUsable(before.state)) return before;
  const reply = await serverRequest({ type: 'connect', id: before.connection.id });
  const after = serverOf(location, reply.connections);
  if (!after || !serverUsable(after.state)) throw new Error(serverStartFailure(after ?? before));
  return after;
}

/**
 * A terminal plane on a server. Its shell starts only when the person asked for it in this window;
 * a plane a workspace reopened shows a Start panel naming the server and the folder, and connects
 * nothing until its one button is chosen. A shell whose connection ended offers to connect again.
 */
export function ServerTerminal({ pane }: { pane: TerminalPane }) {
  const servers = useServers();
  const snapshot = serverOf(pane.path, servers.connections);
  const name = snapshot?.connection.name ?? 'the server';
  const [running, setRunning] = useState(() => serverTerminalStarted(pane.id));
  // a new shell in the same plane mounts a new terminal
  const [generation, setGeneration] = useState(0);
  const [ended, setEnded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const working = useRef(false);
  useEffect(
    () =>
      window.viewer.onEvent((event) => {
        if (
          event.type === 'terminal' &&
          event.event.id === pane.id &&
          event.event.type === 'error' &&
          event.event.message === serverTerminalEnded(name)
        )
          setEnded(true);
      }),
    [pane.id, name],
  );
  const begin = async (again: boolean) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setProblem('');
    try {
      await connected(pane.path);
      startServerTerminal(pane.id);
      if (again) {
        closeTerminal(pane.id);
        setEnded(false);
        setGeneration((value) => value + 1);
      }
      setRunning(true);
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  const where = snapshot ? displayLocation(pane.path, snapshot.connection) : pane.path;
  const failure = problem && (
    <p className="server-state-problem" role="alert">
      {trMessage(problem)}
    </p>
  );
  if (!running) {
    return (
      <section
        className="stopped-terminal"
        aria-label={tr('Terminal not started')}
        aria-busy={busy}
      >
        <Empty
          icon="terminal"
          title={tr('Terminal on {name}', { name })}
          detail={tr(
            'Its shell starts in this folder on the server when you choose Start Terminal.',
          )}
        >
          <PathField path={where} label={tr('Copy server path')} />
          <div className="empty-actions">
            <Button variant="primary" disabled={busy} onClick={() => void begin(false)}>
              {tr('Start Terminal')}
            </Button>
          </div>
          {failure}
        </Empty>
      </section>
    );
  }
  const start = (request: TerminalStart) =>
    window.viewer.remoteTerminal(serverTerminalRequest(pane, request));
  return (
    <div className="server-terminal">
      <Suspense fallback={<Loading label={tr('Opening terminal…')} />}>
        <LazyTerminalPlane key={generation} pane={pane} start={start} />
      </Suspense>
      {ended && (
        <div className="server-terminal-ended" aria-busy={busy}>
          <Button variant="secondary" disabled={busy} onClick={() => void begin(true)}>
            {tr('Connect to {name}', { name })}
          </Button>
          {failure}
        </div>
      )}
    </div>
  );
}

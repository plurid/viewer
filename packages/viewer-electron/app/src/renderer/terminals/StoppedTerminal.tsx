import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useRef, useState } from 'react';
import type { TerminalPane } from '@/domain/contracts';
import type {
  DeclaredStartPresentation,
  DeclaredStartReference,
} from '@/domain/terminals/declared-starts';
import { errorText } from '@/renderer/ui/error-text';
import { activeWorkspace, useViewer } from '@/renderer/state/core';
import { updatePane } from '@/renderer/state/panes';
import { useWorkspace } from '@/renderer/workspace/context';
import { Button, Empty, PathField } from '@/renderer/ui/primitives';
import { DeclaredCommandList } from './DeclaredCommandList';
import { startDeclaredTerminal } from './declared-start-session';
import { allowTerminalStart, definitionRunReason, useTerminalAuthority } from './start-authority';
import './definition-commands.css';
import './stopped-terminal.css';

type Remembered = DeclaredStartPresentation | { kind: 'checking' } | undefined;

/** A long line keeps its start in the button; the whole line stands above it. */
function buttonLine(line: string): string {
  const characters = Array.from(line);
  return characters.length > 80 ? characters.slice(0, 77).join('') + '…' : line;
}

/**
 * A STOPPED TERMINAL: a plain terminal plane a workspace reopened, which starts nothing by itself.
 * Start Terminal opens its shell. Under it stand the commands its folder declares; choosing one
 * starts the shell with that line after a one-time approval, and the plane remembers which entry
 * it was. A plane that remembers one offers it first, as Run, beside Shell only.
 */
export function StoppedTerminal({ pane, scope }: { pane: TerminalPane; scope: string }) {
  const controller = useWorkspace();
  const workspaceID = useViewer((state) => activeWorkspace(state).id);
  useTerminalAuthority();
  const reason = definitionRunReason([pane.id]);
  const busy = useRef(false);
  const [starting, setStarting] = useState(false);
  const [failure, setFailure] = useState('');
  const [remembered, setRemembered] = useState<Remembered>(
    pane.declared ? { kind: 'checking' } : undefined,
  );
  const request = () => ({
    id: pane.id,
    workspaceID,
    rootID: controller.rootID(pane.id) || pane.id,
    cwd: pane.path,
    profileID: pane.profileID,
    cols: 80,
    rows: 24,
  });
  const source = pane.declared?.source;
  const name = pane.declared?.name;
  useEffect(() => {
    if (!source || !name || reason) {
      setRemembered(undefined);
      return;
    }
    let current = true;
    setRemembered({ kind: 'checking' });
    void (async () => {
      // a plane opened a moment ago reaches the desktop's saved state before it is asked about
      const { flushState } = await import('@/renderer/state/persistence');
      await flushState();
      return window.viewer.terminalDeclaredCommand(request(), { source, name });
    })().then(
      (value) => {
        if (current) setRemembered(value);
      },
      () => {
        if (current) setRemembered({ kind: 'unavailable' });
      },
    );
    return () => {
      current = false;
    };
    // The entry is read again when the plane, its folder, its profile or its entry changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane.id, pane.path, pane.profileID, workspaceID, source, name, reason]);

  const shell = () => allowTerminalStart(pane.id, scope);
  const run = async (reference: DeclaredStartReference) => {
    if (busy.current) return;
    busy.current = true;
    setStarting(true);
    setFailure('');
    try {
      const outcome = await startDeclaredTerminal(request(), reference);
      if (outcome.kind === 'failed') setFailure(outcome.message);
      else if (outcome.kind !== 'declined') {
        updatePane(pane.id, { declared: reference });
        allowTerminalStart(pane.id, scope);
      }
    } catch (error) {
      setFailure(errorText(error));
    } finally {
      busy.current = false;
      setStarting(false);
    }
  };

  const offered = remembered?.kind === 'available' ? remembered : undefined;
  return (
    <section className="stopped-terminal" aria-label={tr('Stopped terminal')} aria-busy={starting}>
      <Empty icon="terminal" title={tr('Terminal ready')}>
        <PathField path={pane.path} />
        {offered ? (
          <>
            <code className="definition-command-line">{offered.line}</code>
            <p className="muted">
              {tr('Declared in {file}', { file: offered.file })}
              {offered.approved ? '' : tr('. Viewer asks before running it here.')}
            </p>
          </>
        ) : null}
        {remembered?.kind === 'checking' ? <p role="status">{tr('Reading its command…')}</p> : null}
        {remembered?.kind === 'unavailable' ? (
          <p role="status">
            {tr('The command this terminal ran is no longer declared in its folder.')}
          </p>
        ) : null}
        {reason && pane.declared ? (
          <p role="status">
            {tr('Its declared command waits while an agent works in this window.')}
          </p>
        ) : null}
        {failure ? (
          <p className="definition-command-error" role="alert">
            {trMessage(failure)}
          </p>
        ) : null}
        {remembered?.kind === 'checking' ? null : (
          <div className="empty-actions">
            {offered && pane.declared ? (
              <>
                <Button
                  variant="primary"
                  className="definition-run-command"
                  disabled={starting}
                  onClick={() => void run(pane.declared!)}
                >
                  <span>{tr('Run {buttonLine}', { buttonLine: buttonLine(offered.line) })}</span>
                </Button>
                <Button variant="secondary" disabled={starting} onClick={shell}>
                  {tr('Shell only')}
                </Button>
              </>
            ) : (
              <Button variant="primary" disabled={starting} onClick={shell}>
                {tr('Start Terminal')}
              </Button>
            )}
          </div>
        )}
        {/* the rows arrive after the button and under it, so their arrival moves nothing above */}
        {!offered && !reason && remembered?.kind !== 'checking' ? (
          <DeclaredCommandList
            directory={pane.path}
            disabled={starting}
            onPick={(_line, command) => void run({ source: command.source, name: command.name })}
          />
        ) : null}
      </Empty>
    </section>
  );
}

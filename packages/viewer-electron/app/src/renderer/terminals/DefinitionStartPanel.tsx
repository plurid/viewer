import { tr, trMessage } from '@/domain/language/text';
import { useId, useRef, useState } from 'react';
import { errorText } from '@/renderer/ui/error-text';
import { Button, Empty, PathField } from '@/renderer/ui/primitives';
import './definition-commands.css';

type PanelState = 'available' | 'changed' | 'unavailable' | 'folder-unavailable' | 'checking';

interface DefinitionStartPanelProps {
  plane: number;
  command?: string;
  cwd: string;
  disabledReason?: string;
  pending?: boolean;
  failure?: string;
  state?: PanelState;
  onReset?(): void;
  onRun(): void | Promise<unknown>;
  onShellOnly(): void | Promise<unknown>;
}

export function DefinitionStartPanel({
  plane,
  command,
  cwd,
  disabledReason,
  pending = false,
  failure,
  state = command ? 'available' : 'unavailable',
  onReset,
  onRun,
  onShellOnly,
}: DefinitionStartPanelProps) {
  const reasonID = useId();
  const commandID = useId();
  const folderID = useId();
  const busy = useRef(false);
  const [starting, setStarting] = useState(false);
  const [actionFailure, setFailure] = useState('');
  const characters = Array.from(command ?? '');
  const runLabel = characters.length > 80 ? characters.slice(0, 77).join('') + '…' : command;
  async function start(action: () => void | Promise<unknown>): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    setStarting(true);
    setFailure('');
    try {
      await action();
    } catch (error) {
      setFailure(errorText(error));
    } finally {
      busy.current = false;
      setStarting(false);
    }
  }
  return (
    <section
      className="definition-start-panel"
      aria-label={tr('Command terminal {value}: {value2}', {
        value: plane + 1,
        value2:
          runLabel || (state === 'changed' ? tr('Terminal changed') : tr('No command to run')),
      })}
      aria-describedby={[command ? commandID : '', folderID].filter(Boolean).join(' ')}
      aria-busy={starting || pending}
    >
      <Empty
        icon="terminal"
        title={
          state === 'changed'
            ? tr('Terminal changed')
            : state === 'folder-unavailable'
              ? tr('Terminal folder unavailable')
              : state === 'checking'
                ? tr('Checking definition…')
                : command
                  ? tr('Command not started')
                  : tr('No command to run')
        }
      >
        {state === 'changed' ? (
          <p role="status">{tr('This terminal changed in the definition.')}</p>
        ) : null}
        {command ? (
          <code id={commandID} className="definition-command-line">
            {command}
          </code>
        ) : null}
        <div id={folderID}>
          <PathField path={cwd} />
        </div>
        {disabledReason ? (
          <p id={reasonID} role="status">
            {trMessage(disabledReason)}
          </p>
        ) : null}
        {failure || actionFailure ? (
          <p className="definition-command-error" role="alert">
            {trMessage(failure) || trMessage(actionFailure)}
          </p>
        ) : null}
        <div className="empty-actions">
          {state === 'changed' ? (
            <Button
              variant="secondary"
              disabled={starting || pending || Boolean(disabledReason)}
              onClick={onReset}
            >
              {tr('Reset to Definition…')}
            </Button>
          ) : (
            <Button
              variant="primary"
              className="definition-run-command"
              disabled={!command || Boolean(disabledReason) || starting || pending}
              aria-describedby={[command ? commandID : '', disabledReason ? reasonID : '']
                .filter(Boolean)
                .join(' ')}
              onClick={() => {
                void start(onRun);
              }}
            >
              <span>{command ? tr('Run {runLabel}', { runLabel }) : tr('Run')}</span>
            </Button>
          )}
          <Button
            variant="secondary"
            disabled={starting || pending}
            onClick={() => {
              void start(onShellOnly);
            }}
          >
            {tr('Shell only')}
          </Button>
        </div>
      </Empty>
    </section>
  );
}

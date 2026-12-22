import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { manualCommandLimit } from '@/domain/automation/receipts';
import type { CommandContext } from '@/renderer/commands/registry';
import { useWorkspace } from '@/renderer/workspace/context';
import { CopyButton, IconButton, PathField } from '@/renderer/ui/primitives';
import { report, useViewer } from '@/renderer/state/store';
import {
  captureCommandTarget,
  editQuickCommand,
  hideQuickCommand,
  quickCommandSnapshot,
  runQuickCommand,
  showQuickCommand,
  subscribeQuickCommand,
} from './quick-command';
import './run-command.css';
import { DeclaredCommandList } from './DeclaredCommandList';
import { processOutcome } from '@/renderer/ui/status-labels';

export function QuickCommand({
  context,
  initialQuery,
  onBack,
  onClose,
}: {
  context: CommandContext;
  initialQuery: string;
  onBack(): void;
  onClose(): void;
}) {
  const workspace = useWorkspace();
  const [target] = useState(() => captureCommandTarget(context, workspace));
  const input = useRef<HTMLTextAreaElement>(null);
  const current = useSyncExternalStore(subscribeQuickCommand, quickCommandSnapshot);
  const profile = useViewer((state) => {
    const terminals = state.settings.settings.terminals;
    return terminals.profiles.find((profile) => profile.id === terminals.profileID)?.name;
  });
  useEffect(() => {
    showQuickCommand(target, initialQuery);
    input.current?.focus();
    return hideQuickCommand;
  }, [target, initialQuery]);
  const { task, pending, error } = current;
  const busy = pending || task?.status === 'running';
  const directory = (current.target ?? target).directory;
  return (
    <form
      className="quick-command"
      onSubmit={(event) => {
        event.preventDefault();
        void runQuickCommand();
      }}
    >
      <div className="quick-command-context">
        <IconButton icon="left" label={tr('Back to commands')} onClick={onBack} />
        <PathField path={directory} />
        <span className="muted">{profile}</span>
      </div>
      <textarea
        ref={input}
        data-autofocus
        aria-label={tr('Shell command')}
        placeholder={tr('Enter a shell command…')}
        value={current.draft}
        onChange={(event) => editQuickCommand(event.target.value)}
        rows={2}
        maxLength={manualCommandLimit}
        spellCheck={false}
        readOnly={busy}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) void runQuickCommand();
          } else if (event.key === 'Backspace' && !current.draft && !busy) {
            event.preventDefault();
            onBack();
          }
        }}
      />
      <div className="quick-command-actions">
        <span className="muted">{tr('↩ to run · ⇧↩ for a new line')}</span>
        {task?.status === 'running' ? (
          <button
            type="button"
            onClick={() => void window.viewer.executionCancel(task.id).catch(report)}
          >
            {tr('Stop')}
          </button>
        ) : (
          <button type="submit" disabled={busy || !current.draft.trim()}>
            {pending ? tr('Starting…') : tr('Run')}
          </button>
        )}
      </div>
      {!current.draft && !busy && (
        <DeclaredCommandList
          directory={directory}
          onPick={(line) => {
            editQuickCommand(line);
            input.current?.focus();
          }}
        />
      )}
      <p className="quick-command-note muted">{tr('Use a terminal for interactive programs.')}</p>
      {error && (
        <p role="alert" className="error">
          {trMessage(error)}
        </p>
      )}
      {task && (
        <section className="quick-command-output" aria-label={tr('Command output')}>
          <div className="quick-command-actions">
            <span role="status">{processOutcome(task)}</span>
            <div>
              {!!task.output && (
                <CopyButton
                  appearance="text"
                  label={tr('Copy Output')}
                  copy={{ text: task.output }}
                />
              )}
              <button
                type="button"
                onClick={() => {
                  onClose();
                  workspace.openReceipt(task.id, task.directory);
                }}
              >
                {tr('Open Receipt')}
              </button>
            </div>
          </div>
          {task.directory && task.directory !== directory && <PathField path={task.directory} />}
          {task.error && (
            <p role="alert" className="error">
              {trMessage(task.error)}
            </p>
          )}
          {task.truncated && <p className="muted">{tr('Showing the last 256 KiB of output.')}</p>}
          <pre tabIndex={0}>
            {task.output ||
              (task.status === 'running' ? tr('Waiting for output…') : tr('No output.'))}
          </pre>
        </section>
      )}
    </form>
  );
}

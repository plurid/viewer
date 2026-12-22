/* Existing Viewer command prompt: captured folder, explicit Run, background output. */
import { tr, trMessage } from '@/domain/language/text';
import { useRef, useState } from 'react';
import { manualCommandLimit } from '@/domain/automation/receipts';
import type { CapturedTarget } from '@/domain/automation/actions';
import { errorText } from '@/renderer/ui/error-text';
import { Dialog, PathField } from '@/renderer/ui/primitives';
import { attachCommandReceipt } from '@/renderer/tasks/state';
import { report } from '@/renderer/state/store';
import './run-command.css';
import { DeclaredCommandList } from './DeclaredCommandList';

// Per-window memory only: shell commands can contain credentials.
let recentCommands: string[] = [];
export function RunCommandDialog({ target, onClose }: { target: CapturedTarget; onClose(): void }) {
  const [script, setScript] = useState('');
  const [recent, setRecent] = useState(recentCommands);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const submit = async () => {
    if (pending.current || !script.trim()) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      if (saving)
        await window.viewer.commandDraft({ script, name: name.trim() || tr('Run command') });
      else {
        const receiptID = await window.viewer.runCommand(script, target);
        try {
          attachCommandReceipt(target, {
            id: receiptID,
            title: script.trim().split('\n')[0]!.slice(0, 100),
            directory: target.directory,
          });
        } catch (value) {
          report(
            new Error(
              tr(
                'The command started and is in Command History, but Viewer couldn’t link it to the task: {errorMessage}',
                { errorMessage: errorText(value) },
              ),
            ),
          );
        }
        recentCommands = [script, ...recentCommands.filter((value) => value !== script)].slice(
          0,
          20,
        );
      }
      onClose();
    } catch (error) {
      setError(errorText(error));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={saving ? tr('Save Command as Action') : tr('Run Command')}
      className="run-command-dialog"
      onClose={() => {
        if (!pending.current) onClose();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        aria-busy={busy}
      >
        <PathField className="run-command-folder" path={target.directory} />
        {saving && (
          <label className="field-label">
            {tr('Name')}
            <input
              aria-label={tr('Action name')}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={100}
            />
          </label>
        )}
        <label className="field-label">
          {tr('Command')}
          <textarea
            ref={input}
            data-autofocus
            rows={4}
            maxLength={manualCommandLimit}
            spellCheck={false}
            disabled={busy}
            value={script}
            onChange={(event) => {
              setScript(event.target.value);
              setError('');
            }}
            onKeyDown={(event) => {
              if (
                !event.nativeEvent.isComposing &&
                event.key === 'Enter' &&
                (event.metaKey || event.ctrlKey)
              ) {
                event.preventDefault();
                void submit();
              }
            }}
          />
        </label>
        <p className="muted">
          {saving
            ? tr('Review and add this command in Settings.')
            : tr(
                'Shell syntax works. Commands and their output are kept in Command History. Use a terminal for interactive programs.',
              )}
        </p>
        {!saving && (
          <DeclaredCommandList
            directory={target.directory}
            disabled={busy}
            onPick={(line) => {
              setScript(line);
              setError('');
              input.current?.focus();
            }}
          />
        )}
        {!!recent.length && !saving && (
          <section className="run-command-recent" aria-label={tr('Recent commands')}>
            <div>
              <strong>{tr('Recent')}</strong>
              <button
                type="button"
                onClick={() => {
                  recentCommands = [];
                  setRecent([]);
                }}
              >
                {tr('Clear')}
              </button>
            </div>
            {recent.map((value) => (
              <button type="button" key={value} onClick={() => setScript(value)}>
                <code>{value}</code>
              </button>
            ))}
          </section>
        )}
        {error && (
          <p role="alert" className="error">
            {trMessage(error)}
          </p>
        )}
        <footer>
          <button
            type="button"
            disabled={busy || !script.trim()}
            onClick={() => setSaving(!saving)}
          >
            {saving ? tr('Back') : tr('Save as Action…')}
          </button>
          <span className="toolbar-spacer" />
          <button type="button" disabled={busy} onClick={onClose}>
            {tr('Cancel')}
          </button>
          <button type="submit" className="primary" disabled={busy || !script.trim()}>
            {busy ? tr('Starting…') : saving ? tr('Review in Settings') : tr('Run')}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

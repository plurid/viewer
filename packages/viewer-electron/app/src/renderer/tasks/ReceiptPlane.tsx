import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import type { ReceiptPane as Record } from '@/domain/contracts';
import type { CommandReceipt } from '@/domain/automation/receipts';
import { receiptMarkdown } from '@/domain/automation/receipts';
import { processOutcome } from '@/renderer/ui/status-labels';
import { errorText } from '@/renderer/ui/error-text';
import { CopyButton, Failure, Loading, PathField } from '@/renderer/ui/primitives';
import { fullDate } from '@/renderer/ui/dates';
import './tasks.css';
export function receiptOutcome(receipt: Pick<CommandReceipt, 'status' | 'exitCode'>): string {
  return processOutcome(receipt);
}
export default function ReceiptPlane({ pane, active }: { pane: Record; active: boolean }) {
  const [receipt, setReceipt] = useState<CommandReceipt>(),
    [error, setError] = useState(''),
    [attempt, setAttempt] = useState(0),
    [reviewing, setReviewing] = useState(false),
    [moved, setMoved] = useState('');
  useEffect(() => {
    if (!active) return;
    let version = 0;
    const read = () => {
      const current = ++version;
      return window.viewer
        .receipts({ kind: 'read', id: pane.receiptID })
        .then((reply) => {
          if (version === current && reply.kind === 'receipt') {
            setMoved('');
            setReceipt(reply.receipt);
            setError('');
          }
        })
        .catch((value) => {
          if (version === current) {
            setReceipt(undefined);
            setError(errorText(value));
          }
        });
    };
    void read();
    const stop = window.viewer.onEvent((event) => {
      if (event.type === 'receipt-changed' && event.id === pane.receiptID) void read();
    });
    return () => {
      version++;
      stop();
    };
  }, [active, pane.receiptID, attempt]);
  const exportReceipt = async () => {
    if (!receipt) return;
    const id = crypto.randomUUID();
    const text = receiptMarkdown(receipt);
    try {
      await window.viewer.textSaveAs(text, tr('Command receipt.md'), id);
    } catch (value) {
      setError(errorText(value));
    } finally {
      await window.viewer.textEditEnd(id);
    }
  };
  const trashReceipt = async (id: string) => {
    if (reviewing) return;
    setReviewing(true);
    setError('');
    try {
      const reply = await window.viewer.receipts({ kind: 'trash', id });
      if (reply.kind === 'trash' && reply.moved) setMoved(id);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setReviewing(false);
    }
  };
  if (moved === pane.receiptID)
    return (
      <p className="settings-note" role="status">
        {tr('Receipt moved to the Trash.')}
      </p>
    );
  if (!receipt || receipt.id !== pane.receiptID)
    return error ? (
      <Failure
        title={tr('Can’t read this command receipt')}
        detail={error}
        onRetry={() => setAttempt((value) => value + 1)}
      />
    ) : (
      <Loading label={tr('Reading command receipt…')} />
    );
  return (
    <article className="receipt-plane">
      <header>
        <strong>{receiptOutcome(receipt)}</strong>
        <span className="muted">
          {fullDate(receipt.started)}
          {receipt.ended !== undefined
            ? ' · ' + ((receipt.ended - receipt.started) / 1000).toFixed(1) + 's'
            : ''}
        </span>
        <span className="toolbar-spacer" />
        {receipt.status === 'running' && (
          <button
            onClick={() =>
              void window.viewer
                .executionCancel(receipt.id)
                .catch((value) => setError(errorText(value)))
            }
          >
            {tr('Stop')}
          </button>
        )}
        <CopyButton
          appearance="text"
          label={tr('Copy Output')}
          copy={{ text: receipt.output }}
          onError={(value) => setError(errorText(value))}
        />
        <button onClick={() => void exportReceipt()}>{tr('Export Markdown…')}</button>
        {receipt.status !== 'running' && (
          <button disabled={reviewing} onClick={() => void trashReceipt(receipt.id)}>
            {tr('Move to Trash…')}
          </button>
        )}
      </header>
      <div className="receipt-scroll">
        {error && (
          <p className="error" role="alert">
            {trMessage(error)}
          </p>
        )}
        {receipt.error && <p className="inline-warning">{trMessage(receipt.error)}</p>}
        <dl>
          <dt>{tr('Folder')}</dt>
          <dd>
            <PathField path={receipt.directory} onError={(value) => setError(errorText(value))} />
          </dd>
        </dl>
        <h2>{tr('Command')}</h2>
        <pre>{receipt.command}</pre>
        <h2>{tr('Output')}</h2>
        {receipt.truncated && <p className="inline-warning">{tr('Showing the last 256 KiB.')}</p>}
        <pre className="receipt-output">{receipt.output || tr('No output was recorded.')}</pre>
      </div>
    </article>
  );
}

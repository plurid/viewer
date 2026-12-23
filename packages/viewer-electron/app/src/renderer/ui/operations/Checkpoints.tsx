import { tr, trMessage } from '@/domain/language/text';
import { useRef, useState } from 'react';
import type { CheckpointRecord } from '@/domain/operations/change-plan';
import { formatBytes } from '@/domain/files/entries';
import { setOperationsOpen } from '@/renderer/state/store';
import { fullDate } from '@/renderer/ui/dates';
import { errorText } from '@/renderer/ui/error-text';
import { Dialog, Loading } from '@/renderer/ui/primitives';
import { useWindowEvent } from '@/renderer/app/window-events';
export function CheckpointControls() {
  const [open, setOpen] = useState(false);
  const [records, setRecords] = useState<CheckpointRecord[]>();
  const [usage, setUsage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const revision = useRef(0);
  const refresh = async (failure = '') => {
    const current = ++revision.current;
    try {
      const reply = await window.viewer.checkpoints({ kind: 'list' });
      if (current !== revision.current) return;
      if (!reply || !('records' in reply)) throw new Error(tr('Couldn’t load the checkpoints.'));
      setRecords(reply.records);
      setUsage(
        tr('{used} of {total}', {
          used: formatBytes(reply.usedBytes),
          total: formatBytes(reply.budgetBytes),
        }),
      );
      setError(failure);
    } catch (reason) {
      if (current !== revision.current) return;
      setRecords(undefined);
      setUsage('');
      setError([failure, errorText(reason)].filter(Boolean).join(' '));
    }
  };
  useWindowEvent('viewer:checkpoints', () => {
    if (busy) return;
    setOpen(true);
    setRecords(undefined);
    setUsage('');
    setError('');
    void refresh();
  });
  if (!open) return null;
  return (
    <Dialog title={tr('Content Checkpoints')} onClose={() => !busy && setOpen(false)}>
      <div className="dialog-body project-controls">
        <p className="muted">
          {usage && tr('{usage} used · ', { usage })}
          {tr('Keeps contents and permissions, not Finder tags or ACLs.')}
        </p>
        {!records ? (
          error ? (
            <button
              disabled={busy}
              onClick={() => {
                setError('');
                void refresh();
              }}
            >
              {tr('Try Again')}
            </button>
          ) : (
            <Loading />
          )
        ) : records.length === 0 ? (
          <p>
            {tr(
              'No checkpoints. Choose Keep a copy of the originals when you review a batch change.',
            )}
          </p>
        ) : (
          records.map((record) => (
            <div className="project-control-row checkpoint-record" key={record.id}>
              <div>
                <strong>{record.title}</strong>
                <p className="muted">
                  {fullDate(record.created)} · {formatBytes(record.bytes)}
                </p>
                {record.status !== 'ready' && (
                  <small className="muted">
                    {record.roots.length
                      ? tr(
                          'Removal was interrupted. This copy can’t be restored. Try removing it again.',
                        )
                      : tr('This copy was not finished, so it can’t be restored. Remove it.')}
                  </small>
                )}
              </div>
              <button
                disabled={busy || record.status !== 'ready'}
                onClick={() => {
                  setBusy(true);
                  setError('');
                  void window.viewer
                    .chooseFolder()
                    .then(async (destination) => {
                      if (!destination) return;
                      await window.viewer.checkpoints({
                        kind: 'restore',
                        id: record.id,
                        destination,
                      });
                      setOperationsOpen(true);
                      setOpen(false);
                    })
                    .catch((error: Error) => setError(error.message))
                    .finally(() => setBusy(false));
                }}
              >
                {tr('Restore to Folder…')}
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  setError('');
                  void window.viewer
                    .checkpoints({ kind: 'remove', id: record.id })
                    .then(
                      () => refresh(),
                      (error) => refresh(errorText(error)),
                    )
                    .finally(() => setBusy(false));
                }}
              >
                {tr('Remove')}
              </button>
            </div>
          ))
        )}
        {error && (
          <p className="error" role="alert">
            {trMessage(error)}
          </p>
        )}
      </div>
      <footer>
        <button disabled={busy} onClick={() => setOpen(false)}>
          {tr('Done')}
        </button>
      </footer>
    </Dialog>
  );
}

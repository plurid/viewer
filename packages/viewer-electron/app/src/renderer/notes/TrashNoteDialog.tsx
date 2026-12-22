import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import type { NoteDocument, NoteSummary } from '@/domain/editing/notes';
import { errorText } from '@/renderer/ui/error-text';
import { Dialog, Loading } from '@/renderer/ui/primitives';
import { flushNotes } from './sessions';

export function TrashNoteDialog({
  note,
  onClose,
  onTrashed,
}: {
  note: NoteSummary;
  onClose(): void;
  onTrashed?(): void;
}) {
  const [current, setCurrent] = useState<NoteDocument>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let live = true;
    void flushNotes()
      .then(() => window.viewer.notes({ kind: 'read', id: note.id }))
      .then((reply) => {
        if (reply.kind === 'document' && live) setCurrent(reply.document);
      })
      .catch((error) => {
        if (live) setError(errorText(error));
      });
    return () => {
      live = false;
    };
  }, [note.id, refresh]);
  const trash = async () => {
    if (!current || busy) return;
    setBusy(true);
    setError('');
    try {
      const reply = await window.viewer.notes({
        kind: 'trash',
        id: current.id,
        revision: current.revision,
      });
      if (reply.kind !== 'trashed')
        throw new Error(tr('Viewer couldn’t move the note to the Trash. Try again.'));
      onTrashed?.();
      onClose();
    } catch (error) {
      setError(errorText(error));
      setCurrent(undefined);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={tr('Move to Trash?')}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="notes-library-body">
        <strong>{current?.title ?? note.title}</strong>
        <p>
          {note.kind === 'checklist'
            ? tr('This checklist and its open views close, and it moves to the Trash.')
            : tr('This note and its open views close, and it moves to the Trash.')}
        </p>
        {!current && !error && <Loading label={tr('Saving open drafts…')} />}
        {error && (
          <p role="alert" className="error">
            {trMessage(error)}{' '}
            <button
              disabled={busy}
              onClick={() => {
                setError('');
                setRefresh((value) => value + 1);
              }}
            >
              {tr('Review Latest')}
            </button>
          </p>
        )}
      </div>
      <footer>
        <button disabled={busy} data-autofocus onClick={onClose}>
          {tr('Cancel')}
        </button>
        <button className="danger" disabled={!current || busy} onClick={() => void trash()}>
          {busy ? tr('Moving…') : tr('Move to Trash')}
        </button>
      </footer>
    </Dialog>
  );
}

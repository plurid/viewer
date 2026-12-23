import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import type { NoteSummary } from '@/domain/editing/notes';
import { errorText } from '@/renderer/ui/error-text';
import type { WorkspaceController } from '@/renderer/workspace/context';
import { Dialog, Loading } from '@/renderer/ui/primitives';
import './notes.css';
import { flushNotes } from './sessions';
import { TrashNoteDialog } from './TrashNoteDialog';
import { IconButton } from '@/renderer/ui/primitives';
import { fullDate } from '@/renderer/ui/dates';

export function NotesDialog({
  workspace,
  onClose,
}: {
  workspace: WorkspaceController;
  onClose(): void;
}) {
  const [notes, setNotes] = useState<NoteSummary[]>(),
    [query, setQuery] = useState(''),
    [error, setError] = useState('');
  const [problems, setProblems] = useState<string[]>([]),
    [busy, setBusy] = useState(false),
    [trashing, setTrashing] = useState<NoteSummary>();
  useEffect(() => {
    let live = true;
    void flushNotes()
      .then(() => window.viewer.notes({ kind: 'list' }))
      .then((reply) => {
        if (live && reply.kind === 'list') {
          setNotes(reply.notes);
          setProblems(reply.problems);
        }
      })
      .catch((error) => {
        if (live) setError(errorText(error));
      });
    const stop = window.viewer.onEvent((event) => {
      if (event.type === 'note-trash-finished' && event.trashed)
        setNotes((notes) => notes?.filter((note) => note.id !== event.id));
    });
    return () => {
      live = false;
      stop();
    };
  }, []);
  const open = async (note: NoteSummary) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await workspace.openNote(note.id);
      onClose();
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  const filtered = notes?.filter(
    (note) =>
      !query.trim() ||
      `${note.title} ${note.kind}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  return (
    <Dialog title={tr('Notes')} onClose={onClose}>
      <div className="notes-library-body">
        <label className="field-label">
          {tr('Find note')}
          <input
            data-autofocus
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={tr('Search notes and checklists')}
          />
        </label>
        {error && (
          <p role="alert" className="error">
            {trMessage(error)}
          </p>
        )}
        {problems.map((problem) => (
          <p role="status" className="inline-warning" key={problem}>
            {trMessage(problem)}
          </p>
        ))}
        {!notes && !error && <Loading label={tr('Opening notes…')} />}
        {filtered?.length === 0 && (
          <p className="muted">
            {query
              ? tr('No matching notes.')
              : tr(
                  'Create one with New Note Plane or New Checklist Plane in Commands. Closing its plane keeps it here.',
                )}
          </p>
        )}
        <div className="notes-list">
          {filtered?.map((note) => (
            <div className="notes-library-row" key={note.id}>
              <button disabled={busy} onClick={() => void open(note)}>
                <strong>{note.title}</strong>
                <small>
                  {note.kind === 'checklist' ? tr('Checklist') : tr('Markdown note')} ·{' '}
                  {fullDate(note.updated)}
                </small>
              </button>
              <IconButton
                icon="trash"
                label={tr('Move {title} to Trash', { title: note.title })}
                disabled={busy}
                onClick={() => setTrashing(note)}
              />
            </div>
          ))}
        </div>
      </div>
      <footer>
        <button onClick={onClose}>{tr('Done')}</button>
      </footer>
      {trashing && (
        <TrashNoteDialog
          note={trashing}
          onClose={() => setTrashing(undefined)}
          onTrashed={() => setNotes((notes) => notes?.filter((note) => note.id !== trashing.id))}
        />
      )}
    </Dialog>
  );
}

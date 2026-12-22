import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import type { FileRelation, RelationshipsResult } from '@/domain/files/relationships';
import { sameSourceVersion } from '@/domain/files/inspection';
import { useWorkspace } from '@/renderer/workspace/context';
import { Dialog, Loading, PathField } from '@/renderer/ui/primitives';
import { PathLabel } from '@/renderer/ui/PathLabel';
import { Disclosure } from '@/renderer/ui/Disclosure';
import { RelationshipMap } from './RelationshipMap';
import { relationshipBasis as basis } from './relationship-labels';
import { errorText } from '@/renderer/ui/error-text';
import { useWindowEvent } from '@/renderer/app/window-events';
const filename = (path: string) => path.split('/').pop() ?? path;
export function RelationshipControls() {
  const workspace = useWorkspace();
  const [file, setFile] = useState<string>(),
    [origin, setOrigin] = useState<string>();
  const [result, setResult] = useState<RelationshipsResult>(),
    [content, setContent] = useState(false),
    [refresh, setRefresh] = useState(0);
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false),
    [page, setPage] = useState(0),
    [view, setView] = useState<'list' | 'map'>('list');
  const [target, setTarget] = useState(''),
    [note, setNote] = useState('');
  useWindowEvent('viewer:relationships', ({ paths, paneID }) => {
    if (!paths[0]) return;
    setFile(paths[0]);
    setTarget(paths[1] ?? '');
    setNote('');
    setOrigin(paneID);
    setContent(false);
    setPage(0);
    setView('list');
    setError('');
  });
  useEffect(() => {
    if (!file) return;
    let alive = true;
    setLoading(true);
    setError('');
    setResult(undefined);
    void window.viewer
      .relationships({ kind: 'read', file, content })
      .then((value) => {
        if (!value || !('relations' in value))
          throw new Error(tr('Viewer couldn’t read this file’s related files.'));
        if (alive) setResult(value);
      })
      .catch((error) => {
        if (alive) setError(error.message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [file, content, refresh]);
  if (!file) return null;
  const perform = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  const select = (path: string) => {
    setFile(path);
    setContent(false);
    setPage(0);
  };
  const currentFiles = new Map(result?.files.map((file) => [file.path, file]) ?? []);
  const status = (node: FileRelation['from']) => {
    const current = currentFiles.get(node.path);
    if (!current || current.status === 'unavailable') return tr('Missing');
    return !node.version || !current.version
      ? tr('Not checked')
      : sameSourceVersion(node.version, current.version)
        ? tr('Metadata unchanged')
        : tr('Changed since');
  };
  const open = async (path: string) => {
    await workspace.openPath(path, { paneID: origin, linked: !!origin });
    setFile(undefined);
  };
  return (
    <Dialog
      wide
      title={tr('Related Files')}
      className="relationships-dialog"
      onClose={() => !busy && setFile(undefined)}
    >
      <div className="dialog-body relationships-body">
        <PathField className="inspection-path muted" path={file} />
        <div className="settings-actions">
          <button aria-pressed={view === 'list'} onClick={() => setView('list')}>
            {tr('List')}
          </button>
          <button aria-pressed={view === 'map'} onClick={() => setView('map')}>
            {tr('Map')}
          </button>
          <button disabled={busy || loading} onClick={() => setRefresh((value) => value + 1)}>
            {tr('Refresh')}
          </button>
          <label>
            <input
              type="checkbox"
              disabled={busy || loading}
              checked={content}
              onChange={(event) => {
                setContent(event.target.checked);
                setPage(0);
              }}
            />
            {tr('Read local references in this file')}
          </label>
        </div>
        {loading && <Loading label={tr('Reading relationships…')} />}
        {error && (
          <p className="error" role="alert">
            {trMessage(error)}
          </p>
        )}
        {result && (
          <>
            {!result.relations.length && (
              <p className="muted">{tr('No related files recorded for this file.')}</p>
            )}
            {result.reasons.map((reason) => (
              <p className="muted" key={reason}>
                {trMessage(reason)}
              </p>
            ))}
            {view === 'map' ? (
              <RelationshipMap file={file} relations={result.relations} select={select} />
            ) : (
              <div className="relationship-list">
                {result.relations.slice(page * 50, page * 50 + 50).map((relation) => (
                  <div className="relationship-row" key={relation.id}>
                    <div className="relationship-type">
                      <strong>{relation.kind}</strong>
                      <span className="muted">{basis[relation.basis]}</span>
                    </div>
                    <div className="relationship-files">
                      {[relation.from, relation.to].map((node, index) => (
                        <div key={index}>
                          <button title={node.path} onClick={() => select(node.path)}>
                            {index === 0 ? tr('From: ') : tr('To: ')}
                            {filename(node.path)}
                          </button>
                          <small className="muted">
                            <PathLabel path={node.path} />
                          </small>
                          <small
                            className={
                              status(node) === tr('Changed since') ? 'inline-warning' : 'muted'
                            }
                          >
                            {status(node)}
                          </small>
                          <button
                            disabled={busy || status(node) === tr('Missing')}
                            onClick={() => void perform(() => open(node.path))}
                          >
                            {tr('Open in Plane')}
                          </button>
                        </div>
                      ))}
                    </div>
                    {relation.passage && (
                      <p>
                        {tr('Page {page} ·', { page: relation.passage.page })}{' '}
                        {relation.passage.key} “{relation.passage.quote}”
                      </p>
                    )}
                    {relation.note && <p>{trMessage(relation.note)}</p>}
                    {relation.receipt.service === 'note' && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          void perform(async () => {
                            await window.viewer.relationships({
                              kind: 'remove-note',
                              id: relation.id,
                            });
                            setRefresh((value) => value + 1);
                          })
                        }
                      >
                        {tr('Remove Note')}
                      </button>
                    )}
                  </div>
                ))}
                {result.relations.length > 50 && (
                  <div className="settings-actions">
                    <button disabled={page === 0} onClick={() => setPage(page - 1)}>
                      {tr('Previous')}
                    </button>
                    <span>
                      {page * 50 + 1}
                      {tr('–{min} of {count}', {
                        min: Math.min(page * 50 + 50, result.relations.length),
                        count: result.relations.length,
                      })}
                    </span>
                    <button
                      disabled={(page + 1) * 50 >= result.relations.length}
                      onClick={() => setPage(page + 1)}
                    >
                      {tr('Next')}
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        )}
        <Disclosure
          variant="compact"
          className="relationship-note"
          summary={tr('Add a relationship note')}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void perform(async () => {
                await window.viewer.relationships({ kind: 'note', from: file, to: target, note });
                setNote('');
                setRefresh((value) => value + 1);
              });
            }}
          >
            <label className="field-label">
              {tr('Related file path')}
              <input
                required
                value={target}
                disabled={busy}
                onChange={(event) => setTarget(event.target.value)}
              />
            </label>
            <label className="field-label">
              {tr('Note')}
              <textarea
                required
                rows={3}
                maxLength={4000}
                value={note}
                disabled={busy}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
            <button type="submit" disabled={busy || !target.trim() || !note.trim()}>
              {tr('Save Note')}
            </button>
          </form>
        </Disclosure>
      </div>
    </Dialog>
  );
}

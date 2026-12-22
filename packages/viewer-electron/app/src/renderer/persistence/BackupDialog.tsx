import { tr, trMessage } from '@/domain/language/text';
import { useEffect, useRef, useState } from 'react';
import type { BackupRequest, BackupReview } from '@/domain/persistence/backup';
import type { WorkspaceController } from '@/renderer/workspace/context';
import { errorText } from '@/renderer/ui/error-text';
import { formatBytes } from '@/domain/files/entries';
import { plural } from '@/domain/plural';
import { Dialog, Loading, PathField } from '@/renderer/ui/primitives';
import { activeWorkspace, flushState, receiveSettings, announce } from '@/renderer/state/store';
import { appendRestoredWorkspaces } from '@/renderer/state/workspaces';
import './backup.css';

/** A backup's document kinds as the review lists them. */
const documentKinds: Readonly<Record<keyof BackupReview['documents'], string>> = {
  notes: tr('Notes and checklists'),
  drafts: tr('Text drafts'),
  media: tr('Media drafts'),
  conversations: tr('Conversations'),
  canvases: tr('Canvases'),
  receipts: tr('Command records'),
  checks: tr('Job checks'),
};

export function BackupDialog({
  workspace,
  transition,
  onClose,
}: {
  workspace: WorkspaceController;
  transition(change: () => Promise<void>): Promise<void>;
  onClose(): void;
}) {
  const [review, setReview] = useState<BackupReview>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [copiesPrepared, setCopiesPrepared] = useState(false);
  const [preferences, setPreferences] = useState(false);
  const alive = useRef(true),
    pending = useRef(false),
    held = useRef<string | undefined>(undefined);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (held.current)
        void window.viewer.backup({ kind: 'release', id: held.current }).catch(() => {});
    };
  }, []);
  const run = async (request: BackupRequest) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      let outgoing = request;
      if (request.kind === 'prepare-export') {
        await flushState();
        const active = activeWorkspace();
        if (active.panes.length) {
          outgoing = {
            kind: 'prepare-export',
            workspaceID: active.id,
            layout: workspace.captureLayout(),
          };
        }
      }
      const reply = await window.viewer.backup(outgoing);
      if (!alive.current) {
        if (reply.kind === 'review')
          await window.viewer.backup({ kind: 'release', id: reply.review.id });
        return;
      }
      if (reply.kind === 'review') {
        held.current = reply.review.id;
        setReview(reply.review);
      } else if (reply.kind === 'written') {
        held.current = undefined;
        announce(tr('Backup saved: {name}', { name: reply.name }));
        onClose();
      } else if (reply.kind === 'restored' && request.kind === 'restore') {
        setCopiesPrepared(true);
        receiveSettings(reply.settings);
        await transition(() => appendRestoredWorkspaces(reply.state));
        try {
          await window.viewer.backup({ kind: 'release', id: request.id });
          held.current = undefined;
        } catch {
          // Workspace saving is complete. Unmount retries the idempotent release.
        }
        announce(tr('Restored workspaces added. Terminals and servers are stopped.'));
        onClose();
      }
    } catch (error) {
      if (alive.current) setError(errorText(error));
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  };
  return (
    <Dialog
      title={tr('Backup and Restore')}
      wide
      className="backup-dialog"
      onClose={() => {
        if (!pending.current) onClose();
      }}
    >
      <div className="dialog-body backup-body">
        {!review ? (
          <>
            <p>
              {tr(
                'Keep your workspaces, notes, checklists, unsaved text, reading positions and editing decisions in a portable backup.',
              )}
            </p>
            <p>
              {tr(
                'Import adds independent copies beside your current work. You can choose new locations for source folders before restoring.',
              )}
            </p>
            <div className="backup-choices">
              <button onClick={() => void run({ kind: 'prepare-export' })} disabled={busy}>
                {tr('Create Backup…')}
              </button>
              <button onClick={() => void run({ kind: 'choose-import' })} disabled={busy}>
                {tr('Open Backup…')}
              </button>
            </div>
          </>
        ) : (
          <>
            <p>
              <strong>{plural(review.workspaces.length, 'workspace')}</strong> ·{' '}
              {new Date(review.created).toLocaleString()} · {formatBytes(review.bytes)}
            </p>
            <p>{review.workspaces.join(', ')}</p>
            <dl className="backup-counts">
              {Object.entries(review.documents).map(([kind, count]) => (
                <div key={kind}>
                  <dt>{documentKinds[kind as keyof BackupReview['documents']]}</dt>
                  <dd>{count}</dd>
                </div>
              ))}
            </dl>
            {review.warnings.length > 0 && (
              <div className="backup-notices">
                {review.warnings.map((warning) => (
                  <p key={warning}>{trMessage(warning)}</p>
                ))}
              </div>
            )}
            {review.mode === 'import' && (
              <>
                <h3>{tr('Source folders')}</h3>
                <p>
                  {tr(
                    'Keep the original location, or choose the folder that now contains these files.',
                  )}
                </p>
                <ul className="backup-roots">
                  {review.roots.map((root) => (
                    <li key={root.source}>
                      <div>
                        <PathField
                          path={root.source}
                          onError={(value) => setError(errorText(value))}
                        />
                        <small>
                          {root.destination ? (
                            <PathField
                              path={root.destination}
                              label={tr('Copy new location')}
                              onError={(value) => setError(errorText(value))}
                            />
                          ) : (
                            tr('Keep original location')
                          )}
                        </small>
                      </div>
                      <button
                        disabled={busy || copiesPrepared}
                        onClick={() =>
                          void run({ kind: 'relink', id: review.id, root: root.source })
                        }
                      >
                        {tr('Relink…')}
                      </button>
                    </li>
                  ))}
                </ul>
                <label className="backup-preferences">
                  <input
                    type="checkbox"
                    checked={preferences}
                    disabled={busy || copiesPrepared}
                    onChange={(event) => setPreferences(event.target.checked)}
                  />
                  <span>
                    {tr('Also restore appearance, shortcuts, tools and recipes')}
                    <small>
                      {tr(
                        'Replaces these personal preferences. File and model access must still be granted separately.',
                      )}
                    </small>
                  </span>
                </label>
              </>
            )}
          </>
        )}
        {busy && (
          <Loading
            label={
              review?.mode === 'import' ? tr('Preparing restored work…') : tr('Preparing backup…')
            }
          />
        )}
        {error && (
          <p role="alert" className="error">
            {trMessage(error)}
          </p>
        )}
      </div>
      <footer>
        <button disabled={busy} onClick={onClose}>
          {tr('Cancel')}
        </button>
        {review && (
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              void run(
                review.mode === 'export'
                  ? { kind: 'write', id: review.id }
                  : { kind: 'restore', id: review.id, preferences },
              )
            }
          >
            {review.mode === 'export' ? tr('Save Backup…') : tr('Restore Copies')}
          </button>
        )}
      </footer>
    </Dialog>
  );
}

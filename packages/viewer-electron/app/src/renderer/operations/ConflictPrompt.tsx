import { tr } from '@/domain/language/text';
import { useState } from 'react';
import type { Collision, CollisionDecision, OperationJob } from '@/domain/contracts';
import { isActiveJob } from '@/domain/operations/jobs';
import { hasRemoteLocationScheme } from '@/domain/remote/location';
import { baseName } from '@/domain/workspaces/planes';
import { report, useViewer } from '@/renderer/state/store';
import { PathLabel } from '@/renderer/ui/PathLabel';
import { Dialog, Loading } from '@/renderer/ui/primitives';
import { operationLabel } from '@/renderer/ui/status-labels';

/** A modal can cover File Operations while its own request waits in the same queue. */
export function OperationWait({ label }: { label: string }) {
  const conflict = useViewer((state) => state.jobs.find((job) => job.collision));
  const pending = useViewer((state) => state.jobs.some(isActiveJob));
  if (!conflict?.collision)
    return <Loading label={pending ? tr('Waiting for file operations to finish…') : label} />;
  return (
    <section className="operation" aria-label={tr('Pending file operation')}>
      <strong role="status">{tr('Waiting for a file decision')}</strong>
      <p>
        {operationLabel(conflict.kind)} ·{' '}
        <PathLabel path={conflict.collision.destination} layout="wrap" />
      </p>
      <ConflictPrompt
        key={conflict.id + ':' + conflict.revision}
        job={conflict}
        collision={conflict.collision}
      />
    </section>
  );
}

export function ConflictPrompt({ job, collision }: { job: OperationJob; collision: Collision }) {
  const [applyAll, setApplyAll] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [sending, setSending] = useState(false);
  const name = baseName(collision.destination);
  // on a server the item goes to the Trash of the account there, or stays beside its name
  const server = hasRemoteLocationScheme(collision.destination);
  const answer = (decision: CollisionDecision) => {
    if (sending) return;
    setSending(true);
    setConfirm(false);
    void window.viewer.resolveCollision(job.id, decision, applyAll, job.revision).catch((error) => {
      setSending(false);
      report(error);
    });
  };
  return (
    <div
      className="collision"
      onKeyDown={(event) => {
        if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
      }}
    >
      <strong>{tr('“{name}” already exists.', { name })}</strong>
      <p>
        {collision.requiresTrashReview
          ? tr(
              'This request can’t replace the existing item. Moving it to the Trash needs a separate review.',
            )
          : collision.replaceable === false
            ? job.kind === 'mkdir' || job.kind === 'mkfile'
              ? tr('A new item can’t replace an existing one.')
              : tr('The existing item holds what you’re moving, so it can’t be replaced.')
            : server
              ? tr(
                  'Replace moves the existing item to the Trash of your account on the server first.',
                )
              : tr('Replace moves the existing item to the Trash once its replacement is ready.')}
      </p>
      <label>
        <input
          type="checkbox"
          checked={applyAll}
          disabled={sending}
          onChange={(event) => setApplyAll(event.target.checked)}
        />
        {tr('Use for remaining conflicts')}
      </label>
      <div className="collision-actions">
        <button
          type="button"
          disabled={sending}
          onClick={(event) => {
            if (event.detail <= 1) answer('skip');
          }}
        >
          {tr('Skip')}
        </button>
        <button
          type="button"
          disabled={sending}
          onClick={(event) => {
            if (event.detail <= 1) answer('keep-both');
          }}
        >
          {tr('Keep Both')}
        </button>
        {collision.replaceable !== false && (
          <button
            type="button"
            disabled={sending}
            onClick={(event) => {
              if (event.detail <= 1) setConfirm(true);
            }}
          >
            {tr('Replace')}
          </button>
        )}
      </div>
      {confirm && (
        <Dialog title={tr('Replace existing item?')} onClose={() => setConfirm(false)}>
          <div className="dialog-copy">
            {server ? (
              <p>
                {tr(
                  '“{name}” moves to the Trash of your account on the server, or stays beside its name under another one when that Trash can’t take it. If the other item can’t take the name, Viewer puts “{name}” back when it can.',
                  { name },
                )}
              </p>
            ) : (
              <p>
                {tr(
                  '“{name}” moves to the Trash once its replacement is ready. If the replacement fails, Viewer puts it back when it can.',
                  { name },
                )}
              </p>
            )}
            {applyAll && <p>{tr('This applies to the remaining conflicts in this operation.')}</p>}
          </div>
          <footer>
            <button type="button" onClick={() => setConfirm(false)}>
              {tr('Cancel')}
            </button>
            <button
              type="button"
              className="danger"
              onClick={(event) => {
                if (event.detail <= 1) answer('replace');
              }}
            >
              {tr('Replace')}
            </button>
          </footer>
        </Dialog>
      )}
    </div>
  );
}

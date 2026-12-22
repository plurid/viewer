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
    return <Loading label={pending ? 'Waiting for file operations to finish…' : label} />;
  return (
    <section className="operation" aria-label="Pending file operation">
      <strong role="status">Waiting for a file decision</strong>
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
      <strong>“{name}” already exists.</strong>
      <p>
        {collision.requiresTrashReview
          ? 'This request can’t replace the existing item. Moving it to the Trash needs a separate review.'
          : collision.replaceable === false
            ? job.kind === 'mkdir' || job.kind === 'mkfile'
              ? 'A new item can’t replace an existing one.'
              : 'The existing item holds what you’re moving, so it can’t be replaced.'
            : server
              ? 'Replace moves the existing item to the Trash of your account on the server first.'
              : 'Replace moves the existing item to the Trash once its replacement is ready.'}
      </p>
      <label>
        <input
          type="checkbox"
          checked={applyAll}
          disabled={sending}
          onChange={(event) => setApplyAll(event.target.checked)}
        />
        Use for remaining conflicts
      </label>
      <div className="collision-actions">
        <button
          type="button"
          disabled={sending}
          onClick={(event) => {
            if (event.detail <= 1) answer('skip');
          }}
        >
          Skip
        </button>
        <button
          type="button"
          disabled={sending}
          onClick={(event) => {
            if (event.detail <= 1) answer('keep-both');
          }}
        >
          Keep Both
        </button>
        {collision.replaceable !== false && (
          <button
            type="button"
            disabled={sending}
            onClick={(event) => {
              if (event.detail <= 1) setConfirm(true);
            }}
          >
            Replace
          </button>
        )}
      </div>
      {confirm && (
        <Dialog title="Replace existing item?" onClose={() => setConfirm(false)}>
          <div className="dialog-copy">
            {server ? (
              <p>
                “{name}” moves to the Trash of your account on the server, or stays beside its name
                under another one when that Trash can’t take it. If the other item can’t take the
                name, Viewer puts “{name}” back when it can.
              </p>
            ) : (
              <p>
                “{name}” moves to the Trash once its replacement is ready. If the replacement fails,
                Viewer puts it back when it can.
              </p>
            )}
            {applyAll && <p>This applies to the remaining conflicts in this operation.</p>}
          </div>
          <footer>
            <button type="button" onClick={() => setConfirm(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="danger"
              onClick={(event) => {
                if (event.detail <= 1) answer('replace');
              }}
            >
              Replace
            </button>
          </footer>
        </Dialog>
      )}
    </div>
  );
}

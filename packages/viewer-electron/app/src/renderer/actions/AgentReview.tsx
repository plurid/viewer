import { countedText, tr, trMessage } from '@/domain/language/text';
import { useEffect, useState } from 'react';
import type { AgentProposal } from '@/domain/agents/requests';
import { proposalRequester, reviewButton, reviewNote } from '@/domain/agents/review';
import { Dialog, PathField } from '@/renderer/ui/primitives';
import { report } from '@/renderer/state/store';
import { followSnapshot } from '@/renderer/state/requests';
import type { DesktopEvent } from '@/domain/contracts';
import { onWindowEvent } from '@/renderer/app/window-events';
export function AgentReview() {
  const [proposals, setProposals] = useState<AgentProposal[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const following = followSnapshot<AgentProposal[], DesktopEvent>({
      load: () => window.viewer.agentReviewList(),
      subscribe: (listener) => window.viewer.onEvent(listener),
      apply: (items, event) =>
        event.type === 'agent-proposal'
          ? [...items.filter((item) => item.id !== event.proposal.id), event.proposal]
          : items,
      set: setProposals,
      failed: report,
    });
    const stopReview = onWindowEvent('viewer:agent-review', following.reload);
    return () => {
      stopReview();
      following.stop();
    };
  }, []);
  const proposal = proposals.find((item) => item.status === 'review');
  if (!proposal || busy) return null;
  const review = (approve: boolean) => {
    setBusy(true);
    setError('');
    void window.viewer
      .agentReview(proposal.id, approve)
      .catch((error: Error) => {
        setError(error.message);
        report(error);
      })
      .finally(() => setBusy(false));
  };
  return (
    <Dialog
      key={proposal.id}
      title={trMessage(proposal.title)}
      onClose={() => {
        if (!busy) review(false);
      }}
      wide
      className="agent-review-dialog"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          review(true);
        }}
      >
        <div className="agent-review-body">
          <p>
            {tr('{proposalRequester} requested this action.', {
              proposalRequester: proposalRequester(proposal),
            })}
          </p>
          {proposal.target && (
            <>
              <PathField className="configuration-path" path={proposal.target.directory} />
              <p className="muted">
                {countedText(
                  proposal.target.selection.length,
                  '{count} selected',
                  '{count} selected',
                )}
              </p>
              {!!proposal.target.selection.length && (
                <ul className="agent-proposal-files">
                  {proposal.target.selection.slice(0, 8).map((file) => (
                    <li key={file.path} title={file.path}>
                      {file.name}
                    </li>
                  ))}
                  {proposal.target.selection.length > 8 && (
                    <li>
                      {tr('And {count} more', { count: proposal.target.selection.length - 8 })}
                    </li>
                  )}
                </ul>
              )}
            </>
          )}
          <pre className="agent-proposal-detail">{trMessage(proposal.detail)}</pre>
          <p className="muted">{reviewNote(proposal)}</p>
          {error && <p role="alert">{trMessage(error)}</p>}
        </div>
        <footer>
          <button type="button" data-autofocus disabled={busy} onClick={() => review(false)}>
            {tr('Reject')}
          </button>
          <button className="primary" disabled={busy} type="submit">
            {busy ? tr('Applying…') : reviewButton(proposal)}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

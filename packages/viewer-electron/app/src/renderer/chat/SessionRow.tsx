import { useRef } from 'react';
import type { ReactNode } from 'react';
import type { AgentSessionSummary } from '@/domain/agents/sessions';
import { tr } from '@/domain/language/text';
import { useSeen } from './seen-tracker';
import type { SeenTracker } from './seen-tracker';
import { needsAttention, sessionState, sinceTime } from './session-state';
import { fullDate } from '@/renderer/ui/dates';

/** One conversation in a list of sessions, with a quiet mark while it is new to the person. */
export function SessionRow({
  session,
  tracker,
  before,
  after,
}: {
  session: AgentSessionSummary;
  tracker: SeenTracker;
  /** The checkbox while conversations are being picked. */
  before?: ReactNode;
  after: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  useSeen(tracker, row, session.id, session.updated);
  return (
    <div className="task-tool-row" ref={row} data-new={session.newSince !== undefined || undefined}>
      {before}
      <div>
        <strong>{session.title}</strong>
        <small data-attention={needsAttention(session)}>
          {session.clientName} · {sessionState(session)} · {fullDate(session.updated)}
        </small>
        {session.newSince !== undefined && (
          <small className="session-new">
            {tr('New since {time}', { time: sinceTime(session.newSince) })}
          </small>
        )}
      </div>
      {after}
    </div>
  );
}

import type { AgentSessionSummary } from '@/domain/agents/sessions';
import { statusLabel } from '@/renderer/ui/status-labels';

export function sessionState(session: AgentSessionSummary) {
  if (session.workState) {
    const labels = {
      running: 'Working',
      watching: 'Waiting for evidence',
      completed: 'Done',
      question: 'Needs attention',
      failed: 'Failed',
      stopped: 'Stopped',
      interrupted: 'Interrupted',
      limit: 'Limit reached',
    };
    return labels[session.workState];
  }
  if (!session.history) return 'Reported ' + statusLabel(session.status).toLowerCase();
  if (session.status === 'historical') return 'Saved history';
  if (session.status === 'unknown') return 'Status unknown';
  return 'Last observed ' + statusLabel(session.status).toLowerCase();
}

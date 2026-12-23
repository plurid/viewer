import { inSentence, tr } from '@/domain/language/text';
import type { AgentSessionSummary } from '@/domain/agents/sessions';
import { statusLabel } from '@/renderer/ui/status-labels';

export function sessionState(session: AgentSessionSummary) {
  if (session.workState) {
    const labels = {
      running: tr('Working'),
      watching: tr('Waiting for evidence'),
      completed: tr('Done{state}', { state: '' }),
      question: tr('Needs attention'),
      failed: tr('Failed'),
      stopped: tr('Stopped'),
      interrupted: tr('Interrupted'),
      limit: tr('Limit reached'),
    };
    return labels[session.workState];
  }
  if (!session.history)
    return tr('Reported {status}', { status: inSentence(statusLabel(session.status)) });
  if (session.status === 'historical') return tr('Saved history');
  if (session.status === 'unknown') return tr('Status unknown');
  return tr('Last observed {status}', { status: inSentence(statusLabel(session.status)) });
}

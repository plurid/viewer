import { currentLanguage, inSentence, tr } from '@/domain/language/text';
import type { AgentSessionSummary } from '@/domain/agents/sessions';
import { statusLabel } from '@/renderer/ui/status-labels';

export const needsAttention = (session: AgentSessionSummary) =>
  session.status === 'waiting' || session.status === 'failed';

/** When the person last looked: the time alone for today, else with its date. */
export function sinceTime(time: number, now = new Date()): string {
  const date = new Date(time);
  if (date.toDateString() === now.toDateString())
    return date.toLocaleTimeString(currentLanguage(), { hour: 'numeric', minute: '2-digit' });
  return date.toLocaleString(currentLanguage(), { dateStyle: 'medium', timeStyle: 'short' });
}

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

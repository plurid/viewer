import { tr } from '@/domain/language/text';
import type { AgentSession, AgentSessionSummary } from '@/domain/agents/sessions';
import type { WorkPlan } from '@/domain/agents/delegation';
import { sessionState } from './session-state';

export const briefLimit = 16;
export const catchUpGoal =
  'Summarize each project’s goal, progress, decisions, open questions, dependencies and next action. Cite the source numbers. Distinguish reported status from historical excerpts. Flag conflicts and gaps.';

function shortened(text: string, limit: number) {
  return text.length > limit ? text.slice(0, limit - 1) + '…' : text;
}

export function handoff(session: AgentSession, budget = 16000) {
  const messages = session.entries.filter((entry) => entry.role !== 'tool' && entry.text.trim());
  const first = messages.find((entry) => entry.role === 'user');
  const recent = new Set([first, ...messages.slice(budget < 7000 ? -3 : -5)]);
  const selected = messages.filter((entry) => recent.has(entry));
  const size = Math.min(2200, Math.floor((budget - 800) / Math.max(1, selected.length)) - 40);
  const clipped =
    session.partial ||
    selected.length < messages.length ||
    selected.some((entry) => entry.text.length > size);
  const detail = !selected.length
    ? 'No conversation text available. Status and title only.'
    : clipped
      ? 'Partial excerpts. Verify the current state before acting.'
      : 'Conversation excerpts for context. Verify the current state before acting.';
  return shortened(
    [
      shortened(session.title, 200),
      shortened(session.clientName, 100) +
        ' · ' +
        sessionState(session) +
        ' · ' +
        new Date(session.updated).toISOString(),
      detail,
      ...selected.map(
        (entry) =>
          (entry.role === 'user' ? 'User' : 'Assistant') +
          '\n' +
          shortened(entry.text.trim(), size),
      ),
    ].join('\n\n'),
    budget,
  );
}

export function projectLabel(directory: string, folders: string[]) {
  const name = (path: string) => path.split('/').filter(Boolean).at(-1) || 'Project';
  const base = name(directory);
  const matching = folders.filter((path) => name(path) === base);
  return matching.length > 1 ? base + ' (' + (matching.indexOf(directory) + 1) + ')' : base;
}

export async function collectBrief(
  selected: AgentSessionSummary[],
  signal: AbortSignal,
  remaining = 64000,
): Promise<WorkPlan['evidence']> {
  if (!selected.length || selected.length > briefLimit)
    throw new Error(tr('Choose up to 16 conversations.'));
  const budget = Math.min(16000, Math.floor(remaining / selected.length));
  if (budget < 1500)
    throw new Error(tr('Shorten the existing evidence before adding conversations.'));
  const folders = [...new Set(selected.map((item) => item.directory))];
  const items: WorkPlan['evidence'] = [];
  for (const summary of selected) {
    signal.throwIfAborted();
    const reply = await window.viewer.agentSessions({ kind: 'read', id: summary.id });
    signal.throwIfAborted();
    if (reply.kind !== 'session') throw new Error(tr('Open the conversation again.'));
    const { session } = reply;
    const { directory, id, updated, sequence } = session;
    if (
      id !== summary.id ||
      updated !== summary.updated ||
      sequence !== summary.sequence ||
      directory !== summary.directory ||
      session.clientID !== summary.clientID
    )
      throw new Error(tr('A conversation changed. Review the current selection again.'));
    // Include a short project label, never add the local directory or client identifier to the brief.
    const name = [projectLabel(directory, folders), session.clientName].join(' · ');
    items.push({
      name: shortened(name.replace(/[\u0000-\u001f]/gu, ' '), 200),
      text: handoff(session, budget),
      session: { id, updated, sequence },
    });
  }
  return items;
}

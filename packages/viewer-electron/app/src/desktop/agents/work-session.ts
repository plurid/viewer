import type { AgentSessionSummary, AgentSession } from '../../domain/agents/sessions';
import type { WorkSummary, WorkRecord } from '../../domain/agents/delegation';

export function workSessionSummary(run: WorkSummary): AgentSessionSummary {
  const status: AgentSession['status'] =
    run.state === 'running'
      ? 'working'
      : run.state === 'question' || run.state === 'watching'
        ? 'waiting'
        : run.state === 'completed'
          ? 'done'
          : 'failed';
  return {
    id: run.id,
    directory: run.directory,
    clientName: 'Viewer',
    clientID: 'viewer:work',
    title: run.goal.slice(0, 200),
    status,
    updated: run.updated,
    sequence: run.calls + 1,
    work: true,
    workState: run.state,
    workSaved: run.retained,
  };
}
export function workSession(run: WorkRecord): AgentSession {
  return {
    ...workSessionSummary(run),
    identity: '',
    reportHash: '',
    externalID: run.id,
    entries: [
      { id: 'goal', role: 'user', text: run.goal },
      ...run.attempts.map((a, i) => ({
        id: 'result' + i,
        role: a.answer ? ('assistant' as const) : ('tool' as const),
        text: [
          a.name + (a.reused ? ' · Reused answer' : ' · Batch ' + a.round),
          a.answer?.text ?? a.detail ?? (a.state === 'running' ? 'Working…' : 'Stopped'),
        ].join('\n'),
      })),
    ],
  };
}

import { useContext, useState } from 'react';
import { WorkspaceContext } from '@/renderer/workspace/context';
import { errorMessage } from '@/domain/errors';
import { EvidenceEditor } from './EvidenceEditor';
import {
  activeWork,
  assignedEvidence,
  evidenceProblem,
  planSchema,
  type WorkPlan,
  type WorkRecord,
  type WorkRequest,
  type WorkUsage,
} from '@/domain/agents/delegation';
import { reusableAnswers } from '@/domain/agents/recovery';
import { PathLabel } from '@/renderer/ui/PathLabel';
import { states } from './WorkList';
import { CopyButton } from '@/renderer/ui/primitives';
import type { WorkDraft } from './WorkEditor';

function usage(info?: WorkUsage) {
  const items: string[] = [];
  if (info?.inputTokens !== undefined) items.push(info.inputTokens + ' in');
  if (info?.outputTokens !== undefined) items.push(info.outputTokens + ' out');
  if (info?.cents !== undefined) items.push('US$' + (info.cents / 100).toFixed(2));
  if (info?.remainingPercent !== undefined) items.push(info.remainingPercent + '% remaining');
  if (info?.resetAt !== undefined) items.push('Resets ' + new Date(info.resetAt).toLocaleString());
  return items.join(' · ') || 'Usage unknown';
}
function Citations({
  evidence,
  numbers,
  opened,
}: {
  evidence: WorkPlan['evidence'];
  numbers: number[];
  opened?: () => void;
}) {
  const workspace = useContext(WorkspaceContext);
  const [problem, setProblem] = useState('');
  const links = [...new Set(numbers)].filter((n) => {
    const item = evidence[n - 1];
    return item?.source || item?.session;
  });
  return (
    <>
      <p>
        Evidence · {numbers.map((n) => n + '. ' + (evidence[n - 1]?.name ?? 'Unknown')).join(', ')}
      </p>
      {workspace && links.length > 0 && (
        <div className="work-actions">
          {links.map((n) => {
            const { source, session } = evidence[n - 1]!;
            const visit = async () => {
              setProblem('');
              if (source) await workspace.openEvidence(source);
              else if (session) {
                const reply = await window.viewer.agentSessions({ kind: 'read', id: session.id });
                if (
                  reply.kind !== 'session' ||
                  reply.session.id !== session.id ||
                  reply.session.updated !== session.updated ||
                  reply.session.sequence !== session.sequence
                )
                  throw new Error(
                    'This conversation changed. Review the current version in Agent Sessions.',
                  );
                const pane = await workspace.openAgentSession(session.id);
                workspace.focusPane(pane, { activate: true });
              }
              opened?.();
            };
            return (
              <button
                key={n}
                title={source?.path}
                onClick={() => void visit().catch((error) => setProblem(errorMessage(error)))}
              >
                Open Source {n}
              </button>
            );
          })}
        </div>
      )}
      {problem && (
        <p role="alert" className="work-warning">
          {problem}
        </p>
      )}
    </>
  );
}
export function WorkResults({
  run,
  submit,
  back,
  review,
  opened,
  busy,
}: {
  run: WorkRecord;
  submit(request: WorkRequest): void;
  back(): void;
  review(draft: WorkDraft): void;
  opened?(): void;
  busy: boolean;
}) {
  const { id, plan } = run;
  const reusable = reusableAnswers(run);
  const [updates, setUpdates] = useState<WorkPlan['evidence']>();
  const updating = !!updates && run.state === 'watching' && !run.picture;
  const outputs = run.attempts.filter((a) => !!a.answer);
  const transcript = outputs
    .map((a) => [a.name + ' · ' + a.assignment, a.answer?.text].join('\n'))
    .join('\n\n');
  const scoped =
    plan.evidence.some((item) => item.recipients) ||
    run.earlierEvidence?.some((batch) => batch.evidence.some((item) => item.recipients));
  const routing = updates && evidenceProblem(plan.assignments, updates, plan.policy.mode);
  const remaining =
    scoped || plan.evidence.length === 16
      ? 0
      : Math.min(24000, 64000 - plan.evidence.reduce((n, e) => n + e.text.length, 0));
  const last = remaining > 0 ? transcript.slice(-remaining) : '';
  const notice = [
    run.picture
      ? 'The earlier picture is unavailable. Attach a new selection if this work needs it.'
      : '',
    scoped && transcript
      ? 'Earlier results have separate recipients. Only the original evidence is included. Add any results you want to share.'
      : last !== transcript
        ? last
          ? 'Only the latest part of the results fits in the brief.'
          : 'The results did not fit in the brief. Copy the parts you need from this run.'
        : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <>
      <div className="work-scroll">
        <div className="work-directory">
          <PathLabel path={run.directory} />
        </div>
        <h3>{plan.goal}</h3>
        <div className="work-state">
          <strong>{states[run.state]}</strong> · {run.calls} of {plan.policy.calls} requests · Batch{' '}
          {run.round} · {run.retained ? 'Saved locally' : 'In memory'}
        </div>
        <p role="status">
          {run.finishing && activeWork(run.state) ? 'Finishing this batch…' : run.detail}
        </p>
        {updating && (
          <fieldset disabled={busy}>
            <legend>Next batch</legend>
            <EvidenceEditor
              jobs={plan.assignments}
              evidence={updates}
              setEvidence={setUpdates}
              prefix="update"
            />
            {routing && <p className="work-warning">{routing}</p>}
          </fieldset>
        )}
        <details>
          <summary>Reviewed Brief</summary>
          {plan.assignments.map((job, i) => (
            <p key={job.id}>
              Assignment {i + 1} · {job.brief}
              {scoped && (
                <small> · Evidence {assignedEvidence(plan, job).join(', ') || 'none'}</small>
              )}
            </p>
          ))}
          {run.earlierEvidence?.map((item) => (
            <details key={item.round}>
              <summary>Batch {item.round} evidence</summary>
              {item.evidence.map((e, i) => (
                <div className="work-text" key={i}>
                  <strong>
                    {i + 1}. {e.name}
                  </strong>
                  {'\n' + e.text}
                </div>
              ))}
            </details>
          ))}
          {plan.evidence.map((e, i) => (
            <div className="work-text" key={i}>
              <strong>
                {i + 1}. {e.name}
              </strong>
              {'\n' + e.text}
            </div>
          ))}
          {run.picture && (
            <p>The original request included a picture. Viewer keeps no copy of it here.</p>
          )}
        </details>
        {run.attempts.map((a, i) => (
          <article key={i} className="work-answer">
            <div className="work-heading">
              <strong>
                {a.name} · {a.role === 'review' ? 'Review' : 'Assignment'}{' '}
                {plan.assignments.findIndex((j) => j.id === a.assignment) + 1}
              </strong>
              {a.answer ? (
                <CopyButton copy={{ text: a.answer.text }} appearance="text" label="Copy Answer" />
              ) : (
                <span>{a.state}</span>
              )}
            </div>
            {a.answer && <div className="work-text">{a.answer.text}</div>}
            {a.detail && <p>{a.detail}</p>}
            {!!a.answer?.citations.length && (
              <Citations
                evidence={
                  run.earlierEvidence?.find((v) => v.round === a.round)?.evidence ?? plan.evidence
                }
                numbers={a.answer.citations}
                opened={opened}
              />
            )}
            <small>
              {a.reused
                ? 'Reused answer · No new request'
                : 'Batch ' + a.round + ' · ' + usage(a.usage)}
            </small>
          </article>
        ))}
      </div>
      <footer>
        <button onClick={back} disabled={busy}>
          Runs
        </button>
        {activeWork(run.state) ? (
          <>
            {run.state === 'watching' &&
              !run.observing &&
              !run.picture &&
              (updating ? (
                <>
                  <button disabled={busy} onClick={() => setUpdates(undefined)}>
                    Cancel
                  </button>
                  <button
                    className="primary"
                    disabled={
                      busy ||
                      !!routing ||
                      !planSchema.shape.evidence.safeParse(updates).success ||
                      JSON.stringify(updates) === JSON.stringify(plan.evidence)
                    }
                    onClick={() => submit({ kind: 'update', id, evidence: updates })}
                  >
                    Review Update…
                  </button>
                </>
              ) : (
                <button
                  onClick={() =>
                    setUpdates(
                      plan.evidence.length ? plan.evidence : [{ name: 'Evidence', text: '' }],
                    )
                  }
                >
                  Update Evidence…
                </button>
              ))}
            {!run.finishing &&
              run.state === 'running' &&
              ['autonomous', 'steward'].includes(run.mode) && (
                <button disabled={busy} onClick={() => submit({ kind: 'finish', id })}>
                  Finish Batch
                </button>
              )}
            <button className="danger" onClick={() => submit({ kind: 'stop', id })}>
              Stop Now
            </button>
          </>
        ) : (
          <>
            {!!transcript && (
              <CopyButton copy={{ text: transcript }} label="Copy Results" appearance="text" />
            )}
            <button
              className={reusable ? undefined : 'primary'}
              onClick={() =>
                review({
                  directory: plan.directory,
                  notice,
                  plan: {
                    ...plan,
                    evidence: last
                      ? [...plan.evidence, { name: 'Earlier results', text: last }]
                      : plan.evidence,
                  },
                })
              }
            >
              Continue…
            </button>
            {reusable && (
              <button
                className="primary"
                disabled={busy}
                onClick={() => review({ directory: plan.directory, recovery: run })}
              >
                Retry Unfinished…
              </button>
            )}
          </>
        )}
      </footer>
    </>
  );
}

import { tr, trMessage } from '@/domain/language/text';
import { useState } from 'react';
import {
  assignedEvidence,
  type WorkRecord,
  type WorkRequest,
  type WorkStatus,
} from '@/domain/agents/delegation';
import { recoveryPlan, reusableAnswers } from '@/domain/agents/recovery';
import { errorText } from '@/renderer/ui/error-text';
import { plural } from '@/domain/plural';
import { ChoiceButton } from '@/renderer/ui/ChoiceMenu';
import { PathLabel } from '@/renderer/ui/PathLabel';
import { providerChoices } from './WorkControls';

export function RecoverWork({
  run,
  status,
  busy,
  showRuns,
  submit,
}: {
  run: WorkRecord;
  status: WorkStatus;
  busy: boolean;
  showRuns(): void;
  submit(request: WorkRequest): void;
}) {
  const [retain, setRetain] = useState(false);
  const [selected, setSelected] = useState(new Map<string, string>());
  const { plan } = run;
  const { policy } = plan;
  const answers = reusableAnswers(run) ?? [];
  const count = plan.assignments.length - answers.length;
  const options = providerChoices(
    status.providers.filter(
      (p) => (!policy.outputTokens || p.outputLimit) && (!policy.cents || p.costLimit),
    ),
  );
  const changes = plan.assignments.flatMap((job) => {
    const provider = selected.get(job.id);
    return provider && provider !== job.provider ? [{ assignment: job.id, provider }] : [];
  });
  let problem = '';
  try {
    const next = recoveryPlan(run, changes);
    const missing = next.plan.assignments.some(
      (job) =>
        !answers.some((a) => a.assignment === job.id) &&
        !options.some((p) => p.value === job.provider),
    );
    if (missing) problem = tr('Choose an available provider that supports the original limits.');
  } catch (error) {
    problem = errorText(error);
  }
  return (
    <>
      <div className="work-scroll">
        <div className="work-directory">
          <PathLabel path={run.directory} />
        </div>
        <h3>{plan.goal}</h3>
        <div className="work-state">
          {plural(answers.length, 'reused answer')} · {plural(count, 'new request')} ·{' '}
          {plural(policy.minutes, 'minute')}
        </div>
        <p>
          {tr(
            'Each unfinished assignment runs once. The new batch has its own budget and stops without switching providers.',
          )}
        </p>
        <fieldset disabled={busy}>
          {plan.assignments.map((job, index) => {
            const answer = answers.find((item) => item.assignment === job.id);
            const title = (job.role === 'review' ? tr('Reviewer ') : tr('Provider ')) + (index + 1);
            const dependencies = job.after.map(
              (id) => plan.assignments.findIndex((other) => other.id === id) + 1,
            );
            const evidence = assignedEvidence(plan, job);
            if (answer)
              return (
                <details key={job.id}>
                  <summary>
                    {tr('Reuse result')} {index + 1}{' '}
                    <span>
                      {answer.name} · {job.brief}
                    </span>
                  </summary>
                  <div className="work-text">{answer.answer?.text}</div>
                </details>
              );
            return (
              <article key={job.id} className="work-assignment">
                <strong>
                  {index + 1}. {job.brief}
                </strong>
                <label>
                  {title}
                  <ChoiceButton
                    label={title}
                    value={selected.get(job.id) ?? job.provider}
                    choices={options}
                    placeholder={tr('Choose provider')}
                    onChoose={(provider) => setSelected(new Map(selected).set(job.id, provider))}
                  />
                </label>
                <p>
                  {evidence.length
                    ? tr('Evidence {evidence}', { evidence: evidence.join(', ') })
                    : tr('No text evidence')}
                  {dependencies.length > 0 &&
                    (dependencies.length === 1
                      ? tr(' · Receives result {dependencies}', {
                          dependencies: dependencies.join(', '),
                        })
                      : tr(' · Receives results {dependencies}', {
                          dependencies: dependencies.join(', '),
                        }))}
                </p>
              </article>
            );
          })}
          {!!plan.evidence.length && (
            <details>
              <summary>
                {tr('Original Evidence')} <span>{plural(plan.evidence.length, 'item')}</span>
              </summary>
              {plan.evidence.map((entry, index) => (
                <div key={index} className="work-text">
                  <strong>
                    {index + 1}. {entry.name}
                  </strong>
                  {'\n' + entry.text}
                </div>
              ))}
            </details>
          )}
          <label className="work-check">
            <input
              type="checkbox"
              checked={retain}
              onChange={(event) => setRetain(event.target.checked)}
            />
            {tr('Save this retry and its evidence locally')}
          </label>
          {problem && (
            <p role="alert" className="work-warning">
              {trMessage(problem)}
            </p>
          )}
        </fieldset>
      </div>
      <footer>
        <button disabled={busy} onClick={showRuns}>
          {tr('Runs')}
        </button>
        <button
          className="primary"
          disabled={busy || !!problem}
          onClick={() =>
            submit({ kind: 'recover', id: run.id, updated: run.updated, changes, retain })
          }
        >
          {tr('Review Retry…')}
        </button>
      </footer>
    </>
  );
}

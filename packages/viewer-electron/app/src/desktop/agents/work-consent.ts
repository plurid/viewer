import { tr } from '@/domain/language/text';
import { plural } from '@/domain/plural';
import {
  assignedEvidence,
  destinations,
  modeLabels,
  type WorkAttempt,
  type WorkPlan,
} from '@/domain/agents/delegation';
import type { WorkAdapter } from './work-adapter';

/** What the person agrees to before any provider is contacted, in their language. */
export function consent(
  plan: WorkPlan,
  adapters: WorkAdapter[],
  picture: boolean,
  retain: boolean,
  reused: WorkAttempt[],
) {
  const { policy } = plan;
  const limits = {
    mode: tr(modeLabels[policy.mode]),
    requests: plural(policy.calls, 'request'),
    minutes: plural(policy.minutes, 'minute'),
    concurrency: policy.concurrency,
  };
  const detail = [
    tr('Project · {directory}', { directory: plan.directory }),
    tr('Goal · {goal}', { goal: plan.goal.replace(/\s+/gu, ' ').slice(0, 250) }),
    ...adapters.map(({ provider: p }) =>
      [p.name, p.model, p.effort, p.endpoint].filter(Boolean).join(' · '),
    ),
    '',
    ...(adapters.some(({ provider }) => provider.kind !== 'model')
      ? [
          tr(
            'Each installed client uses its signed-in account and contacts its service. The client can write private working data on this Mac.',
          ),
        ]
      : []),
    ...(reused.length
      ? [tr('Retry unfinished assignments once with a new time and request budget.')]
      : []),
    picture
      ? tr('Each new request receives the shared goal, its brief and the selected picture.')
      : tr('Each new request receives the shared goal and its brief.'),
    ...plan.assignments.map((job, index) => {
      const assignment = tr('Assignment {number}', { number: index + 1 });
      const completed = reused.find((item) => item.assignment === job.id);
      if (completed)
        return [
          assignment,
          tr('Reuse {name} result', { name: completed.name }),
          tr('No request'),
        ].join(' · ');
      const dependencies = job.after.map(
        (id) => plan.assignments.findIndex((item) => item.id === id) + 1,
      );
      const names = destinations(job).map(
        (id) => adapters.find((item) => item.provider.id === id)!.provider.name,
      );
      const selected = assignedEvidence(plan, job);
      return [
        assignment,
        names.join(tr(' or ')),
        selected.length
          ? tr('Evidence {numbers}', { numbers: selected.join(', ') })
          : tr('No text evidence'),
        ...(dependencies.length
          ? [
              dependencies.length === 1
                ? tr('Receives result {number}', { number: dependencies[0] })
                : tr('Receives results {numbers}', { numbers: dependencies.join(', ') }),
            ]
          : []),
      ].join(' · ');
    }),
    tr(
      'Dependent assignments receive the results they review. Approved fallback providers can receive the same input.',
    ),
    tr('Mode · {mode} · Up to {requests} over {minutes} · {concurrency} at once', limits),
    [
      policy.outputTokens
        ? tr('{outputTokens} output tokens total', { outputTokens: policy.outputTokens })
        : tr('Output usage may be unknown'),
      policy.cents
        ? tr('US${amount} limit', { amount: (policy.cents / 100).toFixed(2) })
        : tr('Provider charges may apply without a spending cap'),
    ].join(' · '),
    ...(policy.reservePercent && adapters.some((a) => a.provider.kind === 'codex')
      ? [
          tr('Skip Codex at or below {percent}% remaining or when quota is unknown.', {
            percent: policy.reservePercent,
          }),
        ]
      : []),
    tr('Viewer can return drafts and analysis. File changes and terminal access are unavailable.'),
    retain
      ? tr('Viewer saves this brief, text evidence and results locally. Pictures stay in memory.')
      : tr('Viewer keeps this run in memory until you quit.'),
  ].join('\n');
  if (detail.length > 5500)
    throw new Error('Review fewer providers or shorter endpoints in one run.');
  return detail;
}

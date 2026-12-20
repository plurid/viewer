import {
  assignedEvidence,
  destinations,
  type WorkAttempt,
  type WorkPlan,
} from '../../domain/agents/delegation';
import type { WorkAdapter } from './work-adapter';

export function consent(
  plan: WorkPlan,
  adapters: WorkAdapter[],
  picture: boolean,
  retain: boolean,
  reused: WorkAttempt[],
) {
  const { policy } = plan;
  const detail = [
    'Project · ' + plan.directory,
    'Goal · ' + plan.goal.replace(/\s+/gu, ' ').slice(0, 250),
    ...adapters.map(({ provider: p }) =>
      [p.name, p.model, p.effort, p.endpoint].filter(Boolean).join(' · '),
    ),
    '',
    ...(adapters.some(({ provider }) => provider.kind !== 'model')
      ? [
          'Each installed client uses its signed-in account and contacts its service. The client can write private working data on this Mac.',
        ]
      : []),
    ...(reused.length
      ? ['Retry unfinished assignments once with a new time and request budget.']
      : []),
    'Each new request receives the shared goal, its brief' +
      (picture ? ' and the selected picture.' : '.'),
    ...plan.assignments.map((job, index) => {
      const completed = reused.find((item) => item.assignment === job.id);
      if (completed)
        return 'Assignment ' + (index + 1) + ' · Reuse ' + completed.name + ' result · No request';
      const dependencies = job.after.map(
        (id) => plan.assignments.findIndex((item) => item.id === id) + 1,
      );
      const names = destinations(job).map(
        (id) => adapters.find((item) => item.provider.id === id)!.provider.name,
      );
      const selected = assignedEvidence(plan, job);
      return (
        'Assignment ' +
        (index + 1) +
        ' · ' +
        names.join(' or ') +
        ' · ' +
        (selected.length ? 'Evidence ' + selected.join(', ') : 'No text evidence') +
        (dependencies.length
          ? ' · Receives result' + (dependencies.length > 1 ? 's ' : ' ') + dependencies.join(', ')
          : '')
      );
    }),
    'Dependent assignments receive the results they review. Approved fallback providers can receive the same input.',
    'Mode · ' +
      policy.mode +
      ' · Up to ' +
      policy.calls +
      (policy.calls === 1 ? ' request over ' : ' requests over ') +
      policy.minutes +
      (policy.minutes === 1 ? ' minute · ' : ' minutes · ') +
      policy.concurrency +
      ' at once',
    (policy.outputTokens
      ? policy.outputTokens + ' output tokens total'
      : 'Output usage may be unknown') +
      ' · ' +
      (policy.cents
        ? 'US$' + (policy.cents / 100).toFixed(2) + ' limit'
        : 'Provider charges may apply without a spending cap'),
    ...(policy.reservePercent && adapters.some((a) => a.provider.kind === 'codex')
      ? [
          'Skip Codex at or below ' +
            policy.reservePercent +
            '% remaining or when quota is unknown.',
        ]
      : []),
    'Viewer can return drafts and analysis. File changes and terminal access are unavailable.',
    retain
      ? 'Viewer saves this brief, text evidence and results locally. Pictures stay in memory.'
      : 'Viewer keeps this run in memory until you quit.',
  ].join('\n');
  if (detail.length > 5500)
    throw new Error('Review fewer providers or shorter endpoints in one run.');
  return detail;
}

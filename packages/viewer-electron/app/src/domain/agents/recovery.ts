import {
  assignedEvidence,
  destinations,
  validatePlan,
  type WorkAttempt,
  type WorkPlan,
  type WorkRecord,
  type WorkRequest,
} from './delegation';

type Changes = Extract<WorkRequest, { kind: 'recover' }>['changes'];

/** Only an unchanged set of text inputs can be reused. Decisions and revisions need a new brief. */
export function reusableAnswers(record: WorkRecord): WorkAttempt[] | undefined {
  const { plan, round, state } = record;
  if (
    !['failed', 'stopped', 'limit', 'interrupted'].includes(state) ||
    !record.projectIdentity ||
    record.picture ||
    record.observing ||
    (plan.policy.mode === 'autonomous' && round > 1) ||
    !round ||
    plan.goal !== record.goal ||
    plan.directory !== record.directory ||
    validatePlan(plan)
  )
    return;
  const answers = new Map<string, WorkAttempt>();
  for (const attempt of record.attempts) {
    if (attempt.round !== round || attempt.state !== 'completed') continue;
    const job = plan.assignments.find((item) => item.id === attempt.assignment);
    if (
      !job ||
      !attempt.providerKey ||
      job.role !== attempt.role ||
      !destinations(job).includes(attempt.provider) ||
      answers.has(job.id) ||
      attempt.answer?.outcome !== 'complete' ||
      attempt.answer.citations.some((number) => !assignedEvidence(plan, job).includes(number))
    )
      return;
    answers.set(job.id, attempt);
  }
  if (!answers.size || answers.size === plan.assignments.length) return;
  for (const job of plan.assignments) {
    if (answers.has(job.id) && job.after.some((id) => !answers.has(id))) return;
  }
  return [...answers.values()];
}

export function recoveryPlan(record: WorkRecord, changes: Changes) {
  const answers = reusableAnswers(record);
  if (!answers) throw new Error('Review a new brief to continue this run.');
  const replacements = new Map(changes.map((item) => [item.assignment, item.provider]));
  if (replacements.size !== changes.length) throw new Error('Choose one provider per assignment.');
  const assignments = record.plan.assignments.map((job) => {
    const completed = answers.find((item) => item.assignment === job.id);
    if (completed) return { ...job, provider: completed.provider, fallback: undefined };
    const provider = replacements.get(job.id) ?? job.provider;
    replacements.delete(job.id);
    return { ...job, provider, fallback: undefined };
  });
  if (replacements.size) throw new Error('Only unfinished assignments can be reassigned.');
  const plan: WorkPlan = {
    ...record.plan,
    assignments,
    policy: { ...record.plan.policy, mode: 'batch', rounds: 1, retries: 0 },
  };
  const problem = validatePlan(plan);
  if (problem) throw new Error(problem);
  const reused = answers.map(({ usage: _usage, ...item }) => ({ ...item, round: 1, reused: true }));
  return { plan, reused };
}

/** Score the planned viewing tasks, including those a reader or test interruption left unfinished. */
export interface ViewingTask {
  id: string;
  audience: string;
  weight: number;
  maxMs: number;
  repetitions: number;
}
export interface ViewingResult {
  id: string;
  attempt: number;
  elapsedMs: number;
  rendered: boolean;
  verified: boolean;
}
interface Group {
  passed: number;
  planned: number;
  passedWeight: number;
  weight: number;
  percent: number;
}

function verdict(task: ViewingTask, runs: ViewingResult[]) {
  if (runs.some((r) => !r.rendered)) return 'render';
  if (runs.some((r) => !r.verified)) return 'content';
  if (runs.some((r) => r.elapsedMs > task.maxMs)) return 'slow';
  return runs.length === task.repetitions ? 'pass' : 'missing';
}

export function scorePreviews(
  plan: readonly ViewingTask[],
  observations: readonly ViewingResult[],
) {
  const records = new Map<string, { task: ViewingTask; trials: Map<number, ViewingResult> }>();
  const validKey = (key: string) => /^[a-z0-9][a-z0-9-]{0,80}$/u.test(key);
  const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
  for (const task of plan) {
    if (
      !validKey(task.id) ||
      !validKey(task.audience) ||
      records.has(task.id) ||
      !positive(task.weight) ||
      !positive(task.repetitions) ||
      !positive(task.maxMs)
    )
      throw new Error('Invalid viewing task ' + task.id);
    records.set(task.id, { task, trials: new Map() });
  }
  for (const trial of observations) {
    const record = records.get(trial.id);
    if (
      !record ||
      !positive(trial.attempt) ||
      trial.attempt > record.task.repetitions ||
      record.trials.has(trial.attempt) ||
      !Number.isFinite(trial.elapsedMs) ||
      trial.elapsedMs < 0 ||
      typeof trial.rendered !== 'boolean' ||
      typeof trial.verified !== 'boolean'
    )
      throw new Error('Invalid observation for ' + trial.id);
    record.trials.set(trial.attempt, trial);
  }
  const groups: Record<string, Group> = Object.create(null);
  const tasks = Array.from(records.values(), ({ task, trials }) => {
    const runs = Array.from(trials.values()),
      result = verdict(task, runs);
    const group = (groups[task.audience] ??= {
      passed: 0,
      planned: 0,
      passedWeight: 0,
      weight: 0,
      percent: 0,
    });
    group.planned++;
    group.weight += task.weight;
    if (!Number.isSafeInteger(group.weight)) throw new Error('The task weights are too large.');
    if (result === 'pass') {
      group.passed++;
      group.passedWeight += task.weight;
    }
    group.percent = 100 * (group.passedWeight / group.weight);
    return { id: task.id, verdict: result, runs };
  });
  return { groups, tasks };
}

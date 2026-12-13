import { it, expect } from 'vitest';
import { suggestAssignments } from '../src/domain/agents/assignment-suggestion';
import type { WorkProvider } from '../src/domain/agents/delegation';
const workers: WorkProvider[] = (['codex', 'claude', 'agy', 'model'] as const).map((kind) => ({
  id: 'worker:' + kind,
  kind,
  name: kind === 'model' ? 'Local Model' : kind,
  model: 'fixture',
  endpoint: 'test',
  images: false,
  outputLimit: false,
  costLimit: false,
}));
it('turns the named tasks into independent work and a separate review in one bounded batch', () => {
  const goal =
    'Continue Viewer and Procad. Give UI to Claude, independent verification to Codex and visual exploration to AGY. Stop after this batch and show results.';
  const suggestion = suggestAssignments(goal, workers)!;
  expect(suggestion.batch).toBe(true);
  expect(suggestion.jobs).toEqual([
    { id: 'step1', provider: 'worker:claude', brief: 'UI', role: 'work', after: [] },
    { id: 'step2', provider: 'worker:agy', brief: 'visual exploration', role: 'work', after: [] },
    {
      id: 'step3',
      provider: 'worker:codex',
      brief: 'independent verification',
      role: 'review',
      after: ['step1', 'step2'],
    },
  ]);
});
it('supports dictation, explicit model names and ordinary punctuation', () => {
  const jobs = suggestAssignments(
    'Ask Claude Code to draft, explain the totals and Codex to check them.',
    workers,
  )?.jobs;
  expect(jobs?.map((job) => job.brief)).toEqual(['draft, explain the totals', 'check them']);
  expect(jobs?.[1]?.role).toBe('review');
  expect(
    suggestAssignments('Local Model: group the records.\nAntigravity: verify.', workers)?.jobs.map(
      (job) => job.provider,
    ),
  ).toEqual(['worker:model', 'worker:agy']);
});
it('leaves unavailable or ambiguous destinations unresolved and ignores plain mentions', () => {
  const assignments = suggestAssignments(
    'Claude, prepare a note. Codex, check it.',
    workers.slice(1),
  )?.jobs;
  expect(assignments?.[1]?.provider).toBe('');
  expect(
    suggestAssignments('Local Model: calculate totals.', [
      ...workers,
      { ...workers[3]!, id: 'two' },
    ])?.jobs[0]?.provider,
  ).toBe('');
  expect(suggestAssignments('We use Codex and Claude daily.', workers)).toBeUndefined();
  expect(suggestAssignments('This asks about Codex.', workers)).toBeUndefined();
});

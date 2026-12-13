import { describe, expect, it } from 'vitest';
import {
  defaultPolicy,
  validatePlan,
  workRequestSchema,
  type WorkPlan,
} from '../src/domain/agents/delegation';

export const plan: WorkPlan = {
  directory: '/Projects/Alpha',
  goal: 'Check the delivery',
  policy: defaultPolicy,
  evidence: [{ name: 'Parts', text: 'Four pieces' }],
  assignments: [
    { id: 'draft', provider: 'one', role: 'work', brief: 'Count parts', after: [] },
    { id: 'check', provider: 'two', role: 'review', brief: 'Verify counts', after: ['draft'] },
  ],
};

describe('reviewing assignments', () => {
  it('starts with one explicitly approved batch and distinguishes observation from delegation', () => {
    expect(defaultPolicy.mode).toBe('batch');
    expect(validatePlan(plan)).toBeUndefined();
    expect(validatePlan({ ...plan, policy: { ...defaultPolicy, mode: 'observe' } })).toMatch(
      /observ/i,
    );
    expect(validatePlan({ ...plan, policy: { ...defaultPolicy, mode: 'assist' } })).toMatch(/one/i);
    expect(
      validatePlan({
        ...plan,
        policy: { ...defaultPolicy, mode: 'assist' },
        assignments: plan.assignments.slice(0, 1),
      }),
    ).toBeUndefined();
  });
  it('requires an independent reviewer, orders only known dependencies and rejects cycles', () => {
    const [work, review] = plan.assignments;
    for (const [changes, reason] of [
      [{ id: 'draft' }, /unique/i],
      [{ after: ['missing'] }, /unknown/i],
      [{ after: [] }, /review/i],
      [{ provider: 'one' }, /different/i],
      [{ fallback: 'one' }, /different/i],
    ] as const) {
      expect(
        validatePlan({
          ...plan,
          assignments: [
            work!,
            {
              ...review!,
              ...changes,
              after: 'after' in changes ? [...changes.after] : review!.after,
            },
          ],
        }),
      ).toMatch(reason);
    }
    expect(
      validatePlan({ ...plan, assignments: [{ ...work!, after: ['check'] }, review!] }),
    ).toMatch(/cycle/i);
    expect(
      validatePlan({
        ...plan,
        policy: { ...defaultPolicy, mode: 'autonomous' },
        assignments: [work!],
      }),
    ).toMatch(/review/i);
  });
  it('rejects executable controls, hidden context, empty runs and excessive limits at entry', () => {
    for (const change of [
      { directory: '..' },
      { goal: '  ' },
      { assignments: [] },
      { policy: { ...defaultPolicy, minutes: 9999 } },
      { assignments: [{ ...plan.assignments[0], shell: 'false' }] },
      { agentApproved: true },
      { evidence: [{ name: 'Parts', path: '/unreviewed', text: '' }] },
    ])
      expect(
        workRequestSchema.safeParse({ kind: 'start', plan: { ...plan, ...change } }).success,
      ).toBe(false);
    expect(workRequestSchema.parse({ kind: 'start', plan })).toMatchObject({ plan });
  });
});

it('prevents leaking excluded excerpts through dependencies and revision feedback', () => {
  const scoped = (recipients: string[], mode: 'autonomous' | 'batch' = 'batch') =>
    validatePlan({
      ...plan,
      policy: { ...defaultPolicy, mode },
      evidence: [{ ...plan.evidence[0]!, recipients }],
    });
  expect(scoped(['check'])).toBeUndefined();
  expect(scoped(['draft', 'check'], 'autonomous')).toBeUndefined();
  expect(scoped(['draft'])).toMatch(/results/);
  expect(scoped(['check'], 'autonomous')).toMatch(/feedback/);
  expect(scoped(['gone'])).toMatch(/assignment/);
  expect(scoped([])).toMatch(/assignment/);
});

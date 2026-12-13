import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred } from './support/deferred';
import { defaultPolicy, type WorkPlan } from '../src/domain/agents/delegation';
import { AgentRun } from '../src/desktop/agents/agent-run';
import {
  RetryableRequest,
  workInput,
  type WorkAdapter,
  type WorkTurn,
} from '../src/desktop/agents/work-adapter';
const result = (text: string, outcome = 'complete') => ({
  answer: { text, outcome, citations: [1] },
});
const plan = (overrides: Partial<WorkPlan> = {}): WorkPlan => ({
  directory: '/project',
  goal: 'Check the delivery',
  policy: { ...defaultPolicy },
  evidence: [{ name: 'Parts', text: 'Four pieces' }],
  assignments: [
    { id: 'draft', provider: 'one', role: 'work', brief: 'Count', after: [] },
    { id: 'cost', provider: 'one', role: 'work', brief: 'Sum', after: [] },
    { id: 'check', provider: 'two', role: 'review', brief: 'Verify counts', after: ['draft'] },
  ],
  ...overrides,
});
function adapter(id: string, execute: WorkAdapter['execute']): WorkAdapter {
  return {
    provider: {
      id,
      kind: 'model',
      name: id,
      model: id,
      endpoint: 'https://example.test',
      images: true,
      costLimit: true,
      outputLimit: true,
    },
    execute,
  };
}
function run(input: WorkPlan, execute: WorkAdapter['execute']) {
  return new AgentRun(
    input,
    ['one', 'two', 'three'].map((id) => adapter(id, execute)),
    () => {},
  );
}
afterEach(() => vi.useRealTimers());
describe('supervised runs', () => {
  it('runs independent work in parallel, sends only requested results for review and stops at one batch', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls: WorkTurn[] = [];
    const worker = run(plan(), async (turn) => {
      calls.push(turn);
      if (turn.assignment.role === 'work') await pending;
      return result(turn.assignment.id, turn.assignment.role === 'review' ? 'revise' : 'complete');
    });
    const done = worker.start();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(worker.read().state).toBe('running');
    release();
    await done;
    expect(calls.map((c) => c.assignment.id)).toEqual(['draft', 'cost', 'check']);
    expect(calls[2]?.dependencies.map((d) => d.answer.text)).toEqual(['draft']);
    expect(worker.read()).toMatchObject({ state: 'question', calls: 3, round: 1 });
  });
  it('interrupts active requests and ignores late replies while preventing any new turns', async () => {
    const started: AbortSignal[] = [];
    let finish!: (value: ReturnType<typeof result>) => void;
    const pending = new Promise<ReturnType<typeof result>>((r) => {
      finish = r;
    });
    const worker = run(
      plan({ policy: { ...defaultPolicy, concurrency: 1 } }),
      async (_, signal) => {
        started.push(signal);
        return pending;
      },
    );
    const done = worker.start();
    await vi.waitFor(() => expect(started).toHaveLength(1));
    worker.stop();
    await done;
    expect(started[0]?.aborted).toBe(true);
    finish(result('too late'));
    expect(worker.read()).toMatchObject({
      state: 'stopped',
      calls: 1,
      attempts: [{ state: 'stopped' }],
    });
    expect(worker.read().attempts[0]?.answer).toBeUndefined();
  });
  it('only retries a transient provider failure on the reviewed fallback and reserves each call', async () => {
    const job = { ...plan().assignments[0]!, fallback: 'three' };
    const worker = run(
      plan({
        assignments: [job],
        policy: {
          ...defaultPolicy,
          mode: 'batch',
          retries: 1,
          calls: 2,
          outputTokens: 1000,
          cents: 100,
        },
      }),
      async (turn) => {
        expect(turn.maxOutputTokens).toBe(500);
        expect(turn.maxCents).toBe(50);
        if (turn.providerID === 'one') throw new RetryableRequest('Quota reached.');
        return result('Fallback result');
      },
    );
    await worker.start();
    expect(worker.read()).toMatchObject({
      state: 'completed',
      calls: 2,
      attempts: [
        { state: 'failed', provider: 'one' },
        { state: 'completed', provider: 'three' },
      ],
    });
  });
});

it('revises only the questioned branch and repeats its verification without rerunning independent work', async () => {
  const seen: WorkTurn[] = [];
  const worker = run(plan({ policy: { ...defaultPolicy, mode: 'autonomous' } }), async (turn) => {
    seen.push(turn);
    return turn.assignment.role === 'review' && seen.length === 3
      ? result('Unit missing', 'revise')
      : result('Counted');
  });
  await worker.start();
  expect(worker.read()).toMatchObject({ state: 'completed', round: 2, calls: 5 });
  expect(seen.map((t) => t.assignment.id)).toEqual(['draft', 'cost', 'check', 'draft', 'check']);
  expect(seen[3]?.feedback?.map((f) => f.text)).toEqual(['Counted', 'Unit missing']);
});
it('finishes a requested batch without beginning any revisions', async () => {
  let release!: (value: ReturnType<typeof result>) => void;
  const wait = new Promise<ReturnType<typeof result>>((r) => {
    release = r;
  });
  const worker = run(plan({ policy: { ...defaultPolicy, mode: 'autonomous' } }), async (turn) =>
    turn.assignment.role === 'review' ? wait : result('Draft'),
  );
  const done = worker.start();
  worker.finish();
  release(result('Missing piece', 'revise'));
  await done;
  expect(worker.read()).toMatchObject({ state: 'question', calls: 3, finishing: true, round: 1 });
});
it('enforces time, retry and request limits even with no usage information', async () => {
  vi.useFakeTimers();
  const one = plan().assignments[0]!;
  const worker = run(
    plan({ assignments: [one], policy: { ...defaultPolicy, retries: 1, calls: 1 } }),
    async () => {
      throw new RetryableRequest('Unavailable.');
    },
  );
  await worker.start();
  expect(worker.read()).toMatchObject({ state: 'limit', calls: 1 });
  const timeout = run(
    plan({ policy: { ...defaultPolicy, minutes: 1 } }),
    () => new Promise(() => {}),
  );
  const done = timeout.start();
  await vi.advanceTimersByTimeAsync(60001);
  await done;
  expect(timeout.read()).toMatchObject({
    state: 'limit',
    attempts: [{ state: 'stopped' }, { state: 'stopped' }],
  });
});
it('stays idle until new steward evidence arrives, and never accepts updates after stopping', async () => {
  const turns: WorkTurn[] = [];
  const worker = run(
    plan({ policy: { ...defaultPolicy, mode: 'steward', rounds: 2 } }),
    async (turn) => {
      turns.push(turn);
      return result('ok');
    },
  );
  await worker.start();
  expect(worker.read()).toMatchObject({ state: 'watching', calls: 3 });
  await worker.update([{ name: 'Parts', text: 'Five pieces' }]);
  expect(turns.at(-1)?.evidence[0]?.text).toBe('Five pieces');
  expect(worker.read()).toMatchObject({ state: 'completed', calls: 6 });
  expect(() => worker.update([])).toThrow();
});
it('forbids retries for rejected permission, fabricated citations or proposals to run commands', async () => {
  for (const execute of [
    async () => {
      throw new Error('confidential text');
    },
    async () => ({ answer: { text: 'yes', outcome: 'complete', citations: [3] } }),
    async () => ({
      answer: { text: 'yes', outcome: 'complete', citations: [], command: 'do something' },
    }),
  ]) {
    const one = plan().assignments[0]!;
    const worker = run(
      plan({ assignments: [one], policy: { ...defaultPolicy, retries: 1 } }),
      execute,
    );
    await worker.start();
    expect(worker.read()).toMatchObject({ state: 'failed', calls: 1 });
    expect(JSON.stringify(worker.read())).not.toContain('confidential text');
  }
});

it('keeps the original source for each steward answer and blocks stale evidence', async () => {
  const input = plan({
    assignments: plan().assignments.slice(0, 1),
    policy: { ...defaultPolicy, mode: 'steward', rounds: 2 },
  });
  const worker = run(input, async (turn) => result(turn.evidence[0]!.text));
  await worker.start();
  expect(worker.read().state).toBe('watching');
  await worker.update([{ name: 'Latest', text: 'Five pieces' }]);
  expect(worker.read().state).toBe('completed');
  expect(worker.read().earlierEvidence).toEqual([{ round: 1, evidence: input.evidence }]);
  expect(worker.read().plan.evidence[0]?.name).toBe('Latest');
  expect(() => worker.update([])).toThrow();
});

it('delivers the exact evidence allowed per assignment and keeps original citation numbers without any private links', async () => {
  const jobs = plan().assignments.slice(0, 2);
  const seen: WorkTurn[] = [];
  const worker = run(
    plan({
      assignments: jobs,
      evidence: [
        {
          name: 'Estimate',
          text: 'Four pieces',
          recipients: ['draft'],
          session: { id: crypto.randomUUID(), updated: 100, sequence: 1 },
        },
        { name: 'Invoice', text: 'Forty pounds', recipients: ['cost'] },
      ],
    }),
    async (turn) => {
      seen.push(turn);
      return {
        answer: {
          outcome: 'complete',
          text: 'Ready',
          citations: [turn.assignment.id === 'draft' ? 1 : 2],
        },
      };
    },
  );
  await worker.start();
  expect(worker.read().state).toBe('completed');
  expect(seen[0]?.evidence).toEqual([{ name: 'Estimate', text: 'Four pieces' }]);
  expect(seen[1]?.evidence).toEqual([{ name: 'Invoice', text: 'Forty pounds' }]);
  expect(workInput(seen[1]!).evidence).toEqual([
    { number: 2, name: 'Invoice', text: 'Forty pounds' },
  ]);
});
it('refuses a citation to evidence the assignment was never given', async () => {
  const worker = run(
    plan({
      assignments: plan().assignments.slice(0, 2),
      evidence: [{ name: 'Secret', text: 'Private', recipients: ['cost'] }],
    }),
    async () => result('First'),
  );
  await worker.start();
  expect(worker.read().state).toBe('failed');
});

it('starts verification as soon as the answer it checks arrives, keeping the other lane busy', async () => {
  const wait = deferred();
  const calls: string[] = [];
  const worker = run(plan(), async ({ assignment: { id } }) => {
    calls.push(id);
    if (id === 'cost') await wait.promise;
    return result(id);
  });
  const done = worker.start();
  try {
    await vi.waitFor(() => expect(calls).toEqual(['draft', 'cost', 'check']));
    expect(worker.read().state).toBe('running');
  } finally {
    wait.resolve();
    await done;
  }
  expect(worker.read()).toMatchObject({ state: 'completed', calls: 3 });
});

it('pauses dispatch on a question and keeps answers from work already in progress', async () => {
  const input = plan();
  input.assignments.push({ ...input.assignments[0]!, id: 'later' });
  const worker = run(input, async ({ assignment: { id } }) =>
    result(id, id === 'cost' ? 'question' : 'complete'),
  );
  await worker.start();
  expect(worker.read()).toMatchObject({ state: 'question', calls: 2 });
  expect(worker.read().attempts.map((a) => a.answer?.text)).toEqual(['draft', 'cost']);
});

it('keeps already reserved results when a retry would exceed the request budget', async () => {
  const wait = deferred();
  const input = plan({ policy: { ...defaultPolicy, retries: 1, calls: 2 } });
  input.assignments = input.assignments.slice(0, 2);
  const worker = run(input, async ({ assignment: { id } }) => {
    if (id === 'cost') throw new RetryableRequest('Unavailable.');
    await wait.promise;
    return result(id);
  });
  const done = worker.start();
  try {
    await vi.waitFor(() => expect(worker.read().attempts[1]?.state).toBe('failed'));
    expect(worker.read().attempts[0]?.state).toBe('running');
  } finally {
    wait.resolve();
    await done;
  }
  expect(worker.read()).toMatchObject({ state: 'limit', calls: 2 });
  expect(worker.read().attempts[0]?.answer?.text).toBe('draft');
});

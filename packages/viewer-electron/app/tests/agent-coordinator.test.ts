import { loadCatalog } from '@/domain/language/languages';
import { setCatalog } from '@/domain/language/text';
import { entryForScan } from '@/desktop/files/filesystem';
import { sourceVersion } from '@/domain/files/inspection';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { temporaryRoot } from '@tools/temporary';
import { AgentCoordinator } from '@/desktop/agents/coordinator';
import { blankMemory, defaultPolicy, type WorkPlan } from '@/domain/agents/delegation';
import { WorkProblem, type WorkAdapter } from '@/desktop/agents/work-adapter';

async function setup() {
  const data = await realpath(await temporaryRoot('viewer-work-'));
  const directory = path.join(data, 'Project');
  await mkdir(directory);
  const execute = vi.fn<WorkAdapter['execute']>(async () => ({
    answer: { text: 'Here are the changes', outcome: 'complete', citations: [1] },
  }));
  const adapter: WorkAdapter = {
    provider: {
      id: 'test',
      name: 'Review',
      model: 'fixture',
      kind: 'model',
      endpoint: 'https://example.test',
      images: true,
      costLimit: false,
      outputLimit: true,
    },
    execute,
  };
  const confirm = vi.fn(async (_owner: number, _detail: string) => true);
  const changed = vi.fn();
  const currentSession = vi.fn(async () => true);
  const open = () =>
    new AgentCoordinator(data, {
      confirm,
      changed,
      currentSession,
      person: (owner) => owner === 1,
      adapters: async () => [structuredCloneProvider()],
      access: async () => {},
    });
  function structuredCloneProvider() {
    return { ...adapter, provider: { ...adapter.provider } };
  }
  const plan: WorkPlan = {
    directory,
    goal: 'Summarize',
    policy: defaultPolicy,
    assignments: [{ id: 'one', provider: 'test', role: 'work', brief: 'Count', after: [] }],
    evidence: [{ name: 'Quote', text: 'Sensitive input' }],
  };
  return { open, plan, directory, data, execute, adapter, confirm, changed, currentSession };
}
it('requires a current person and a single native review, rejects a switched endpoint and honors stop during review', async () => {
  const { open, plan, confirm, execute, adapter } = await setup();
  const service = open();
  const start = () => service.request({ kind: 'start', plan }, 1);
  await expect(service.request({ kind: 'start', plan }, 2)).rejects.toThrow(/person/);
  expect(confirm).not.toHaveBeenCalled();
  confirm.mockResolvedValueOnce(false);
  expect(await start()).toEqual({ kind: 'cancelled' });
  confirm.mockImplementationOnce(async () => {
    adapter.provider.endpoint = 'https://changed.test';
    return true;
  });
  await expect(start()).rejects.toThrow(/changed/i);
  confirm.mockImplementationOnce(async () => {
    await service.request({ kind: 'stop-all' }, 1);
    return true;
  });
  expect(await start()).toEqual({ kind: 'cancelled' });
  expect(execute).not.toHaveBeenCalled();
  expect(confirm.mock.calls[0]?.[1]).toContain('https://example.test');
  await service.close();
});
it('keeps global and project defaults separate, remembers decisions and rejects stale edits', async () => {
  const { open, directory, execute } = await setup();
  const service = open();
  await service.request(
    { kind: 'defaults', revision: 0, policy: { ...defaultPolicy, mode: 'assist' } },
    1,
  );
  await service.request(
    { kind: 'defaults', directory, revision: 1, policy: { ...defaultPolicy, minutes: 20 } },
    1,
  );
  await expect(
    service.request({ kind: 'remember', directory, revision: 1, memory: blankMemory }, 1),
  ).rejects.toThrow(/changed/i);
  await service.request(
    {
      kind: 'remember',
      directory,
      revision: 2,
      memory: { ...blankMemory, decisions: 'Review amounts separately' },
    },
    1,
  );
  await service.close();
  const second = open();
  expect(await second.request({ kind: 'status', directory }, 1)).toMatchObject({
    revision: 3,
    memory: { decisions: 'Review amounts separately' },
    global: { mode: 'assist' },
    project: { mode: 'batch', minutes: 20 },
    runs: [],
  });
  expect(execute).not.toHaveBeenCalled();
  await second.close();
});
it('restores a saved run as interrupted, never replays requests, and does not persist unselected evidence', async () => {
  const { open, plan, directory, data, execute } = await setup();
  const service = open();
  execute.mockImplementationOnce(() => new Promise(() => {}));
  const initial = await service.request({ kind: 'start', plan, retain: true }, 1);
  if (initial.kind !== 'run') throw new Error('Expected run');
  await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
  await service.close();
  const restored = open();
  const resumed = await restored.request({ kind: 'read', id: initial.run.id }, 1);
  expect(resumed).toMatchObject({
    run: { state: 'interrupted', attempts: [{ state: 'stopped' }] },
  });
  expect(execute).toHaveBeenCalledTimes(1);
  await restored.request(
    { kind: 'start', plan: { ...plan, evidence: [{ name: 'Private', text: 'Never saved' }] } },
    1,
  );
  await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
  await restored.close();
  const last = open();
  expect(await last.request({ kind: 'status', directory }, 1)).toMatchObject({
    runs: [{ id: initial.run.id, state: 'interrupted' }],
  });
  expect(await readFile(path.join(data, 'agent-work-v1.json'), 'utf8')).not.toContain(
    'Never saved',
  );
  await last.close();
});

it('shows managed work alongside project sessions, with results and no authority to restart', async () => {
  const { AgentSessions } = await import('@/desktop/agents/sessions');
  const { open, plan, directory, data, execute } = await setup();
  const service = open();
  const sessions = new AgentSessions(data, () => {}, undefined, service);
  const started = await service.request({ kind: 'start', plan }, 1);
  if (started.kind !== 'run') throw new Error('Expected run');
  await vi.waitFor(async () =>
    expect(await sessions.request({ kind: 'list', directory }, 1)).toMatchObject({
      sessions: [{ id: started.run.id, work: true, status: 'done' }],
    }),
  );
  expect(await sessions.request({ kind: 'read', id: started.run.id }, 1)).toMatchObject({
    session: {
      entries: [
        { role: 'user', text: 'Summarize' },
        { role: 'assistant', text: expect.stringContaining('Here are the changes') },
      ],
    },
  });
  expect(execute).toHaveBeenCalledTimes(1);
  await service.close();
});

it('finishes only the visible batches and leaves later or unrelated runs alone', async () => {
  const { open, plan, execute } = await setup();
  const service = open();
  plan.policy = { ...defaultPolicy, mode: 'steward' };
  const ids: string[] = [];
  for (const goal of ['Design', 'Parts', 'Delivery']) {
    const reply = await service.request({ kind: 'start', plan: { ...plan, goal } }, 1);
    if (reply.kind !== 'run') throw new Error('Expected to start.');
    ids.push(reply.run.id);
  }
  await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(3));
  const request = { kind: 'finish-batches' as const, ids: ids.slice(0, 2) };
  await expect(service.request(request, 5)).rejects.toThrow(/person/);
  await service.request(request, 1);
  await vi.waitFor(() => expect(service.activeCount).toBe(1));
  expect(await service.request({ kind: 'read', id: ids[2]! }, 1)).toMatchObject({
    run: { state: 'watching' },
  });
  await service.close();
});

it('reports observed provider usage without exposing source text and excludes reused answers from totals', async () => {
  const { open, plan, execute, adapter } = await setup();
  plan.assignments.push({ ...plan.assignments[0]!, id: 'later', after: ['one'] });
  execute
    .mockResolvedValueOnce({
      answer: { outcome: 'complete', text: 'Counted 12.', citations: [1] },
      usage: { remainingPercent: 9, resetAt: 123000, outputTokens: 25, inputTokens: 125, cents: 3 },
    })
    .mockRejectedValueOnce(new Error('Offline'));
  const service = open();
  const first = await service.request({ kind: 'start', plan }, 1);
  if (first.kind !== 'run') throw new Error('Expected run');
  await vi.waitFor(() => expect(service.activeCount).toBe(0));
  const previous = await service.request({ kind: 'read', id: first.run.id }, 1);
  if (previous.kind !== 'run') throw new Error('Expected the original record');
  adapter.provider.model = 'fixture-v2';
  await service.request(
    { kind: 'recover', id: first.run.id, updated: previous.run.updated, changes: [] },
    1,
  );
  await vi.waitFor(() => expect(service.activeCount).toBe(0));
  const status = await service.request({ kind: 'status' }, 1);
  if (status.kind !== 'status') throw new Error('Expected status');
  const latest = status.runs[0]!;
  expect(latest.activity).toEqual([
    expect.objectContaining({ name: 'Review', calls: 1, missing: 1 }),
  ]);
  expect(status.runs[1]?.activity).toEqual([
    expect.objectContaining({
      name: 'Review',
      calls: 2,
      missing: 1,
      remainingPercent: 9,
      resetAt: 123000,
      measuredAt: expect.any(Number),
      inputTokens: 125,
      outputTokens: 25,
      cents: 3,
    }),
  ]);
  expect(latest.activity?.[0]?.key).not.toEqual(status.runs[1]?.activity?.[0]?.key);
  expect(JSON.stringify(status.runs)).not.toMatch(/Counted 12|Sensitive input|https:\/\/example/);
  await service.close();
});

it('words the limits of a review for one request or minute and for several', async () => {
  const { open, plan, confirm } = await setup();
  const service = open();
  confirm.mockResolvedValue(false);
  await service.request({ kind: 'start', plan }, 1);
  expect(confirm.mock.calls[0]?.[1]).toContain(
    'Mode · Batch · Up to 8 requests over 10 minutes · 2 at once',
  );
  await service.request(
    {
      kind: 'start',
      plan: { ...plan, policy: { ...defaultPolicy, calls: 1, minutes: 1, concurrency: 1 } },
    },
    1,
  );
  expect(confirm.mock.calls[1]?.[1]).toContain(
    'Mode · Batch · Up to 1 request over 1 minute · 1 at once',
  );
  await service.close();
});

it('asks in the interface’s language before anything is sent', async () => {
  const { open, plan, confirm } = await setup();
  const service = open();
  confirm.mockResolvedValue(false);
  setCatalog(await loadCatalog('ro'));
  try {
    await service.request({ kind: 'start', plan }, 1);
  } finally {
    setCatalog();
  }
  const asked = confirm.mock.calls[0]?.[1];
  expect(asked).toContain('Mod · Lot · Cel mult 8 cereri în 10 minute · 2 simultan');
  expect(asked).toContain('Însărcinarea 1 · ');
  expect(asked).not.toMatch(/\b(Each|Viewer can|Assignment|Provider|request)\b/);
  await service.close();
});

it('keeps what a failed request used beside its fixed explanation', async () => {
  const { open, plan, execute } = await setup();
  const explanation =
    'The answer was cut off at this run’s output limit. Raise Output tokens and run it again.';
  execute.mockRejectedValueOnce(
    new WorkProblem(explanation, { inputTokens: 848, outputTokens: 256 }),
  );
  const service = open();
  const started = await service.request({ kind: 'start', plan }, 1);
  if (started.kind !== 'run') throw new Error('Expected run');
  await vi.waitFor(() => expect(service.activeCount).toBe(0));
  const read = await service.request({ kind: 'read', id: started.run.id }, 1);
  if (read.kind !== 'run') throw new Error('Expected the record');
  expect(read.run.state).toBe('failed');
  expect(read.run.detail).toBe(explanation);
  expect(read.run.attempts).toEqual([
    expect.objectContaining({
      state: 'failed',
      detail: explanation,
      usage: { inputTokens: 848, outputTokens: 256 },
    }),
  ]);
  expect(execute).toHaveBeenCalledOnce();
  await service.close();
});

it('retries only unfinished assignments from a saved run and reviews a replacement provider', async () => {
  const { open, plan, execute, confirm, adapter } = await setup();
  plan.assignments.push({
    id: 'check',
    role: 'work',
    provider: 'test',
    after: ['one'],
    brief: 'Check the outcome',
  });
  execute
    .mockResolvedValueOnce({
      answer: { outcome: 'complete', text: 'Counted 12.', citations: [1] },
      usage: { outputTokens: 9 },
    })
    .mockRejectedValueOnce(new Error('Offline'));
  const service = open();
  const first = await service.request({ kind: 'start', plan, retain: true }, 1);
  if (first.kind !== 'run') throw new Error('Expected run');
  const id = first.run.id;
  await vi.waitFor(async () =>
    expect(await service.request({ kind: 'read', id }, 1)).toMatchObject({
      run: { state: 'failed' },
    }),
  );
  await service.close();
  const restored = open();
  const report = await restored.request({ kind: 'read', id }, 1);
  if (report.kind !== 'run') throw new Error('Expected run');
  const request = {
    kind: 'recover' as const,
    id,
    updated: report.run.updated,
    changes: [{ assignment: 'check', provider: 'other' }],
    retain: false,
  };
  Object.assign(adapter.provider, { id: 'other', name: 'Reserve', model: 'alternate' });
  await expect(restored.request(request, 2)).rejects.toThrow(/person/);
  await expect(restored.request({ ...request, updated: 0 }, 1)).rejects.toThrow(/changed/);
  await expect(
    restored.request({ ...request, changes: [{ assignment: 'one', provider: 'other' }] }, 1),
  ).rejects.toThrow(/unfinished/i);
  await expect(
    restored.request({ ...request, answers: [] } as typeof request, 1),
  ).rejects.toThrow();
  expect(confirm).toHaveBeenCalledTimes(1);
  confirm.mockResolvedValueOnce(false);
  expect(await restored.request(request, 1)).toEqual({ kind: 'cancelled' });
  expect(confirm.mock.calls.at(-1)?.[1]).toMatch(/Assignment 1 · Reuse/);
  expect(confirm.mock.calls.at(-1)?.[1]).toMatch(
    /Assignment 2 · Reserve · Evidence 1 · Receives result 1/,
  );
  expect(confirm.mock.calls.at(-1)?.[1]).not.toContain('Counted 12.');
  expect(execute).toHaveBeenCalledTimes(2);
  const retry = await restored.request(request, 1);
  if (retry.kind !== 'run') throw new Error('Expected run');
  expect(retry.run.id).not.toBe(id);
  await vi.waitFor(async () =>
    expect(await restored.request({ kind: 'read', id: retry.run.id }, 1)).toMatchObject({
      run: {
        calls: 1,
        state: 'completed',
        attempts: [
          { assignment: 'one', reused: true, answer: { text: 'Counted 12.' } },
          { assignment: 'check', provider: 'other', state: 'completed' },
        ],
      },
    }),
  );
  expect(retry.run.attempts[0]?.usage).toBeUndefined();
  expect(execute).toHaveBeenCalledTimes(3);
  expect(execute.mock.calls.at(-1)?.[0].dependencies).toEqual([
    { id: 'one', answer: { outcome: 'complete', text: 'Counted 12.', citations: [1] } },
  ]);
  expect(await restored.request({ kind: 'read', id }, 1)).toEqual(report);
  await restored.close();
});

it('rechecks linked files after approval and before each dependent request', async () => {
  const { open, plan, execute, confirm, directory } = await setup();
  const file = path.join(directory, 'Forecast.txt');
  await writeFile(file, 'Four units', { flag: 'wx' });
  const source = async () => ({
    path: file,
    version: sourceVersion(await entryForScan(file)),
    quote: '' as const,
    anchor: { kind: 'text' as const, line: 1, start: 0, end: 4 },
  });
  const service = open();
  plan.evidence[0]!.source = await source();
  confirm.mockImplementationOnce(async () => {
    await writeFile(file, 'Seven units in total');
    return true;
  });
  await expect(service.request({ kind: 'start', plan }, 1)).rejects.toThrow(/file changed/i);
  expect(execute).not.toHaveBeenCalled();
  plan.evidence[0]!.source = await source();
  plan.assignments.push({ ...plan.assignments[0]!, id: 'later', after: ['one'] });
  execute.mockImplementationOnce(async () => {
    await writeFile(file, 'A revised statement');
    return { answer: { text: 'Ready', outcome: 'complete', citations: [1] } };
  });
  const started = await service.request({ kind: 'start', plan }, 1);
  if (started.kind !== 'run') throw new Error('Expected to start.');
  await vi.waitFor(() => expect(service.activeCount).toBe(0));
  const result = await service.request({ kind: 'read', id: started.run.id }, 1);
  expect(result).toMatchObject({
    run: { state: 'failed', detail: expect.stringMatching(/file changed/i) },
  });
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute.mock.calls[0]?.[0].evidence[0]).not.toHaveProperty('source');
  await service.close();
});

it('discloses installed account use and fails closed on a replacement at the same path', async () => {
  const { adapter, plan, confirm, execute, open } = await setup();
  Object.assign(adapter.provider, {
    kind: 'codex',
    endpoint: '/usr/local/bin/codex',
    revision: 'a',
  });
  const service = open();
  confirm.mockImplementationOnce(async () => {
    adapter.provider.revision = 'b';
    return true;
  });
  await expect(service.request({ kind: 'start', plan }, 1)).rejects.toThrow(/changed/);
  expect(confirm.mock.calls[0]?.[1]).toContain('signed-in account');
  expect(confirm.mock.calls[0]?.[1]).toContain('/usr/local/bin/codex');
  expect(execute).not.toHaveBeenCalled();
  await service.close();
});

it('binds one reviewed window source to one agent run and refuses forged updates', async () => {
  const { directory, open, execute, confirm } = await setup();
  const service = open();
  const id = crypto.randomUUID();
  const area = { x: 0, y: 0, width: 0.5, height: 0.4 };
  const options = {
    kind: 'watch' as const,
    id,
    area,
    sharing: 'automatic' as const,
    mode: 'change' as const,
    seconds: 10,
    minutes: 1,
    limit: 2,
    ocr: true,
    accessibility: false,
    target: { provider: 'test', goal: 'Check totals', directory, picture: false },
  };
  const grant = await service.prepareWatch(
    1,
    options,
    'Approved half of the source',
    new AbortController().signal,
  );
  expect(grant).toBeDefined();
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm.mock.calls[0]?.[1]).toContain('Approved half of the source');
  expect(execute).not.toHaveBeenCalled();
  const frame = {
    id,
    area,
    name: 'Private title',
    source: 'window' as const,
    time: Date.now(),
    picture: { data: new Uint8Array([5]), type: 'image/png' as const },
    width: 200,
    height: 200,
    text: 'First match',
    controls: 'Excluded',
  };
  await expect(grant!.send({ ...frame, area: { ...area, x: 0.1 } })).rejects.toThrow();
  const running = await grant!.send(frame);
  expect(running.done).toBe(false);
  expect(execute).toHaveBeenCalledTimes(1);
  const first = execute.mock.calls[0]![0];
  expect(first.picture).toBeUndefined();
  expect(JSON.stringify(first)).toContain('First match');
  expect(JSON.stringify(first)).not.toMatch(/Private title|Excluded/);
  await expect(
    service.request(
      { kind: 'update', id: running.id, evidence: [{ name: 'unauthorized', text: 'foreign' }] },
      1,
    ),
  ).rejects.toThrow();
  const final = await grant!.send({ ...frame, text: 'Next match' });
  expect(final).toEqual({ id: running.id, done: true });
  expect(execute).toHaveBeenCalledTimes(2);
  expect(confirm).toHaveBeenCalledTimes(1);
  await expect(grant!.send(frame)).rejects.toThrow();
  expect(service.activeCount).toBe(0);
  await service.close();
});

it('rechecks conversation evidence if the source changes while confirmation is open', async () => {
  const { open, plan, execute, confirm, currentSession } = await setup();
  const service = open();
  const session = { id: crypto.randomUUID(), sequence: 3, updated: 1000 };
  plan.evidence = [{ name: 'Excerpt', text: 'Approved excerpt', session }];
  confirm.mockImplementationOnce(async () => {
    currentSession.mockResolvedValue(false);
    return true;
  });
  await expect(service.request({ kind: 'start', plan }, 1)).rejects.toThrow(/conversation/i);
  expect(currentSession).toHaveBeenCalledWith(1, session);
  expect(execute).not.toHaveBeenCalled();
  expect(service.activeCount).toBe(0);
  await service.close();
});

it('lists recipients and evidence numbers on the native confirmation without leaking private content', async () => {
  const { open, plan, confirm } = await setup();
  const service = open();
  plan.assignments.push({
    id: 'two',
    role: 'work',
    provider: 'test',
    brief: 'Next task',
    after: [],
  });
  plan.evidence[0]!.recipients = ['one'];
  confirm.mockResolvedValueOnce(false);
  await service.request({ kind: 'start', plan }, 1);
  const review = confirm.mock.calls[0]![1];
  expect(review).toContain('Assignment 1 · Review · Evidence 1');
  expect(review).toContain('Assignment 2 · Review · No text evidence');
  expect(review).not.toContain('Sensitive input');
  await service.close();
});

it('blocks queued work if a provider is replaced after the first approved assignment', async () => {
  const { open, plan, execute, adapter } = await setup();
  const service = open();
  plan.assignments.push({ ...plan.assignments[0]!, id: 'next', after: ['one'] });
  execute.mockImplementationOnce(async () => {
    adapter.provider.endpoint = 'https://other.example.test';
    return { answer: { text: 'Ready', outcome: 'complete', citations: [1] } };
  });
  const started = await service.request({ kind: 'start', plan }, 1);
  if (started.kind !== 'run') throw new Error('Expected a reviewed run.');
  await vi.waitFor(() => expect(service.activeCount).toBe(0));
  const result = await service.request({ kind: 'read', id: started.run.id }, 1);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(result).toMatchObject({
    run: { state: 'failed', detail: expect.stringMatching(/provider changed/i) },
  });
  await service.close();
});

it('requires a new run when the provider changes between steward batches', async () => {
  const { open, plan, execute, confirm, adapter } = await setup();
  const service = open();
  plan.policy = { ...defaultPolicy, mode: 'steward' };
  const started = await service.request({ kind: 'start', plan }, 1);
  if (started.kind !== 'run') throw new Error('Expected a reviewed run.');
  const id = started.run.id;
  await vi.waitFor(async () =>
    expect(await service.request({ kind: 'read', id }, 1)).toMatchObject({
      run: { state: 'watching' },
    }),
  );
  adapter.provider.model = 'different';
  await expect(service.request({ kind: 'update', id, evidence: plan.evidence }, 1)).rejects.toThrow(
    /provider changed/i,
  );
  expect(execute).toHaveBeenCalledTimes(1);
  expect(confirm).toHaveBeenCalledTimes(1);
  await service.close();
});

it('does not pass on excerpts after a local history disconnect during a batch', async () => {
  const { open, plan, execute, currentSession } = await setup();
  const service = open();
  plan.assignments.push({ ...plan.assignments[0]!, id: 'later', after: ['one'] });
  plan.evidence[0]!.session = { id: crypto.randomUUID(), sequence: 10, updated: 5000 };
  execute.mockImplementationOnce(async () => {
    currentSession.mockResolvedValue(false);
    return { answer: { text: 'Ready', outcome: 'complete', citations: [1] } };
  });
  const result = await service.request({ kind: 'start', plan }, 1);
  if (result.kind !== 'run') throw new Error('Expected to start.');
  await vi.waitFor(() => expect(service.activeCount).toBe(0));
  const finished = await service.request({ kind: 'read', id: result.run.id }, 1);
  expect(finished).toMatchObject({
    run: { state: 'failed', detail: expect.stringMatching(/disconnected/i) },
  });
  expect(execute).toHaveBeenCalledTimes(1);
  await service.close();
});

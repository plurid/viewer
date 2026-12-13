// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  blankMemory,
  defaultPolicy,
  type WorkStatus,
  type WorkRequest,
  type WorkReply,
  type WorkRecord,
} from '../src/domain/agents/delegation';
import { WorkList } from '../src/renderer/agents/WorkList';
import { WorkResults } from '../src/renderer/agents/WorkResults';
import { WorkDialog } from '../src/renderer/agents/WorkDialog';
import { initialize } from '../src/renderer/state/store';
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const project = '/Projects/Demo';
const status: WorkStatus = {
  kind: 'status',
  revision: 0,
  global: defaultPolicy,
  memory: { ...blankMemory, decisions: 'Review the currency.' },
  runs: [],
  providers: ['One', 'Two'].map((name) => ({
    id: name,
    name,
    kind: 'model',
    model: 'test',
    endpoint: 'https://example.test',
    images: true,
    costLimit: false,
    outputLimit: true,
  })),
};

function setup(empty = false) {
  HTMLDialogElement.prototype.showModal ??= function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.removeAttribute('open');
  };
  const id = crypto.randomUUID();
  let run: WorkRecord | undefined;
  const agentWork = vi.fn(async (req: WorkRequest): Promise<WorkReply> => {
    if (req.kind === 'status') return { ...status, providers: empty ? [] : status.providers };
    if (req.kind === 'start') {
      run = {
        id,
        goal: req.plan.goal,
        directory: project,
        plan: req.plan,
        started: 1,
        updated: 1,
        state: 'running',
        calls: 1,
        round: 1,
        mode: 'batch',
        detail: 'Running',
        attempts: [],
        picture: false,
        finishing: false,
      };
    }
    if (!run) throw new Error('Empty');
    if (req.kind === 'stop') run = { ...run, state: 'stopped', detail: 'Stopped by you.' };
    return { kind: 'run', run };
  });
  Object.assign(window, {
    viewer: {
      agentWork,
      onEvent: () => () => {},
      save: vi.fn(async () => {}),
      openSettings: vi.fn(async () => {}),
    },
  });
  initialize({ home: '/Projects', platform: 'darwin', state: null, locations: [], openPaths: [] });
  render(<WorkDialog directory={project} onClose={() => {}} />);
  return { agentWork, id };
}
it('reviews the exact goal, adds independent verification and stops the running batch', async () => {
  const { agentWork, id } = setup();
  const goal = await screen.findByRole('textbox', { name: 'Goal' });
  fireEvent.change(goal, { target: { value: 'Check totals' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add Reviewer' }));
  expect(screen.getByRole('button', { name: 'Reviewer 2 Two · test' })).toBeDefined();
  expect(agentWork.mock.calls.some(([v]) => v.kind === 'start')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Review Run…' }));
  await screen.findByRole('button', { name: 'Stop Now' });
  const sent = agentWork.mock.calls.find(([v]) => v.kind === 'start')![0];
  expect(sent).toMatchObject({
    kind: 'start',
    retain: false,
    plan: {
      directory: project,
      goal: 'Check totals',
      evidence: [],
      policy: { mode: 'batch' },
      assignments: [
        { provider: 'One', id: 'step1' },
        { provider: 'Two', after: ['step1'], role: 'review' },
      ],
    },
  });
  expect(JSON.stringify(sent)).not.toContain('Review the currency.');
  fireEvent.click(screen.getByRole('button', { name: 'Stop Now' }));
  await waitFor(() => expect(agentWork).toHaveBeenCalledWith({ kind: 'stop', id }));
  await screen.findByText('Stopped by you.');
  expect(screen.queryByRole('button', { name: 'Stop Now' })).toBeNull();
});
it('keeps project notes out of the brief unless added and leaves work usable without a model', async () => {
  const { agentWork } = setup(true);
  await screen.findByRole('button', { name: 'Model Settings…' });
  expect((screen.getByRole('button', { name: 'Review Run…' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.click(screen.getByText('Project Notes'));
  const decisions = screen.getByRole('textbox', { name: 'Decisions' }) as HTMLTextAreaElement;
  expect(decisions.value).toBe('Review the currency.');
  expect(agentWork).toHaveBeenCalledTimes(1);
});

it('keeps the remaining custom brief editable and drops hidden fallback choices in Assist', async () => {
  const { agentWork } = setup();
  fireEvent.change(await screen.findByRole('textbox', { name: 'Goal' }), {
    target: { value: 'Sort invoices' },
  });
  fireEvent.click(screen.getByText('Add Assignment'));
  fireEvent.change(screen.getByRole('textbox', { name: 'Assignment 2' }), {
    target: { value: 'Count open invoices' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Remove Provider 1' }));
  expect((screen.getByRole('textbox', { name: 'Assignment 1' }) as HTMLTextAreaElement).value).toBe(
    'Count open invoices',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Mode Batch' }));
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Assist' }));
  fireEvent.click(screen.getByText('Review Run…'));
  await waitFor(() =>
    expect(agentWork).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'start',
        plan: expect.objectContaining({
          assignments: [expect.objectContaining({ provider: 'Two', brief: 'Count open invoices' })],
        }),
      }),
    ),
  );
});

it('shows earlier evidence alongside its batch and reviews a steward update without starting a second run', async () => {
  const id = crypto.randomUUID();
  const submit = vi.fn();
  const run: WorkRecord = {
    id,
    directory: project,
    goal: 'Assess changes',
    mode: 'steward',
    state: 'watching',
    started: 1,
    updated: 1,
    calls: 2,
    round: 2,
    detail: 'Waiting',
    finishing: false,
    picture: false,
    plan: {
      goal: 'Assess changes',
      directory: project,
      policy: { ...defaultPolicy, mode: 'steward' },
      assignments: [{ id: 'a', role: 'work', provider: 'One', brief: 'Count', after: [] }],
      evidence: [{ name: 'Today', text: 'Four' }],
    },
    earlierEvidence: [{ round: 1, evidence: [{ name: 'Yesterday', text: 'Three' }] }],
    attempts: [
      {
        name: 'One',
        role: 'work',
        assignment: 'a',
        provider: 'One',
        round: 1,
        started: 1,
        state: 'completed',
        answer: { outcome: 'complete', text: 'Three pending', citations: [1] },
      },
    ],
  };
  render(<WorkResults run={run} submit={submit} review={vi.fn()} back={vi.fn()} busy={false} />);
  expect(screen.getByText('Evidence · 1. Yesterday')).toBeDefined();
  fireEvent.click(screen.getByText('Update Evidence…'));
  fireEvent.change(screen.getByDisplayValue('Four'), { target: { value: 'Five' } });
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Review Update…'));
  expect(submit).toHaveBeenCalledWith({
    kind: 'update',
    id,
    evidence: [{ name: 'Today', text: 'Five' }],
  });
});

it('prepares named providers and their review dependencies locally from a single goal', async () => {
  const { agentWork } = setup();
  fireEvent.change(await screen.findByRole('textbox', { name: 'Goal' }), {
    target: { value: 'One: draft a summary. Two: review the draft. Stop after this batch.' },
  });
  fireEvent.click(screen.getByText('Use Named Agents'));
  expect((screen.getByRole('textbox', { name: 'Assignment 1' }) as HTMLTextAreaElement).value).toBe(
    'draft a summary',
  );
  expect(screen.getByRole('button', { name: 'Reviewer 2 Two · test' })).toBeDefined();
  expect(agentWork.mock.calls.some(([v]) => v.kind === 'start')).toBe(false);
});

it('reviews evidence by assignment and retains exclusions while editing an excerpt', async () => {
  const { agentWork } = setup();
  fireEvent.change(await screen.findByRole('textbox', { name: 'Goal' }), {
    target: { value: 'Inspect two files' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add Assignment' }));
  fireEvent.change(screen.getByLabelText('Assignment 2'), {
    target: { value: 'Inspect the second file' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add Evidence' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Evidence 1 to assignment 2' }));
  fireEvent.change(screen.getByLabelText('1. Evidence'), { target: { value: 'For One only' } });
  fireEvent.click(screen.getByRole('button', { name: 'Review Run…' }));
  await screen.findByRole('button', { name: 'Stop Now' });
  expect(agentWork.mock.calls.find(([r]) => r.kind === 'start')![0]).toMatchObject({
    plan: { evidence: [{ text: 'For One only', recipients: ['step1'] }] },
  });
});

it('reviews the earlier result and reassigns only unfinished work before sending a retry', async () => {
  const { agentWork, id } = setup();
  fireEvent.change(await screen.findByRole('textbox', { name: 'Goal' }), {
    target: { value: 'Count invoices' },
  });
  fireEvent.click(screen.getByText('Add Assignment'));
  fireEvent.change(screen.getByLabelText('Assignment 2'), {
    target: { value: 'Check the outcome' },
  });
  fireEvent.click(screen.getByText('Review Run…'));
  await screen.findByRole('button', { name: 'Stop Now' });
  const reply = await agentWork({ kind: 'read', id });
  if (reply.kind !== 'run') throw new Error('Expected run');
  reply.run.projectIdentity = 'current';
  reply.run.plan.assignments[1]!.after = ['step1'];
  reply.run.attempts = [
    {
      assignment: 'step1',
      state: 'completed',
      role: 'work',
      round: 1,
      name: 'One',
      provider: 'One',
      providerKey: 'a'.repeat(64),
      started: 1,
      answer: { outcome: 'complete', text: 'Counted 12.', citations: [] },
    },
  ];
  fireEvent.click(screen.getByText('Stop Now'));
  fireEvent.click(await screen.findByText('Retry Unfinished…'));
  await screen.findByText('Counted 12.');
  expect(screen.queryByRole('button', { name: /Provider 1/ })).toBeNull();
  expect(screen.getByText(/Receives result 1/)).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Provider 2 Two · test' }));
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'One · test' }));
  expect(agentWork.mock.calls.some(([request]) => request.kind === 'recover')).toBe(false);
  agentWork.mockResolvedValueOnce({ kind: 'cancelled' });
  fireEvent.click(screen.getByText('Review Retry…'));
  await screen.findByText('Nothing was sent.');
  expect(agentWork.mock.calls.at(-1)?.[0]).toEqual({
    kind: 'recover',
    id,
    updated: 1,
    changes: [{ assignment: 'step2', provider: 'One' }],
    retain: false,
  });
  fireEvent.click(screen.getByText('Runs'));
  fireEvent.click(await screen.findByText('New Run…'));
  await screen.findByRole('textbox', { name: 'Goal' });
  expect(screen.queryByText('Review Retry…')).toBeNull();
});

it('filters runs by project and provider, totals partial usage, and finishes only the matching batches', async () => {
  const submit = vi.fn();
  const runs: WorkStatus['runs'] = ['Books', 'Invoices', 'Delivery'].map((topic, index) => ({
    id: crypto.randomUUID(),
    goal: 'Review ' + topic,
    directory: '/Projects/' + (index === 0 ? 'Reading' : 'Parts'),
    mode: 'steward',
    state: 'running',
    started: 100,
    updated: index + 10,
    calls: 2,
    round: 1,
    finishing: false,
    detail: 'Check the outcome',
    activity: [
      {
        name: index === 0 ? 'Claude' : 'Codex',
        key: index === 0 ? 'one' : 'two',
        calls: 2,
        active: 1,
        missing: 1,
        costs: 0,
        inputTokens: 50,
        outputTokens: 30,
        measuredAt: index + 100,
        remainingPercent: 70 - index,
      },
    ],
  }));
  render(<WorkList runs={runs} open={() => {}} submit={submit} busy={false} />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'parts codex' } });
  expect(screen.queryByText('Review Books')).toBeNull();
  expect(screen.getByText('Review Invoices')).toBeDefined();
  expect(screen.getByText('Review Delivery')).toBeDefined();
  fireEvent.click(screen.getByText('Provider Usage'));
  expect(screen.getByText(/68% remaining/)).toBeDefined();
  expect(screen.getByText(/100 in · 60 out/)).toBeDefined();
  expect(screen.getByText(/2 incomplete token reports/)).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: 'Finish 2 Batches' }));
  expect(submit).toHaveBeenCalledWith({ kind: 'finish-batches', ids: [runs[2]!.id, runs[1]!.id] });
});

it('reviews named projects without reading unchosen sessions, then checks recipients in the usual brief', async () => {
  const { agentWork } = setup();
  const session = (directory: string, title: string) => ({
    id: crypto.randomUUID(),
    directory,
    clientID: 'codex',
    clientName: 'Codex',
    title,
    updated: 1,
    sequence: 1,
    status: 'historical',
  });
  const a = session('/Work/viewer', 'First build');
  const b = session('/Other/viewer', 'Private build');
  const c = session('/Work/procad', 'Check the shape');
  const agentSessions = vi.fn(async (request: { kind: string; id?: string }) => {
    if (request.kind === 'list') return { kind: 'list', sessions: [a, b, c] };
    const chosen = [a, b, c].find((item) => item.id === request.id);
    return {
      kind: 'session',
      session: {
        ...chosen,
        entries: [
          { role: 'user', text: 'Selected input' },
          { role: 'tool', text: 'Do not include' },
        ],
      },
    };
  });
  Object.assign(window.viewer, { agentSessions });
  fireEvent.change(await screen.findByRole('textbox', { name: 'Goal' }), {
    target: {
      value: 'Continue Viewer and Procad. Give the design to One and verification to Two.',
    },
  });
  expect(agentSessions).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Find Project Conversations…'));
  const button = await screen.findByRole('button', { name: /Project Viewer/ });
  expect(agentSessions).toHaveBeenCalledTimes(1);
  fireEvent.click(button);
  fireEvent.click(screen.getByRole('menuitemradio', { name: /First build/ }));
  fireEvent.click(screen.getByText('Add 2 Excerpts'));
  await waitFor(() => expect(screen.getAllByDisplayValue(/Selected input/)).toHaveLength(2));
  expect(agentSessions.mock.calls.flatMap(([req]) => (req.id ? [req.id] : []))).toEqual([
    a.id,
    c.id,
  ]);
  expect(agentWork.mock.calls.some(([request]) => request.kind === 'start')).toBe(false);
  fireEvent.click(screen.getByText('Review Run…'));
  await screen.findByText('Stop Now');
  const sent = agentWork.mock.calls.find(([r]) => r.kind === 'start')![0];
  expect(sent).toMatchObject({
    plan: { evidence: [{ session: { id: a.id } }, { session: { id: c.id } }] },
  });
  expect(JSON.stringify(sent)).not.toMatch(/Do not include|Private build/);
});

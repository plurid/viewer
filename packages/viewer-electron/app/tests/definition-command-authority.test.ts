import { afterEach, expect, it, vi } from 'vitest';
import type { CapturedTarget } from '@/domain/automation/actions';
import { stubWindow, windowRecords } from './support/window-records';

vi.mock('electron', () => ({}));
afterEach(() => vi.useRealTimers());

const target: CapturedTarget = {
  workspaceID: 'w',
  rootID: 'r',
  paneID: 'p',
  directory: '/Granted',
  selection: [],
};
function fixture() {
  const { records, dispatches } = windowRecords();
  const windows = new Map([7, 8].map((owner) => [owner, stubWindow(owner)]));
  for (const { window } of windows.values()) records.add(window, 'viewer');
  const sent = (owner: number) => windows.get(owner)!.sent;
  const start = (owner: number) =>
    dispatches.send(owner, { type: 'agent-command', command: 'frame-all', target });
  const answer = (owner: number, error?: string) => {
    const event = sent(owner).findLast((item) => item.type === 'agent-command');
    if (event?.type === 'agent-command') dispatches.acknowledge(event.id, owner, error);
    return event?.type === 'agent-command' ? event.id : '';
  };
  return { dispatches, sent, start, answer };
}

it('publishes busy and idle terminal authority only to the window carrying the agent request', async () => {
  const f = fixture();
  const first = f.start(7);
  const second = f.start(8);
  expect(f.sent(7)[0]).toEqual({ type: 'terminal-authority', agentDriven: true });
  expect(f.sent(8)[0]).toEqual({ type: 'terminal-authority', agentDriven: true });
  f.answer(7);
  await first;
  expect(f.sent(7).at(-1)).toEqual({ type: 'terminal-authority', agentDriven: false });
  expect(f.sent(8).at(-1)?.type).toBe('agent-command');
  f.answer(8);
  await second;
  expect(f.sent(8).at(-1)).toEqual({ type: 'terminal-authority', agentDriven: false });
});

it('publishes idle authority when a renderer never answers its agent request', async () => {
  vi.useFakeTimers();
  const f = fixture();
  const request = f.start(7);
  const failure = expect(request).rejects.toThrow('did not confirm');
  await vi.advanceTimersByTimeAsync(25000);
  await failure;
  expect(f.dispatches.hasPending(7)).toBe(false);
  expect(f.sent(7).at(-1)).toEqual({ type: 'terminal-authority', agentDriven: false });
});

it('takes an answer only from the window that was asked, and only once', async () => {
  const f = fixture();
  const request = f.start(7);
  const failure = expect(request).rejects.toThrow('The file is open elsewhere.');
  const event = f.sent(7).at(-1);
  const id = event?.type === 'agent-command' ? event.id : '';
  expect(() => f.dispatches.acknowledge(id, 8)).toThrow('no longer available');
  f.answer(7, 'The file is open elsewhere.');
  await failure;
  expect(() => f.dispatches.acknowledge(id, 7)).toThrow('no longer available');
});

it('ends what a closing window had not answered, and leaves the other window its own', async () => {
  const f = fixture();
  const closing = expect(f.start(7)).rejects.toThrow('The workspace closed');
  const staying = f.start(8);
  f.dispatches.ownerClosed(7);
  await closing;
  expect(f.dispatches.hasPending(8)).toBe(true);
  f.answer(8);
  await staying;
});

it('admits a dispatch only from the window it was issued to, for as long as it is remembered', async () => {
  const f = fixture();
  const request = f.start(7);
  const id = f.answer(7);
  await request;
  expect(f.dispatches.admit(undefined, 7)).toBeUndefined();
  // answered already, and still the agent's
  expect(f.dispatches.admit(id, 7)).toBe(id);
  for (const [dispatch, owner] of [
    [id, 8],
    ['forged', 7],
    ['', 7],
    [{}, 7],
  ] as const)
    expect(() => f.dispatches.admit(dispatch, owner)).toThrow('Invalid agent dispatch identifier.');
  expect(f.dispatches.isAgentDriven(7)).toBe(false);
  expect(f.dispatches.run(7, id, () => f.dispatches.isAgentDriven(7))).toBe(true);
  expect(f.dispatches.run(7, id, () => f.dispatches.isAgentDriven(8))).toBe(false);
});

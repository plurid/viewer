// @vitest-environment jsdom
import { vi, it, expect, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ObservationDialog } from '../src/renderer/agents/ObservationDialog';
import {
  wholeArea,
  type ObservationFrame,
  type ObservationRequest,
  type ObservationReply,
  type WatchSummary,
} from '../src/domain/agents/observation';
import { initialize } from '../src/renderer/state/store';
import { blankMemory, defaultPolicy } from '../src/domain/agents/delegation';

const frame: ObservationFrame = {
  picture: { type: 'image/png', data: new Uint8Array([5]) },
  source: 'window',
  width: 400,
  height: 200,
  id: crypto.randomUUID(),
  name: 'Calculator',
  area: wholeArea,
  time: Date.now(),
  text: '',
  controls: '',
};
const watch: WatchSummary = {
  id: frame.id,
  name: 'Calculator',
  state: 'watching',
  checked: 0,
  start: Date.now(),
  end: Date.now() + 60000,
  matches: 0,
  limit: 10,
  sharing: 'local',
  detail: 'Watching the selected region.',
};
const directory = '/Users/test/project';
beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.removeAttribute('open');
  };
  URL.createObjectURL = vi.fn(() => 'blob:test');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function setup(source?: ObservationFrame) {
  const onClose = vi.fn();
  const observeRegion = vi.fn(async (req: ObservationRequest): Promise<ObservationReply> => {
    if (req.kind === 'windows')
      return {
        kind: 'windows',
        windows: [{ id: frame.id, application: 'Solver', title: 'Iteration 3' }],
      };
    if (req.kind === 'window') return { kind: 'frame', frame };
    if (req.kind === 'inspect')
      return {
        kind: 'frame',
        frame: { ...(source ?? frame), area: req.area, text: req.ocr ? 'Run Complete' : '' },
      };
    if (req.kind === 'watch') return { kind: 'status', watch };
    return { kind: 'status' };
  });
  const agentWork = vi.fn(async () => ({
    kind: 'status',
    providers: [],
    revision: 0,
    global: defaultPolicy,
    memory: blankMemory,
    runs: [],
  }));
  Object.assign(window, {
    viewer: { observeRegion, agentWork, onEvent: () => () => {}, save: vi.fn(async () => {}) },
  });
  initialize({
    home: '/Users/test',
    platform: 'darwin',
    state: null,
    locations: [],
    openPaths: [],
  });
  render(<ObservationDialog directory={directory} initial={source} onClose={onClose} />);
  return { observeRegion, agentWork, onClose };
}
it('reviews only the adjusted region and starts a bounded local watch by default', async () => {
  const { observeRegion, agentWork } = setup();
  fireEvent.click(await screen.findByText('Choose Window…'));
  fireEvent.click(await screen.findByRole('button', { name: /Solver.*Iteration 3/i }));
  const region = await screen.findByRole('button', { name: /adjust region/i });
  fireEvent.keyDown(region, { key: 'ArrowLeft', shiftKey: true });
  fireEvent.click(screen.getByLabelText('Recognize text'));
  fireEvent.click(screen.getByText('Review Region'));
  expect(await screen.findByText('Run Complete')).toBeDefined();
  const inspect = observeRegion.mock.calls.find(([r]) => r.kind === 'inspect')?.[0];
  if (inspect?.kind !== 'inspect') throw new Error();
  expect(inspect.area.width).toBeLessThan(1);
  fireEvent.click(screen.getByText('Watch…'));
  fireEvent.click(screen.getByText('Start Watch…'));
  await screen.findByText('Watching the selected region.');
  expect(observeRegion.mock.calls.find(([v]) => v.kind === 'watch')![0]).toMatchObject({
    sharing: 'local',
    area: inspect.area,
    mode: 'change',
    seconds: 5,
    limit: 10,
  });
  expect(agentWork).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Stop Watching'));
  await waitFor(() => expect(observeRegion).toHaveBeenCalledWith({ kind: 'stop' }));
});
it('keeps Viewer previews local and requires a separate brief review before delegation', async () => {
  const { observeRegion, agentWork } = setup({ ...frame, source: 'plane' });
  fireEvent.click(await screen.findByText('Review Region'));
  fireEvent.click(await screen.findByText('Ask About Region…'));
  expect(await screen.findByText('Delegate Work')).toBeDefined();
  expect(observeRegion.mock.calls.some(([v]) => v.kind === 'windows')).toBe(false);
  expect(agentWork).toHaveBeenCalledWith({ kind: 'status', directory });
  expect(screen.queryByText('Watch…')).toBeNull();
  expect(screen.getByRole('img', { name: 'Picture to share' })).toBeDefined();
});

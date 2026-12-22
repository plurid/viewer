// @vitest-environment jsdom
/** Pause and Resume in File Operations: beside Cancel, for a job that copies bytes. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OperationJob } from '@/domain/contracts';
import { OperationsPanel, progressLine } from '@/renderer/operations/OperationsPanel';
import { initialize, receiveJob, setOperationsOpen } from '@/renderer/state/store';

const pauseJob = vi.fn(async (_id: string, _paused: boolean) => {});
const job = (changes: Partial<OperationJob>): OperationJob => ({
  id: '11111111-2222-4333-8444-555555555555',
  revision: 2,
  kind: 'copy',
  status: 'running',
  sources: ['/a/big.bin'],
  destination: '/b',
  bytesDone: 1000,
  bytesTotal: 4000,
  itemsDone: 0,
  itemsTotal: 1,
  completed: [],
  errors: [],
  errorCount: 0,
  undoable: false,
  ...changes,
});
beforeEach(() => {
  Object.assign(window, {
    viewer: { pauseJob, onEvent: () => () => {}, save: async () => {}, refresh: async () => {} },
  });
  initialize({ home: '/Users/al', platform: 'darwin', locations: [], state: null, openPaths: [] });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('pauses a running copy and resumes it, and says which it is', () => {
  receiveJob(job({}));
  setOperationsOpen(true);
  render(<OperationsPanel />);
  fireEvent.click(screen.getByRole('button', { name: 'Pause operation' }));
  expect(pauseJob).toHaveBeenLastCalledWith(job({}).id, true);
  act(() => receiveJob(job({ revision: 3, paused: true })));
  expect(screen.getByText('Paused')).toBeTruthy();
  expect(progressLine(job({ paused: true }))).not.toContain('/s');
  fireEvent.click(screen.getByRole('button', { name: 'Resume operation' }));
  expect(pauseJob).toHaveBeenLastCalledWith(job({}).id, false);
  act(() => receiveJob(job({ revision: 4, kind: 'trash' })));
  expect(screen.queryByRole('button', { name: 'Pause operation' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Cancel operation' })).toBeTruthy();
});

it('names the file a waiting copy will begin with, not only the folder it goes to', () => {
  receiveJob(job({ id: '21111111-2222-4333-8444-555555555555', status: 'queued', bytesDone: 0 }));
  setOperationsOpen(true);
  render(<OperationsPanel />);
  expect(screen.getAllByText(/big\.bin/).length).toBeGreaterThan(0);
});

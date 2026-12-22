// @vitest-environment jsdom
import { OperationsPanel } from '@/renderer/operations/OperationsPanel';
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OperationJob } from '@/domain/contracts';
import type { CommandContext } from '@/renderer/commands/registry';
import type { WindowActions } from '@/renderer/commands/window-commands/scope';
import { windowScopes } from '@/renderer/commands/window-commands/scope';
import { historyCommands } from '@/renderer/commands/window-commands/history';
import {
  dismissNotice,
  getState,
  initialize,
  receiveJob,
  setOperationsOpen,
} from '@/renderer/state/store';
import { useOperationsIndicator } from '@/renderer/operations/useOperationsIndicator';

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(window, {
    viewer: { save: vi.fn(async () => {}), refresh: vi.fn(async () => {}) },
  });
  initialize({ home: '/fixtures', platform: 'darwin', locations: [], state: null, openPaths: [] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const job = (status: OperationJob['status'], revision = 1): OperationJob => ({
  id: 'indicator-job',
  revision,
  kind: 'mkdir',
  status,
  sources: [],
  completed: [],
  errors: [],
  itemsDone: status === 'completed' ? 1 : 0,
  itemsTotal: 1,
  bytesDone: 0,
  bytesTotal: 0,
  errorCount: status === 'failed' ? 1 : 0,
  undoable: false,
});

it('never flashes for a fast success and shows work still running after one second', () => {
  const { result } = renderHook(useOperationsIndicator);
  act(() => receiveJob(job('running')));
  act(() => vi.advanceTimersByTime(900));
  expect(result.current).toBe(false);
  act(() => receiveJob(job('completed', 2)));
  act(() => vi.advanceTimersByTime(200));
  expect(result.current).toBe(false);
  act(() => receiveJob(job('running', 3)));
  act(() => vi.advanceTimersByTime(1000));
  expect(result.current).toBe(true);
});

it('binds a conflict action to one prompt even across double clicks and held keys', () => {
  const resolveCollision = vi.fn(async () => {});
  Object.assign(window.viewer, { resolveCollision });
  const prompt = (revision: number) => ({
    ...job('collision', revision),
    collision: { source: '/fixtures/file', destination: '/fixtures/' + revision },
  });
  receiveJob(prompt(2));
  const view = render(<OperationsPanel />);
  const skip = () => view.getByRole('button', { name: 'Skip' });
  fireEvent.click(skip(), { detail: 1 });
  expect(resolveCollision).toHaveBeenCalledWith('indicator-job', 'skip', false, 2);
  expect(skip().hasAttribute('disabled')).toBe(true);
  act(() => receiveJob(prompt(4)));
  fireEvent.click(skip(), { detail: 2 });
  expect(fireEvent.keyDown(skip(), { key: 'Enter', repeat: true })).toBe(false);
  expect(resolveCollision).toHaveBeenCalledTimes(1);
  fireEvent.click(view.getByRole('checkbox'));
  fireEvent.click(view.getByRole('button', { name: 'Keep Both' }));
  expect(resolveCollision).toHaveBeenLastCalledWith('indicator-job', 'keep-both', true, 4);
});

it('shows failures and conflicts immediately and stays visible while history is open', () => {
  const { result } = renderHook(useOperationsIndicator);
  act(() => receiveJob(job('failed')));
  expect(result.current).toBe(true);
  act(() => setOperationsOpen(true, true));
  expect(result.current).toBe(true);
  act(() => setOperationsOpen(false));
  expect(result.current).toBe(false);
  act(() => receiveJob(job('collision', 2)));
  expect(result.current).toBe(true);
});

it('says why a job failed when File Operations is closed, once', () => {
  const failed = (revision: number, messages: string[]) => ({
    ...job('failed', revision),
    errors: messages.map((message) => ({ path: '/tmp/a', message })),
    errorCount: messages.length,
  });
  // what had failed before this window opened is not news
  receiveJob(failed(1, ['Old news.']));
  expect(getState().notice).toBeNull();
  receiveJob(job('running', 2));
  receiveJob(failed(3, ['“a” was not moved. Permission denied.']));
  expect(getState()).toMatchObject({
    notice: '“a” was not moved. Permission denied.',
    noticeKind: 'error',
  });
  receiveJob(job('running', 4));
  receiveJob(failed(5, ['“a” was not moved.', 'b', 'c']));
  expect(getState().notice).toBe('“a” was not moved. File Operations lists 2 more problems.');
  dismissNotice();
  setOperationsOpen(true, true);
  receiveJob(job('running', 6));
  receiveJob(failed(7, ['It is in the open panel.']));
  expect(getState().notice).toBeNull();
});

it('closes the next automatic conflict once answered after a person closed history', () => {
  setOperationsOpen(true, true);
  setOperationsOpen(false, true);
  receiveJob(job('collision', 1));
  expect(getState()).toMatchObject({ operationsOpen: true, operationsHistory: false });
  receiveJob(job('completed', 2));
  expect(getState().operationsOpen).toBe(false);
});

it('opens and closes file operation history from commands even with no jobs', async () => {
  const command = historyCommands(windowScopes({} as WindowActions)).find(
    (command) => command.id === 'recent-operations',
  )!;
  const context: CommandContext = {
    scope: 'window',
    workspaceID: 'workspace',
    jobs: [],
    selection: [],
    clipboard: null,
  };
  expect(command.when(context)).toBe(true);
  await command.run(context);
  expect(getState()).toMatchObject({ operationsOpen: true, operationsHistory: true });
  await command.run(context);
  expect(getState().operationsOpen).toBe(false);
});

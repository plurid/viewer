// @vitest-environment jsdom
/** Repeated work stops with the window hidden and catches up when it is shown. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ExecutionTask } from '@/domain/automation/actions';
import { whileVisible } from '@/renderer/app/while-visible';
import { initialize } from '@/renderer/state/store';
import { ExecutionPanel } from '@/renderer/terminals/ExecutionPanel';
import { WorkspaceContext } from '@/renderer/workspace/context';
import type { WorkspaceController } from '@/renderer/workspace/context';
import { showWindow } from './support/window-visibility';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  showWindow(true);
});

it('keeps no timer while hidden, and catches up once when shown', () => {
  const work = vi.fn();
  const stop = whileVisible(work, 1000);
  expect(work).not.toHaveBeenCalled();
  vi.advanceTimersByTime(2000);
  expect(work).toHaveBeenCalledTimes(2);
  showWindow(false);
  expect(vi.getTimerCount()).toBe(0);
  vi.advanceTimersByTime(9000);
  expect(work).toHaveBeenCalledTimes(2);
  showWindow(true);
  expect(work).toHaveBeenCalledTimes(3);
  // a second event for a window already shown is no reason to work
  showWindow(true);
  expect(work).toHaveBeenCalledTimes(3);
  vi.advanceTimersByTime(1000);
  expect(work).toHaveBeenCalledTimes(4);
  stop();
  showWindow(false);
  showWindow(true);
  vi.advanceTimersByTime(5000);
  expect(work).toHaveBeenCalledTimes(4);
});

it('waits for the window when it begins hidden', () => {
  showWindow(false);
  const work = vi.fn();
  const stop = whileVisible(work, 1000);
  expect(vi.getTimerCount()).toBe(0);
  showWindow(true);
  expect(work).toHaveBeenCalledTimes(1);
  stop();
});

it('runs the command clock only in an open panel, right from the first moment', async () => {
  initialize({ home: '/fixture', platform: 'darwin', state: null, locations: [], openPaths: [] });
  const task: ExecutionTask = {
    id: 'one',
    title: 'Build',
    command: 'make',
    directory: '/fixture',
    status: 'running',
    output: '',
    truncated: false,
    started: Date.now(),
  };
  vi.stubGlobal('viewer', { executionList: async () => [task], onEvent: () => () => {} });
  const view = render(
    <WorkspaceContext.Provider value={{} as WorkspaceController}>
      <ExecutionPanel />
    </WorkspaceContext.Provider>,
  );
  await act(async () => {});
  expect(view.container.textContent).toContain('1 command running');
  expect(vi.getTimerCount()).toBe(0);
  await act(async () => vi.advanceTimersByTimeAsync(7000));
  const toggle = () => fireEvent.click(screen.getByRole('button', { expanded: false }));
  toggle();
  expect(view.container.textContent).toContain('7s');
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(view.container.textContent).toContain('8s');
  await act(async () => showWindow(false));
  await act(async () => vi.advanceTimersByTimeAsync(5000));
  expect(view.container.textContent).toContain('8s');
  await act(async () => showWindow(true));
  expect(view.container.textContent).toContain('13s');
  fireEvent.click(screen.getByRole('button', { expanded: true }));
  expect(vi.getTimerCount()).toBe(0);
});

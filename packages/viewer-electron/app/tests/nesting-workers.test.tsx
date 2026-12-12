// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { FileEntry, Resource } from '../src/domain/contracts';
import type { NestProblem } from '../src/domain/layout/nesting/nest';
import { useNestingFiles } from '../src/renderer/layout/nesting/useNestingFiles';
import { useNestSearch } from '../src/renderer/layout/nesting/useNestSearch';
import { deferred } from './support/deferred';

const workers = vi.hoisted(() => ({ parts: vi.fn(), nest: vi.fn() }));
vi.mock('../src/renderer/layout/nesting/workers', () => ({ nestingWorkers: workers }));
const source = {
  path: '/test/Parts.dxf',
  name: 'Parts.dxf',
  size: 50,
  modified: 4,
  identity: 'fixture',
} as FileEntry;
const grant = { id: 'drawing', url: 'fixture:parts', entry: source } as Resource;
function setup() {
  const worker = {
    postMessage: vi.fn(),
    terminate: vi.fn(),
    onerror: null as null | ((event: Event) => void),
  };
  workers.parts.mockReturnValue(worker);
  const release = vi.fn(async () => {});
  const resource = vi.fn(async () => grant);
  vi.stubGlobal('viewer', { resource, release });
  return { worker, resource, release };
}
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it('releases the drawing when a plane closes before the worker replies', async () => {
  const { worker, release } = setup();
  const view = renderHook(() => useNestingFiles([source]));
  await waitFor(() => expect(worker.postMessage).toHaveBeenCalledOnce());
  view.unmount();
  await act(async () => {});
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledWith(grant.id);
});
it('releases a late grant without sending a read to the closed worker', async () => {
  const { worker, resource, release } = setup();
  const late = deferred<Resource>();
  resource.mockReturnValueOnce(late.promise);
  const view = renderHook(() => useNestingFiles([source]));
  view.unmount();
  await act(async () => late.resolve(grant));
  expect(worker.postMessage).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledWith(grant.id);
});
it('reports a parts worker crash to all drawings and releases their grants', async () => {
  const { worker, release } = setup();
  const second = { ...source, path: '/test/Second.dxf' };
  const view = renderHook(() => useNestingFiles([source, second]));
  await waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(2));
  await act(async () => worker.onerror?.(new Event('error')));
  expect(view.result.current.files.map((file) => file.status)).toEqual(['failed', 'failed']);
  expect(release).toHaveBeenCalledTimes(2);
  expect(worker.terminate).toHaveBeenCalledOnce();
});
it('keeps extra time only for the same search and lets Stop cancel a waiting search', async () => {
  vi.useFakeTimers();
  const messages = vi.fn();
  workers.nest.mockImplementation(() => ({ terminate: vi.fn(), postMessage: messages }));
  const problem: NestProblem = { parts: [], formats: [], margin: 2, spacing: 2, tolerance: 1 };
  const view = renderHook(({ problem, budget }) => useNestSearch(problem, undefined, budget), {
    initialProps: { problem, budget: 1000 },
  });
  const advance = () =>
    act(() => {
      vi.advanceTimersByTime(600);
    });
  advance();
  act(() => view.result.current.longer());
  advance();
  expect(messages.mock.calls.at(-1)?.[0].budget).toBe(2000);
  view.rerender({ problem, budget: 200 });
  advance();
  expect(messages.mock.calls.at(-1)?.[0].budget).toBe(200);
  act(() => view.result.current.longer());
  advance();
  view.rerender({ problem: { ...problem, margin: 4 }, budget: 200 });
  advance();
  expect(messages.mock.calls.at(-1)?.[0]).toMatchObject({ budget: 200, seed: 1 });
  messages.mockClear();
  view.rerender({ problem, budget: 1000 });
  act(() => view.result.current.stop());
  advance();
  expect(messages).not.toHaveBeenCalled();
  expect(view.result.current.status).toBe('stopped');
});

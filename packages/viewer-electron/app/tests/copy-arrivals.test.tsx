// @vitest-environment jsdom
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OperationJob } from '../src/domain/contracts';
import { landDrop, showDropHint } from '../src/renderer/explorer/drop-hint';
import { jobFraction, progressLine } from '../src/renderer/operations/OperationsPanel';
import { OperationsRing } from '../src/renderer/operations/OperationsRing';
import { useArrivals } from '../src/renderer/operations/useArrivals';
import { getState, update } from '../src/renderer/state/core';
import { expectBytes, followPace } from '../src/renderer/state/transfer-pace';

const job = (changes: Partial<OperationJob> = {}): OperationJob => ({
  id: 'copy-1',
  kind: 'copy',
  status: 'running',
  sources: ['/Users/al/a.txt', '/Users/al/b.txt'],
  destination: '/Users/al/Taken',
  itemsDone: 0,
  itemsTotal: 2,
  bytesDone: 0,
  bytesTotal: 0,
  errors: [],
  errorCount: 0,
  completed: [],
  undoable: false,
  revision: 1,
  ...changes,
});
const jobs = (...list: OperationJob[]) => act(() => update({ ...getState(), jobs: list }));
const done = () =>
  job({
    status: 'completed',
    completed: [
      { source: '/Users/al/a.txt', destination: '/Users/al/Taken/a.txt' },
      { source: '/Users/al/b.txt', destination: 'viewer-sftp://server01/srv/b.txt' },
    ],
  });

let reduced = false;
const animate = vi.fn(function (this: Element) {
  return { finished: Promise.resolve() } as unknown as Animation;
});
const glowed = () =>
  animate.mock.contexts.map((element) => (element as HTMLElement).textContent).toSorted();

function row(attribute: string, path: string) {
  const element = document.createElement('div');
  element.setAttribute(attribute, path);
  element.textContent = path.slice(path.lastIndexOf('/') + 1);
  document.body.append(element);
}

beforeEach(() => {
  vi.useFakeTimers();
  reduced = false;
  animate.mockClear();
  Element.prototype.animate = animate as unknown as Element['animate'];
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  update({ ...getState(), jobs: [] });
});
afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  delete (Element.prototype as Partial<Element>).animate;
});

describe('where a copy put its items', () => {
  it('glows once on each new row, on this Mac and on a server, whenever its folder lists it', () => {
    renderHook(() => useArrivals());
    row('data-file-path', '/Users/al/Taken/other.txt');
    jobs(job());
    jobs(done());
    row('data-file-path', '/Users/al/Taken/a.txt');
    act(() => vi.advanceTimersByTime(300));
    expect(glowed()).toEqual(['a.txt']);
    // the server's folder is read a little later
    row('data-server-item', 'viewer-sftp://server01/srv/b.txt');
    act(() => vi.advanceTimersByTime(3000));
    expect(glowed()).toEqual(['a.txt', 'b.txt']);
  });

  it('stays still for jobs from before the window, failures, and people who reduce motion', () => {
    renderHook(() => useArrivals());
    row('data-file-path', '/Users/al/Taken/a.txt');
    jobs(done());
    jobs(job({ id: 'failed' }));
    jobs({ ...done(), id: 'failed', status: 'failed' });
    reduced = true;
    act(() => vi.advanceTimersByTime(3000));
    expect(glowed()).toEqual([]);
  });

  it('answers a drop with a glow, not for one that changes nothing or for reduced motion', () => {
    const target = document.createElement('div');
    document.body.append(target);
    const point = { clientX: 5, clientY: 5 };
    const hold = () =>
      showDropHint(
        { ...point, dataTransfer: { types: ['Files'], items: [] } as unknown as DataTransfer },
        { plane: target, effect: 'copy', folder: '/Users/al/Taken' },
      );
    reduced = true;
    hold();
    landDrop(point, target);
    expect(animate).not.toHaveBeenCalled();
    reduced = false;
    // nothing was said of the drop: it changes nothing
    landDrop(point, target);
    expect(animate).not.toHaveBeenCalled();
    hold();
    landDrop(point, target);
    expect(animate).toHaveBeenCalledOnce();
  });
});

describe('how far a copy is', () => {
  it('goes by the bytes once the whole is known, or by the items', () => {
    expect(jobFraction(job({ itemsDone: 1 }))).toBe(0.5);
    // a job learns each item's size as it reaches it: that is no whole
    expect(jobFraction(job({ itemsDone: 1, bytesDone: 90, bytesTotal: 100 }))).toBe(0.5);
    expectBytes('copy-1', 400);
    expect(jobFraction(job({ itemsDone: 1, bytesDone: 100, bytesTotal: 100 }))).toBe(0.25);
    expect(jobFraction(job({ progress: 0.75 }))).toBe(0.75);
    const upload = { id: 'up', itemsTotal: 1, sources: ['viewer-sftp://server01/srv/a.zip'] };
    expect(jobFraction(job({ ...upload, bytesDone: 30, bytesTotal: 120 }))).toBe(0.25);
  });

  it('is said in one line: the bytes, the speed and the time left', () => {
    const start = performance.now();
    const one = { id: 'line', itemsTotal: 1, sources: ['viewer-sftp://server01/srv/a.zip'] };
    const running = job({ ...one, bytesDone: 40_000_000, bytesTotal: 120_000_000 });
    // no speed yet, right after the start
    expect(progressLine(running)).toBe('0 of 1 item · 40 MB of 120 MB transferred');
    followPace(job({ ...one, bytesTotal: 120_000_000 }), start - 5000);
    followPace(running, start);
    expect(progressLine(running)).toBe('40 MB of 120 MB · 8 MB/s · about 10 seconds left');
    expect(progressLine({ ...running, status: 'completed', itemsDone: 1 })).toBe(
      '1 of 1 item · 40 MB transferred',
    );
    expect(progressLine(job({ kind: 'trash', itemsDone: 1 }))).toBe('1 of 2 items');
  });

  it('shows as a ring around the title bar’s button while jobs run', () => {
    const { container } = render(<OperationsRing />);
    expect(container.querySelector('svg')).toBeNull();
    jobs(job({ id: 'one', itemsDone: 1 }), job({ id: 'two', progress: 0 }));
    const ring = container.querySelector('.operations-ring-done')!;
    const around = Number(ring.getAttribute('stroke-dasharray'));
    expect(Number(ring.getAttribute('stroke-dashoffset'))).toBeCloseTo(around * 0.75);
    jobs(done());
    expect(container.querySelector('svg')).toBeNull();
  });
});

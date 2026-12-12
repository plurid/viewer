import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { runProcessor } from '../src/desktop/transforms/process';

const spawn = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ spawn }));
afterEach(() => {
  vi.useRealTimers();
});

function encoding() {
  vi.useFakeTimers();
  const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), kill: vi.fn() });
  spawn.mockReturnValueOnce(child);
  const progress = vi.fn();
  const result = runProcessor('encoder', [], [], new AbortController().signal, { progress });
  return {
    child,
    result,
    progress,
    write: (us: number) => child.stdout.emit('data', Buffer.from('out_time_us=' + us + '\n')),
  };
}

it('keeps processing beyond ten minutes while encoded output time advances', async () => {
  const { result, child, write, progress } = encoding();
  for (let second = 1; second <= 4; second++) {
    vi.advanceTimersByTime(4 * 60 * 1000);
    write(second * 1_000_000);
  }
  expect(progress).toHaveBeenLastCalledWith(4);
  expect(child.kill).not.toHaveBeenCalled();
  child.emit('close', 0);
  await expect(result).resolves.toEqual(Buffer.alloc(0));
  expect(vi.getTimerCount()).toBe(0);
});

it('stops stalled output even when duplicate progress messages keep arriving', async () => {
  const { result, child, write } = encoding();
  write(1_000_000);
  for (let i = 0; i < 10; i++) {
    vi.advanceTimersByTime(60 * 1000);
    write(1_000_000);
  }
  expect(child.kill).toHaveBeenCalledWith('SIGTERM');
  child.emit('close', null);
  await expect(result).rejects.toThrow('timed out');
});

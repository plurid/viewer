import { expect, it, vi } from 'vitest';
import { JobQueue } from '@/desktop/operations/job-queue';
import { newTask, type Task } from '@/desktop/operations/job-task';

/** A queue whose jobs run until the test ends them. */
function fixture() {
  const ends = new Map<Task, { resolve(): void; reject(error: Error): void }>();
  const started: Task[] = [];
  const stopAll = vi.fn();
  const queue = new JobQueue({
    load: async () => {},
    run: (task) => {
      started.push(task);
      return new Promise<void>((resolve, reject) => ends.set(task, { resolve, reject }));
    },
    stopAll,
  });
  const add = (source: string) => {
    const request = { kind: 'copy' as const, sources: [source], destination: '/out' };
    const task = newTask(request, 1, queue.pauseSwitch());
    queue.add(task);
    return task;
  };
  return { queue, add, started, stopAll, end: (task: Task) => ends.get(task)! };
}

it('starts the next job of a lane only once the one before it has ended', async () => {
  const { queue, add, started, end } = fixture();
  const [first, second] = [add('/a'), add('/b')];
  await vi.waitFor(() => expect(started).toEqual([first]));
  expect(queue.isInProgress(second)).toBe(false);
  end(first).resolve();
  await vi.waitFor(() => expect(started).toEqual([first, second]));
  end(second).resolve();
  await queue.ended();
});

it('keeps exclusive work and jobs apart, in both directions', async () => {
  const { queue, add, started, end } = fixture();
  const first = add('/a');
  await vi.waitFor(() => expect(started).toHaveLength(1));
  let release!: () => void;
  const work = vi.fn(() => new Promise<void>((resolve) => (release = resolve)));
  const exclusive = queue.exclusive(work);
  expect(queue.exclusiveWork).toBe(1);
  await Promise.resolve();
  expect(work).not.toHaveBeenCalled();
  end(first).resolve();
  await vi.waitFor(() => expect(work).toHaveBeenCalled());
  const second = add('/b');
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(started).toEqual([first]);
  expect(queue.exclusiveRuns).toBe(true);
  release();
  await exclusive;
  await vi.waitFor(() => expect(started).toEqual([first, second]));
  end(second).resolve();
  await queue.ended();
});

it('goes on to the next exclusive work after one that failed', async () => {
  const { queue } = fixture();
  await expect(queue.exclusive(() => Promise.reject(new Error('refused')))).rejects.toThrow(
    'refused',
  );
  await expect(queue.exclusive(async () => 'done')).resolves.toBe('done');
  expect(queue.exclusiveWork).toBe(0);
});

it('hands a job whose record failed to its owner, and never starts a job taken back', async () => {
  const { queue, add, started, stopAll, end } = fixture();
  const [first, second] = [add('/a'), add('/b')];
  await vi.waitFor(() => expect(started).toEqual([first]));
  queue.withdraw(second);
  const failure = new Error('disk full');
  end(first).reject(failure);
  await queue.ended();
  expect(stopAll).toHaveBeenCalledExactlyOnceWith(failure, first);
  expect(started).toEqual([first]);
});

it('refuses new jobs and exclusive work once it is stopping', async () => {
  const { queue } = fixture();
  queue.stop();
  expect(() => queue.assertOpen()).toThrow('The file operation queue has closed.');
  await expect(queue.exclusive(async () => {})).rejects.toThrow('The operation service is closed.');
});

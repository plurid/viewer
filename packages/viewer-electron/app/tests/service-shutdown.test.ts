import { expect, it } from 'vitest';
import { ServiceShutdown } from '@/desktop/windows/service-shutdown';

it('runs every step in order whatever failed, and reports the failures at the end', async () => {
  const shutdown = new ServiceShutdown();
  const order: string[] = [];
  const fail = (name: string) => () => {
    order.push(name);
    throw new Error(name);
  };
  await shutdown.step(fail('first'));
  await shutdown.step(() => order.push('second'));
  await shutdown.together([fail('third'), async () => order.push('fourth')]);
  await shutdown.step(() => order.push('last'));
  expect(order).toEqual(['first', 'second', 'third', 'fourth', 'last']);
  expect(() => shutdown.finish()).toThrow(
    expect.objectContaining({
      message: 'Desktop services failed to stop.',
      errors: [new Error('first'), new Error('third')],
    }),
  );
});

it('names what is still stopping by its code', async () => {
  const shutdown = new ServiceShutdown();
  let stop!: () => void;
  const slow = new Promise<void>((resolve) => {
    stop = resolve;
  });
  const step = shutdown.step(() => slow);
  expect([...shutdown.waiting]).toEqual(['() => slow']);
  stop();
  await step;
  expect(shutdown.waiting.size).toBe(0);
  expect(() => shutdown.finish()).not.toThrow();
});

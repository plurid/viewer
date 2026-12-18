import { expect, it } from 'vitest';
import { SpokenLines } from '../src/desktop/native/spoken-lines';

function speaker() {
  const said: string[] = [];
  const pending: { line: string; signal: AbortSignal; done(): void }[] = [];
  const speak = (line: string, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      said.push(line);
      pending.push({ line, signal, done: resolve });
      signal.addEventListener('abort', () => resolve());
    });
  const finish = async () => {
    pending.shift()!.done();
    await new Promise((resolve) => setTimeout(resolve));
  };
  return { said, pending, speak, finish };
}

it('says lines one after another and drops what would be said too late', async () => {
  const f = speaker();
  const lines = new SpokenLines(f.speak);
  lines.say('one');
  lines.say('two');
  lines.say('three');
  // one is being said and two wait: a fourth would come minutes late
  lines.say('four');
  expect(f.said).toEqual(['one']);
  await f.finish();
  expect(f.said).toEqual(['one', 'two']);
  lines.say('five');
  await f.finish();
  await f.finish();
  await f.finish();
  expect(f.said).toEqual(['one', 'two', 'three', 'five']);
  // idle again: the next line starts at once
  lines.say('six');
  expect(f.said).toHaveLength(5);
  lines.close();
});

it('stops speaking when it closes', async () => {
  const f = speaker();
  const lines = new SpokenLines(f.speak);
  lines.say('one');
  lines.say('two');
  lines.close();
  expect(f.pending[0]!.signal.aborted).toBe(true);
  await new Promise((resolve) => setTimeout(resolve));
  lines.say('three');
  expect(f.said).toEqual(['one']);
});

it('keeps going when a line cannot be said', async () => {
  const said: string[] = [];
  const lines = new SpokenLines(async (line) => {
    said.push(line);
    if (line === 'one') throw new Error('no voice');
  });
  lines.say('one');
  lines.say('two');
  await new Promise((resolve) => setTimeout(resolve));
  expect(said).toEqual(['one', 'two']);
});

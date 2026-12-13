import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { exchange } from '../src/desktop/agents/harness/runner';
import type { WorkTurn } from '../src/desktop/agents/work-adapter';

const turn: WorkTurn = {
  providerID: 'fixture',
  goal: 'Count items',
  assignment: { id: 'one', provider: 'fixture', brief: 'Count', after: [], role: 'work' },
  advice: false,
  timeout: 60000,
  evidence: [],
  dependencies: [],
};

function worker() {
  const abort = new AbortController();
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kill: vi.fn(() => true),
  });
  const sent: Record<string, unknown>[] = [];
  child.stdin.on('data', (d) => sent.push(JSON.parse(d.toString())));
  const run = exchange(child, 'claude', '/private/fixture', turn, abort.signal);
  function init() {
    child.stdout.write(
      JSON.stringify({
        type: 'control_response',
        response: { request_id: sent[0]?.request_id, subtype: 'success' },
      }) + '\n',
    );
  }
  return { child, abort, sent, init, run };
}

describe('managed provider transport', () => {
  it('decodes split UTF-8 frames, finishes once and closes its input', async () => {
    const { run, child, init } = worker();
    init();
    const answer = { text: 'π ≈ 3.14', outcome: 'complete', citations: [] };
    const data = Buffer.from(
      JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        structured_output: answer,
      }) + '\ninvalid trailing line\n',
    );
    const split = data.indexOf(Buffer.from('π')) + 1;
    child.stdout.write(data.subarray(0, split));
    child.stdout.write(data.subarray(split));
    await expect(run).resolves.toMatchObject({ answer });
    expect(child.stdin.writableEnded).toBe(true);
    child.emit('close', 0);
  });
  it('interrupts a waiting process and escalates only for its own unresponsive child', async () => {
    vi.useFakeTimers();
    try {
      const { abort, run, child, init, sent } = worker();
      init();
      abort.abort();
      await expect(run).rejects.toMatchObject({ name: 'AbortError' });
      expect(sent.at(-1)).toMatchObject({ request: { subtype: 'interrupt' } });
      await vi.advanceTimersByTimeAsync(2000);
      expect(child.kill).toHaveBeenCalledWith('SIGKILL');
      child.emit('close', null, 'SIGKILL');
    } finally {
      vi.useRealTimers();
    }
  });
  it('bounds unterminated frames and omits provider and file details from failures', async () => {
    for (const fail of ['overflow', 'data', 'exit', 'pipe', 'process']) {
      const { run, child } = worker();
      if (fail === 'overflow') child.stdout.write(Buffer.alloc(4_194_305, 65));
      if (fail === 'data') child.stdout.write('private.provider.secret\n');
      if (fail === 'exit') child.emit('close', 1);
      if (fail === 'pipe') child.stdin.emit('error', new Error('private.provider.secret'));
      if (fail === 'process') child.emit('error', new Error('private.provider.secret'));
      await expect(run).rejects.toThrow(/agent|provider/i);
      await expect(run).rejects.not.toThrow('private.provider.secret');
      child.emit('close', 1);
    }
  });
});

import type { EventEmitter } from 'node:events';
import type { Readable, Writable } from 'node:stream';
import { WorkProblem, type WorkTurn } from '@/desktop/agents/work-adapter';
import { HarnessProtocol, type HarnessKind } from './protocol';
import type { Protocol } from './wire';

interface PipeChild extends EventEmitter {
  stdin: Writable;
  stdout: Readable;
  kill(signal: 'SIGKILL'): boolean;
}
const lineLimit = 4 * 1024 * 1024;
const transferLimit = 16 * 1024 * 1024;

/** The process owns one assignment. Only a complete response can outlive it. */
export function exchange(
  child: PipeChild,
  kind: HarnessKind,
  cwd: string,
  turn: WorkTurn,
  signal: AbortSignal,
) {
  return new Promise<NonNullable<Protocol['result']>>((resolve, reject) => {
    let done = false,
      exited = false;
    let received = 0,
      sent = 0;
    let reap: ReturnType<typeof setTimeout> | undefined;
    const protocol = new HarnessProtocol(kind, cwd, turn, (message) => {
      const line = JSON.stringify(message) + '\n';
      sent += Buffer.byteLength(line);
      if (sent > transferLimit || !child.stdin.writable)
        throw new WorkProblem('The agent could not receive this request.');
      child.stdin.write(line);
    });
    const timer = setTimeout(
      () => end(new WorkProblem('The agent reached the time limit.')),
      turn.timeout,
    );
    timer.unref?.();
    function end(error?: Error) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      child.stdout.off('data', read);
      child.stdout.resume();
      if (!exited) {
        if (error)
          try {
            protocol.cancel();
          } catch {
            /* A broken pipe is already closed. */
          }
        child.stdin.end();
        reap = setTimeout(() => {
          if (!exited) child.kill('SIGKILL');
        }, 450);
        reap.unref?.();
      }
      if (!error && protocol.result) resolve(protocol.result);
      else
        reject(
          error ??
            new WorkProblem(
              'The agent stopped before sending an answer. Check the version and sign-in.',
            ),
        );
    }
    function cancel() {
      end(new DOMException('Stopped.', 'AbortError'));
    }
    function broken() {
      end(new WorkProblem('Viewer lost its connection to the installed agent.'));
    }
    function failure(error: unknown) {
      end(
        error instanceof WorkProblem
          ? error
          : new WorkProblem('The provider sent an unreadable response.'),
      );
    }
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let line = Buffer.alloc(16384),
      length = 0;
    function read(chunk: Buffer) {
      received += chunk.length;
      if (received > transferLimit)
        return end(new WorkProblem('The agent exceeded the response size limit.'));
      try {
        for (let pos = 0; !done && pos < chunk.length;) {
          const newline = chunk.indexOf(10, pos);
          const limit = newline === -1 ? chunk.length : newline;
          const next = length + limit - pos;
          if (next > lineLimit) return end(new WorkProblem('The agent sent an oversized message.'));
          if (next > line.length) {
            const bigger = Buffer.alloc(Math.min(lineLimit, Math.max(line.length * 2, next)));
            line.copy(bigger, 0, 0, length);
            line = bigger;
          }
          chunk.copy(line, length, pos, limit);
          length = next;
          pos = limit + 1;
          if (newline < 0) return;
          const raw = decoder.decode(line.subarray(0, length)).trim();
          length = 0;
          if (raw) protocol.receive(JSON.parse(raw));
          if (protocol.result) end();
        }
      } catch (error) {
        failure(error);
      }
    }
    child.once('close', () => {
      exited = true;
      clearTimeout(reap);
      end();
    });
    child.on('error', broken);
    child.stdin.on('error', broken);
    child.stdout.on('error', broken);
    child.stdout.on('data', read);
    if (signal.aborted) return cancel();
    signal.addEventListener('abort', cancel, { once: true });
    try {
      protocol.start();
    } catch (error) {
      failure(error);
    }
  });
}

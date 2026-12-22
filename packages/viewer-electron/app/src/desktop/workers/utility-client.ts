import type { PauseSwitch } from '@/domain/operations/pause';
import { restoreReaderError } from '@/domain/previews/reader-problem';
import type { ReaderProblemFields } from '@/domain/previews/reader-problem';
import { utilityProcess, type UtilityProcess } from 'electron';
import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { assetRootArguments } from '@/desktop/native/assets';
import { callProgressEvent } from './call-progress';
import { languageArguments } from './worker-language';

/** Where a worker runs: a utility process, or a thread for tests that cannot spawn one. */
export type WorkerBackend = 'process' | 'thread';

/** A worker's requests by method: the arguments each takes and the value it replies. */
export type WorkerMethods = Record<string, { args: unknown[]; reply: unknown }>;
/** Sent by the client itself, so every worker answers them. */
export type ClientMethods = {
  cancel: { args: [id: string]; reply: unknown };
  close: { args: []; reply: unknown };
  /** Holds a call that was made with a pause switch, or lets it go on. */
  pause: { args: [id: string, paused: boolean]; reply: unknown };
};
type MethodName<Methods extends WorkerMethods> = keyof Methods & string;
/** A request as the worker receives it: narrowing `method` types its `args`. */
export type WorkerRequest<Methods extends WorkerMethods> = {
  [M in MethodName<Methods>]: { id: string; method: M; args: Methods[M]['args'] };
}[MethodName<Methods>];
/** What a call hears while its worker is still at it, as the worker posts it. */
export type CallProgress = (value: unknown) => void;
/** A method without arguments may be called without them. */
type CallArguments<Args extends unknown[]> = [] extends Args
  ? [args?: Args, signal?: AbortSignal, progress?: CallProgress, pause?: PauseSwitch]
  : [args: Args, signal?: AbortSignal, progress?: CallProgress, pause?: PauseSwitch];

interface Reply extends ReaderProblemFields {
  id?: string;
  value?: unknown;
  error?: string;
  code?: string;
  event?: string;
}
/** A worker's process or thread; `Message` is what it posts back. */
export interface OwnedWorker<Message = Reply> {
  process?: UtilityProcess;
  thread?: Worker;
  postMessage(value: unknown): void;
  message(listener: (reply: Message) => void): void;
  exit(listener: (code: number) => void, once?: boolean): void;
}
/** What the app does with workers' stderr and their unexpected ends: the diagnostic log. */
export interface WorkerDiagnostics {
  output(worker: string): { write(chunk: Buffer): void; end(): void };
  stopped(worker: string, detail: string): void;
}
let diagnostics: WorkerDiagnostics | undefined;
/** Every worker launched from now on reports to `sink`. A stderr pipe nobody reads fills and
 * stops the worker that writes to it, so the app always reads it. */
export function reportWorkers(sink: WorkerDiagnostics): void {
  diagnostics = sink;
}
function readStderr(stream: NodeJS.ReadableStream | null, name: string): void {
  if (!stream) return;
  const mirror = process.env.VIEWER_RENDER_TEST === '1';
  if (mirror) stream.pipe(process.stderr);
  let output = diagnostics?.output(name);
  if (output) {
    const finish = () => {
      output?.end();
      output = undefined;
    };
    stream.on('data', (chunk: Buffer) => output?.write(chunk));
    stream.on('end', finish);
    stream.on('close', finish);
  } else if (!mirror) stream.resume();
}

export function launchWorker<Message = Reply>(
  worker: string,
  name: string,
  backend?: WorkerBackend,
): OwnedWorker<Message> {
  if (backend === 'thread') {
    const child = new Worker(worker, {
      name,
      stdout: true,
      stderr: true,
      argv: [...assetRootArguments(), ...languageArguments()],
    });
    // Worker stdout is never consumed; drain it and unread stderr so streams never fill.
    child.stdout?.resume();
    readStderr(child.stderr, name);
    return {
      thread: child,
      postMessage: (value) => child.postMessage(value),
      message: (listener) => child.on('message', listener),
      exit: (listener, once) => {
        if (once) child.once('exit', listener);
        else child.on('exit', listener);
      },
    };
  }
  const child = utilityProcess.fork(worker, [...assetRootArguments(), ...languageArguments()], {
    serviceName: name,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  readStderr(child.stderr, name);
  return {
    process: child,
    postMessage: (value) => child.postMessage(value),
    message: (listener) => child.on('message', listener),
    exit: (listener, once) => {
      if (once) child.once('exit', listener);
      else child.on('exit', listener);
    },
  };
}

/** Owns one read-only worker. MAS threads share the main process's dynamic
 * sandbox grants; direct builds keep utility-process crash isolation. */
export class UtilityClient<Methods extends WorkerMethods = WorkerMethods> {
  private child?: OwnedWorker;
  private ready?: Promise<unknown>;
  private closed = false;
  private closing?: Promise<void>;
  private pending = new Map<
    string,
    {
      resolve(value: unknown): void;
      reject(error: Error): void;
      timer: ReturnType<typeof setTimeout>;
      cleanup(): void;
      progress?: CallProgress;
      pause?: PauseSwitch;
    }
  >();
  constructor(
    private worker: string,
    private options: {
      name: string;
      backend?: WorkerBackend;
      timeout?: number;
      initialize?(client: UtilityClient<Methods>): Promise<unknown>;
      event?(reply: Reply): void;
      stopped?(): void;
    },
  ) {}

  private start(): Promise<unknown> {
    if (this.closed)
      return Promise.reject(new Error('Background file services are shutting down.'));
    if (this.ready) return this.ready;
    if (!this.child) this.launch();
    // A failed initialization is tried again by the next call, on the same worker. Kept, it
    // failed every call until the worker exited, which an idle worker never does.
    const ready = (this.ready = this.options.initialize?.(this) ?? Promise.resolve());
    ready.catch(() => {
      if (this.ready === ready) this.ready = undefined;
    });
    return ready;
  }
  private launch(): void {
    const child = launchWorker(this.worker, this.options.name, this.options.backend);
    this.child = child;
    child.message((reply: Reply) => {
      if (reply.event === callProgressEvent && reply.id) {
        // a call that says it is moving gets its whole deadline again
        const call = this.pending.get(reply.id);
        if (call?.progress) {
          // blocks on their way when it was paused still arrive: no deadline starts again for them
          if (!call.pause?.paused) call.timer.refresh();
          call.progress(reply.value);
        }
        return;
      }
      if (reply.event) {
        this.options.event?.(reply);
        return;
      }
      const pending = reply.id && this.pending.get(reply.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      pending.cleanup();
      this.pending.delete(reply.id!);
      if (reply.error !== undefined) pending.reject(restoreReaderError(reply.error, reply));
      else pending.resolve(reply.value);
    });
    let reason = 'exited';
    child.exit((code) => {
      if (this.child !== child) return;
      // a utility process's end is recorded by the app's child-process-gone, with its reason
      if (child.thread && !this.closed)
        diagnostics?.stopped(this.options.name, `${reason} (exit ${code})`);
      this.rejectPending('Background file services stopped. Retry the operation.');
      this.child = undefined;
      this.ready = undefined;
      this.options.stopped?.();
    });
    child.thread?.on('error', (error: unknown) => {
      reason = error instanceof Error ? error.message.slice(0, 500) : 'failed';
      this.rejectPending('Background file services stopped. Retry the operation.');
    });
  }
  /**
   * A call ends with its reply or after the client's timeout. With `progress`, the timeout counts
   * from the worker's last progress event for the call, so long work ends only once it stalls. With
   * `pause`, the worker is told to hold the call, and no deadline runs meanwhile.
   */
  async call<M extends MethodName<Methods>>(
    method: M,
    ...[args, signal, progress, pause]: CallArguments<Methods[M]['args']>
  ): Promise<Methods[M]['reply']> {
    await this.start();
    return this.post(method, args ?? ([] as Methods[M]['args']), signal, progress, pause);
  }
  /** Sends without starting the worker: for its own initialization. */
  async post<M extends MethodName<Methods>>(
    method: M,
    args: Methods[M]['args'],
    signal?: AbortSignal,
    progress?: CallProgress,
    pause?: PauseSwitch,
  ): Promise<Methods[M]['reply']> {
    return (await this.send(
      method,
      args,
      signal,
      undefined,
      progress,
      pause,
    )) as Methods[M]['reply'];
  }
  private send(
    method: string,
    args: unknown[],
    signal?: AbortSignal,
    timeout = this.options.timeout ?? 120000,
    progress?: CallProgress,
    pause?: PauseSwitch,
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (this.closed && method !== 'close') {
        reject(new Error('Background file services are shutting down.'));
        return;
      }
      if (!this.child) {
        reject(new Error('Background file services stopped. Retry the operation.'));
        return;
      }
      if (signal?.aborted) {
        reject(new Error('The task was canceled.'));
        return;
      }
      const id = randomUUID();
      let unheard: (() => void) | undefined;
      let endRest: (() => void) | undefined;
      const cleanup = () => {
        signal?.removeEventListener('abort', cancel);
        unheard?.();
        endRest?.();
      };
      const fail = (message: string) => {
        clearTimeout(timer);
        cleanup();
        this.pending.delete(id);
        try {
          this.child?.postMessage({ id: randomUUID(), method: 'cancel', args: [id] });
        } catch {
          /* The owned worker may have exited before the timeout. */
        }
        reject(new Error(message));
      };
      const cancel = () => fail('The task was canceled.');
      let timer = setTimeout(() => fail('Background operation timed out.'), timeout);
      signal?.addEventListener('abort', cancel, { once: true });
      this.pending.set(id, { resolve, reject, timer, cleanup, progress, pause });
      try {
        this.child.postMessage({ id, method, args });
        const hold = (paused: boolean) => {
          const call = this.pending.get(id);
          if (!call) return;
          clearTimeout(timer);
          if (!paused) timer = setTimeout(() => fail('Background operation timed out.'), timeout);
          call.timer = timer;
          this.child?.postMessage({ id: randomUUID(), method: 'pause', args: [id, paused] });
          endRest?.();
          endRest = paused ? pause!.rest() : undefined;
        };
        unheard = pause?.listen(hold);
        if (pause?.paused) hold(true);
      } catch (error) {
        clearTimeout(timer);
        cleanup();
        this.pending.delete(id);
        reject(error);
      }
    });
  }
  private rejectPending(message: string) {
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.cleanup();
      request.reject(new Error(message));
    }
    this.pending.clear();
  }
  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closed = true;
    this.rejectPending('Background file services are shutting down.');
    const child = this.child;
    if (!child) return (this.closing = Promise.resolve());
    return (this.closing = (async () => {
      // Workers only read source files and write derived metadata. Allow a
      // checkpoint, then stop only this owned worker if reads are stuck.
      await this.send('close', [], undefined, 2000).catch(() => {});
      if (child.thread) {
        await child.thread.terminate();
        return;
      }
      const processChild = child.process!;
      const pid = processChild.pid;
      let exited = pid === undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const stopped = new Promise<void>((resolve) => {
        child.exit(() => {
          exited = true;
          clearTimeout(timer);
          resolve();
        }, true);
        timer = setTimeout(resolve, 1000);
      });
      processChild.kill();
      if (!exited) await stopped;
      clearTimeout(timer);
      if (!exited && pid !== undefined) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
        }
      }
    })());
  }
}

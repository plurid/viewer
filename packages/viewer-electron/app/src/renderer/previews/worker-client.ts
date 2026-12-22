import { tr } from '@/domain/language/text';
import { restoreReaderError } from '@/domain/previews/reader-problem';
import type { ReaderProblemFields } from '@/domain/previews/reader-problem';
/** One view owns its worker. Late replies cannot complete a cancelled request. */
export class PreviewWorker {
  private worker: Worker;
  private next = 0;
  private stopped = false;
  private pending = new Map<number, (error?: Error, value?: unknown) => void>();
  constructor(
    create: () => Worker,
    private name: string,
    private timeout = 15000,
  ) {
    this.worker = create();
    this.worker.onmessage = (
      event: MessageEvent<{ id: number; value?: unknown; error?: string } & ReaderProblemFields>,
    ) => {
      const reply = event.data;
      this.pending.get(reply.id)?.(
        reply.error !== undefined ? restoreReaderError(reply.error, reply) : undefined,
        reply.value,
      );
    };
    this.worker.onerror = (event) => {
      event.preventDefault();
      this.close(new Error(tr('{name} stopped. Try again.', { name: this.name })));
    };
    this.worker.onmessageerror = () =>
      this.close(new Error(tr('{name} returned unreadable data. Try again.', { name: this.name })));
  }
  request<T>(message: object, signal?: AbortSignal, transfer: Transferable[] = []): Promise<T> {
    if (this.stopped)
      return Promise.reject(new Error(tr('{name} has closed. Try again.', { name: this.name })));
    if (signal?.aborted) return Promise.reject(signal.reason ?? new Error(tr('Preview canceled.')));
    return new Promise((resolve, reject) => {
      const id = ++this.next;
      const finish = (error?: Error, value?: unknown) => {
        if (!this.pending.delete(id)) return;
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        if (error) reject(error);
        else resolve(value as T);
      };
      const cancel = () => finish(signal?.reason ?? new Error(tr('Preview canceled.')));
      const timer = setTimeout(
        () => this.close(new Error(tr('{name} took too long. Try again.', { name: this.name }))),
        this.timeout,
      );
      this.pending.set(id, finish);
      signal?.addEventListener('abort', cancel, { once: true });
      try {
        this.worker.postMessage({ ...message, id }, transfer);
      } catch (error) {
        finish(error as Error);
      }
    });
  }
  close(reason = new Error(tr('Preview closed.'))) {
    if (this.stopped) return;
    this.stopped = true;
    this.worker.terminate();
    for (const finish of this.pending.values()) finish(reason);
  }
}

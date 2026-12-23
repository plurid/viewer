/** A debugger connection to one window of an owned app, with what its page threw and logged. */
import type { PageExpression } from './page-function';

export interface PageConnectionOptions {
  /** Names the window in failure messages, to tell two windows of one app apart. */
  window: string;
  /** Evaluates as if a person had just acted, which clipboard and media calls ask for. */
  userGesture?: boolean;
}

interface Reply {
  id?: number;
  result?: unknown;
  error?: { message: string };
  method?: string;
  params?: {
    exceptionDetails?: ExceptionDetails;
    type?: string;
    args?: { value?: unknown; description?: string }[];
  };
}

interface ExceptionDetails {
  text?: string;
  exception?: { description?: string };
}

interface PendingCommand {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

const commandTimeoutMs = 15_000;

export class PageConnection {
  /** Every exception the page did not catch, once `Runtime.enable` was sent. */
  readonly exceptions: string[] = [];
  /** What the page wrote to its console, as JSON, once `Runtime.enable` was sent. */
  readonly log: string[] = [];
  private nextID = 0;
  private readonly pending = new Map<number, PendingCommand>();

  private constructor(
    private readonly socket: WebSocket,
    private readonly options: PageConnectionOptions,
  ) {
    socket.addEventListener('message', (event) => this.receive(JSON.parse(String(event.data))));
    socket.addEventListener('close', () => {
      for (const command of this.pending.values())
        command.reject(new Error('Native debugging target closed.'));
      this.pending.clear();
    });
  }

  static async open(url: string, options: PageConnectionOptions): Promise<PageConnection> {
    const socket = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true });
      socket.addEventListener(
        'error',
        () => reject(new Error(`${options.window} debugging connection failed`)),
        { once: true },
      );
    });
    return new PageConnection(socket, options);
  }

  get isOpen(): boolean {
    return this.socket.readyState === WebSocket.OPEN;
  }

  close(): void {
    this.socket.close();
  }

  command<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<T> {
    const id = ++this.nextID;
    return new Promise<T>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${this.options.window} CDP timeout: ${method}`));
      }, commandTimeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timeout);
          resolve(value as T);
        },
        reject: (error) => {
          clearTimeout(timeout);
          reject(error);
        },
      });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate<R>(expression: PageExpression<R>): Promise<Awaited<R>> {
    const reply = await this.command<{
      result: { value: Awaited<R> };
      exceptionDetails?: ExceptionDetails;
    }>('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: this.options.userGesture ?? false,
    });
    const failure = reply.exceptionDetails;
    if (failure)
      throw new Error(
        failure.exception?.description ||
          failure.text ||
          `${this.options.window} evaluation failed`,
      );
    return reply.result.value;
  }

  private receive(message: Reply): void {
    if (message.id !== undefined) {
      const command = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) command?.reject(new Error(message.error.message));
      else command?.resolve(message.result);
    }
    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params?.exceptionDetails;
      this.exceptions.push(
        details?.exception?.description || details?.text || 'Renderer exception',
      );
    }
    if (message.method === 'Runtime.consoleAPICalled')
      this.log.push(
        JSON.stringify({
          type: message.params?.type,
          args: message.params?.args?.map((arg) => arg.value ?? arg.description),
        }),
      );
  }
}

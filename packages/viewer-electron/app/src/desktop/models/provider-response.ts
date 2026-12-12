type ResponseProblem = 'size' | 'empty' | 'json' | 'read';

const responseProblems: Record<ResponseProblem, string> = {
  size: 'Provider response exceeded its size limit.',
  empty: 'The provider returned an empty response.',
  json: 'The provider returned invalid JSON.',
  read: 'The provider response could not be read.',
};

export class ProviderResponseError extends Error {
  constructor(readonly problem: ResponseProblem) {
    super(responseProblems[problem]);
  }
}

/** Neither network errors nor JSON parser excerpts may expose request or response text. */
export function providerAbort(signal: AbortSignal): DOMException {
  const timeout = signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError';
  return new DOMException(
    timeout ? 'The provider request timed out.' : 'The provider request was canceled.',
    timeout ? 'TimeoutError' : 'AbortError',
  );
}

/** OS credential access may outlive cancellation. Consume its late result without
 * letting the cancelled caller proceed to a network request. */
export function waitForProvider<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const clean = () => signal.removeEventListener('abort', cancel);
    const cancel = () => {
      clean();
      reject(providerAbort(signal));
    };
    signal.addEventListener('abort', cancel, { once: true });
    void work.then(
      (value) => {
        clean();
        resolve(value);
      },
      (error: unknown) => {
        clean();
        reject(error);
      },
    );
    if (signal.aborted) cancel();
  });
}

export async function requestProvider(
  request: typeof fetch,
  url: string,
  options: RequestInit & { signal: AbortSignal },
): Promise<Response> {
  if (options.signal.aborted) throw providerAbort(options.signal);
  try {
    return await request(url, options);
  } catch {
    if (options.signal.aborted) throw providerAbort(options.signal);
    throw new Error('Provider connection failed. Check your connection and endpoint in Settings.');
  }
}

/** Decode in the same promise as the bounded read. An extra async wrapper delays release
 * of the provider check slot when a person cancels and immediately retries. */
async function readProviderResponse<T>(
  response: Response,
  signal: AbortSignal,
  limit: number,
  decode: (bytes: Buffer) => T,
): Promise<T> {
  if (signal.aborted) {
    void response.body?.cancel().catch(() => {});
    throw providerAbort(signal);
  }
  if (Number(response.headers.get('content-length')) > limit) {
    void response.body?.cancel().catch(() => {});
    throw new ProviderResponseError('size');
  }
  if (!response.body) throw new ProviderResponseError('empty');
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  let chunks = 0;
  let rejectAbort!: (error: DOMException) => void;
  const aborted = new Promise<never>((_resolve, reject) => {
    rejectAbort = reject;
  });
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  const onAbort = () => {
    rejectAbort(providerAbort(signal));
    cancel();
  };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    while (true) {
      const { value, done } = await Promise.race([reader.read(), aborted]);
      if (signal.aborted) throw providerAbort(signal);
      if (done) break;
      size += value.byteLength;
      if (size > limit || ++chunks > 16_384) {
        cancel();
        throw new ProviderResponseError('size');
      }
      parts.push(value);
    }
  } catch (error) {
    if (signal.aborted) throw providerAbort(signal);
    if (error instanceof ProviderResponseError) throw error;
    cancel();
    throw new ProviderResponseError('read');
  } finally {
    signal.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }
  return decode(Buffer.concat(parts, size));
}

export function providerResponseBytes(
  response: Response,
  signal: AbortSignal,
  limit: number,
): Promise<Buffer> {
  return readProviderResponse(response, signal, limit, (bytes) => bytes);
}

export function providerResponseJSON(
  response: Response,
  signal: AbortSignal,
  limit = 4_000_000,
): Promise<unknown> {
  return readProviderResponse(response, signal, limit, (bytes): unknown => {
    try {
      return JSON.parse(bytes.toString('utf8'));
    } catch {
      throw new ProviderResponseError(bytes.length ? 'json' : 'empty');
    }
  });
}

import { WebPreviewError } from './web/policy';
import path from 'node:path';
import { realpath } from 'node:fs/promises';
import { assertLocalPath } from '@/desktop/files/local-path';

const resolvedLocalPath = (file: string) => {
  assertLocalPath(file);
  return path.resolve(file);
};

export function previewContains(root: string, file: string): boolean {
  assertLocalPath(root);
  assertLocalPath(file);
  const relative = path.relative(root, file);
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))
  );
}

/** Each in-flight request remembers invalidated roots until its canonical paths
 * are known. A late symlink resolution cannot resurrect revoked preview bytes. */
export class PreviewScope {
  private paths = new Set<string>();
  private invalidated = new Set<string>();
  private expired = false;
  private pending = new Set<Promise<void>>();
  private abort = new AbortController();
  readonly signal = this.abort.signal;
  constructor(files: readonly string[]) {
    for (const file of files) this.paths.add(resolvedLocalPath(file));
  }
  add(file: string): void {
    this.paths.add(resolvedLocalPath(file));
    this.check();
  }
  invalidate(root?: string, canonical?: Promise<string | undefined>): void {
    if (root) this.invalidated.add(resolvedLocalPath(root));
    else this.expired = true;
    if (canonical) {
      const pending = canonical
        .then((actual) => {
          if (actual) this.invalidated.add(resolvedLocalPath(actual));
          this.cancelIfExpired();
        })
        .finally(() => this.pending.delete(pending));
      this.pending.add(pending);
    }
    // Fail closed rather than retaining an unbounded invalidation history.
    if (this.invalidated.size > 128) this.expired = true;
    this.cancelIfExpired();
  }
  affects(roots: readonly string[]): boolean {
    return roots.some((root) => [...this.paths].some((file) => previewContains(root, file)));
  }
  private cancelIfExpired(): void {
    if (
      this.expired ||
      [...this.invalidated].some((root) =>
        [...this.paths].some((file) => previewContains(root, file)),
      )
    )
      this.abort.abort(new WebPreviewError(404, 'This preview request has expired.'));
  }
  async finish(): Promise<void> {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
    this.check();
  }
  check(): void {
    this.signal.throwIfAborted();
    if (
      this.expired ||
      [...this.invalidated].some((root) =>
        [...this.paths].some((file) => previewContains(root, file)),
      )
    ) {
      this.abort.abort(new WebPreviewError(404, 'This preview request has expired.'));
      this.signal.throwIfAborted();
    }
  }
}

export class PreviewWork {
  private tasks = new Map<Promise<unknown>, PreviewScope>();
  private closed = false;
  track<T>(
    files: readonly string[],
    run: (scope: PreviewScope) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (this.closed)
      return Promise.reject(new WebPreviewError(404, 'Preview resources have closed.'));
    if (this.tasks.size >= 512)
      return Promise.reject(
        new WebPreviewError(429, 'Too many preview requests. Close some previews and try again.'),
      );
    const scope = new PreviewScope(files);
    const cancel = () => scope.invalidate();
    if (signal?.aborted) cancel();
    else signal?.addEventListener('abort', cancel, { once: true });
    const task = run(scope)
      .then(async (value) => {
        await scope.finish();
        return value;
      })
      .finally(() => {
        this.tasks.delete(task);
        signal?.removeEventListener('abort', cancel);
      });
    this.tasks.set(task, scope);
    return task;
  }
  invalidate(root?: string): Promise<string | undefined> {
    if (root) assertLocalPath(root);
    const canonical = root ? realpath(root).catch(() => root) : Promise.resolve(undefined);
    for (const scope of this.tasks.values()) scope.invalidate(root, root ? canonical : undefined);
    return canonical;
  }
  async drain(roots?: readonly string[]): Promise<void> {
    // Canonical paths may still be resolving. Wait for the bounded requests,
    // preserving independent resources and streams throughout that wait.
    await Promise.allSettled(
      [...this.tasks].filter(([, scope]) => !roots || scope.affects(roots)).map(([task]) => task),
    );
  }
  stop(): void {
    this.closed = true;
    // without a root there is no path to resolve: the promise only settles
    void this.invalidate();
  }
}

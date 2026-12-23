import { createElement, useEffect, useState, useSyncExternalStore } from 'react';
import type { ComponentType } from 'react';

/** A component whose code loads the first time it renders, or ahead of that with `preload`. */
export interface LazyComponent<Props extends object> {
  (props: Props): React.ReactNode;
  /** Loads the code before it is needed. A failed load is tried again at the next call. */
  preload(): Promise<void>;
  /** Whether the code has arrived, for a holder that shows something until then. */
  useLoaded(): boolean;
}

/**
 * Rarely opened dialogs and windows stay out of the code every window parses at startup.
 *
 * It renders nothing until its code arrives, and then shows at once. `React.lazy` suspends instead,
 * and React can hold a suspended part back until 300 ms after its fallback appeared, even when the
 * code took 10 ms and even when it had been fetched ahead. A failed load is thrown while rendering,
 * for the nearest error boundary, as `React.lazy` throws it.
 */
export function lazyComponent<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
): LazyComponent<Props> {
  let loaded: ComponentType<Props> | undefined;
  let loading: Promise<void> | undefined;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const preload = (): Promise<void> => {
    loading ??= load().then(
      (component) => {
        loaded = component;
        for (const listener of listeners) listener();
      },
      (error: unknown) => {
        loading = undefined;
        throw error;
      },
    );
    return loading;
  };
  function Lazy(props: Props) {
    const Component = useSyncExternalStore(subscribe, () => loaded);
    const [failure, setFailure] = useState<{ error: unknown }>();
    useEffect(() => {
      let live = true;
      preload().catch((error: unknown) => {
        if (live) setFailure({ error });
      });
      return () => {
        live = false;
      };
    }, []);
    if (failure) throw failure.error;
    return Component ? createElement(Component, props) : null;
  }
  return Object.assign(Lazy, {
    preload,
    useLoaded: () => useSyncExternalStore(subscribe, () => loaded !== undefined),
  });
}

/**
 * Loads each part's code in turn while the window has nothing else to do, so an ordinary first
 * action finds it there. A part that fails to load is left for its first use, which reports it.
 */
export function preloadWhenIdle(parts: readonly { preload(): Promise<void> }[]): () => void {
  // only a browser window has idle time to give; a test document has none
  if (typeof requestIdleCallback !== 'function') return () => {};
  const waiting = [...parts];
  let request = 0;
  const next = () => {
    const part = waiting.shift();
    if (!part) return;
    void part
      .preload()
      .catch(() => {})
      .finally(schedule);
  };
  const schedule = () => {
    if (waiting.length) request = requestIdleCallback(next, { timeout: 2000 });
  };
  schedule();
  return () => {
    waiting.length = 0;
    cancelIdleCallback(request);
  };
}

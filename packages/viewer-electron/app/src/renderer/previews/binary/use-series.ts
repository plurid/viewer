import { useEffect, useState } from 'react';
import { previewProblem } from '@/renderer/previews/preview-problem';
import type { PreviewContext } from '@/renderer/previews/contracts';
import type { Resource } from '@/domain/contracts';

type Series<Info, Item> = {
  info(signal: AbortSignal): Promise<Info>;
  read(dataset: number, index: number, signal: AbortSignal): Promise<Item>;
  close(): void;
};
type Opened<Info, Item> = { id: string } & (
  { session: Series<Info, Item>; info: Info } | { error: string }
);

export function useSeries<Info, Item>(
  { resource, signal }: PreviewContext,
  open: (resource: Resource) => Series<Info, Item>,
  problem: string,
) {
  const [result, set] = useState<Opened<Info, Item>>();
  useEffect(() => {
    if (signal.aborted) return;
    const session = open(resource);
    const own = new AbortController();
    const active = AbortSignal.any([own.signal, signal]);
    active.addEventListener('abort', session.close, { once: true });
    const id = resource.id;
    void session.info(active).then(
      (info) => {
        if (!active.aborted) set({ id, session, info });
      },
      (error) => {
        session.close();
        if (!active.aborted) set({ id, error: previewProblem(error, problem) });
      },
    );
    return () => own.abort();
  }, [resource, signal, open, problem]);
  return result?.id === resource.id ? result : undefined;
}

export function useSeriesItem<Info, Item>(
  session: Series<Info, Item>,
  dataset: number,
  slice: number,
  signal: AbortSignal,
  problem: string,
) {
  const [result, set] = useState<
    { session: Series<Info, Item>; dataset: number; slice: number } & (
      { data: Item } | { error: string }
    )
  >();
  useEffect(() => {
    const own = new AbortController();
    const active = AbortSignal.any([own.signal, signal]);
    void session.read(dataset, slice, active).then(
      (data) => {
        if (!active.aborted) set({ session, dataset, slice, data });
      },
      (error) => {
        if (!active.aborted)
          set({ session, dataset, slice, error: previewProblem(error, problem) });
      },
    );
    return () => own.abort();
  }, [session, dataset, slice, signal, problem]);
  return result?.session === session && result.dataset === dataset && result.slice === slice
    ? result
    : undefined;
}

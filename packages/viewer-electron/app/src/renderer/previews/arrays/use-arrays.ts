import type { PreviewContext } from '../contracts';
import { useSeries, useSeriesItem } from '../binary/use-series';
import { openArrays, type ArraySession } from './session';

const problem = 'Viewer could not read this array within the preview limits.';
export function useArrays(context: PreviewContext) {
  return useSeries(context, openArrays, problem);
}

export function useSlice(
  session: ArraySession,
  dataset: number,
  slice: number,
  signal: AbortSignal,
) {
  return useSeriesItem(session, dataset, slice, signal, problem);
}

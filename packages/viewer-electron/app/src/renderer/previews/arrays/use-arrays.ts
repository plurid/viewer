import { tr } from '@/domain/language/text';
import type { PreviewContext } from '@/renderer/previews/contracts';
import { useSeries, useSeriesItem } from '@/renderer/previews/binary/use-series';
import { openArrays, type ArraySession } from './session';

const problem = tr('Viewer could not read this array within the preview limits.');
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

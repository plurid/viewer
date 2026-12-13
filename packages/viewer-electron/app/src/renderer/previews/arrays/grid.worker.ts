import { openArray } from '../../../domain/previews/arrays/open';
import { receiveSeries } from '../binary/receive-series';

receiveSeries(
  async (source, extension) => {
    const series = await openArray(source, extension);
    return {
      info: series.map((item) => item.info),
      read: (dataset, slice) => series[dataset]!.read(slice),
    };
  },
  (value) => [value.values.buffer],
);

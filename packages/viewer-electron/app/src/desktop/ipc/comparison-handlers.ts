import type { ApiHandlers } from './schemas';
import type { Comparisons } from '@/desktop/comparison/comparison';
import type { Duplicates } from '@/desktop/comparison/duplicates';
import type { ComparisonSourceWatches } from '@/desktop/comparison/source-watches';

type ComparisonHandlers = Pick<ApiHandlers, 'compare' | 'duplicates'>;
interface ComparisonPorts {
  comparisons: Pick<Comparisons, 'run' | 'cancel'>;
  sourceWatches: Pick<ComparisonSourceWatches, 'watch' | 'release'>;
  duplicates: Pick<Duplicates, 'run' | 'cancel'>;
}

/** Each run is cancelled by the ID its renderer chose for it. */
export function createComparisonHandlers(ports: ComparisonPorts): ComparisonHandlers {
  return {
    compare: async ([request], owner) => {
      switch (request.kind) {
        case 'run':
          return ports.comparisons.run(request.id, request.left, request.right, request.hashes);
        case 'cancel':
          ports.comparisons.cancel(request.id);
          return null;
        case 'watch':
          await ports.sourceWatches.watch(owner, request.id, request.left, request.right);
          return null;
        case 'release':
          ports.sourceWatches.release(owner, request.id);
          return null;
      }
    },
    duplicates: ([request]) => {
      if (request.kind === 'cancel') {
        ports.duplicates.cancel(request.id);
        return null;
      }
      return ports.duplicates.run(request.id, request.roots);
    },
  };
}

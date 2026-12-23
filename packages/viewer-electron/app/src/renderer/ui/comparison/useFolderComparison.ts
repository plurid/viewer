import { useEffect, useRef, useState } from 'react';
import type { ComparisonResult } from '@/domain/comparison/folders';
import type { ComparisonSourcesReport } from '@/domain/comparison/sources';
import {
  carryChoices,
  suggestedChoices,
  type CarriedChoices,
} from '@/domain/comparison/copy-choices';
import { errorText } from '@/renderer/ui/error-text';

export interface ComparedLocations {
  left: string;
  right: string;
  hashes: boolean;
}
type SourcesState = Pick<ComparisonSourcesReport, 'sides'>;

const noChoices: CarriedChoices = { chosen: new Set(), outdated: new Set(), dropped: 0 };

/** Ends a run's watch. A window that closes ends its own, so a refusal here changes nothing. */
const releaseWatch = (id: string) =>
  void window.viewer.compare({ kind: 'release', id }).catch(() => {});

/**
 * The comparison of two folders or files: its rows, the person's ticks, and whether the files are
 * still what was compared. The desktop watches both locations from before the comparison reads them.
 */
export function useFolderComparison() {
  const [result, setResult] = useState<ComparisonResult>();
  const [choices, setChoices] = useState(noChoices);
  const [sources, setSources] = useState<SourcesState>();
  const [running, setRunning] = useState('');
  const [error, setError] = useState('');
  /** The run whose locations are watched. */
  const watched = useRef('');

  useEffect(
    () =>
      window.viewer.onEvent?.((event) => {
        if (event.type === 'comparison-sources' && event.report.id === watched.current)
          setSources(event.report);
      }),
    [],
  );

  const stopWatching = () => {
    if (!watched.current) return;
    releaseWatch(watched.current);
    watched.current = '';
  };
  useEffect(() => stopWatching, []);

  /** Compares the locations; answers whether there is a new result. */
  const run = async (
    { left, right, hashes }: ComparedLocations,
    choose: (next: ComparisonResult) => CarriedChoices,
  ): Promise<boolean> => {
    const id = crypto.randomUUID();
    setRunning(id);
    setError('');
    stopWatching();
    watched.current = id;
    setSources(undefined);
    // a location that cannot be watched can still be compared; the result then says it is not
    const watching = await window.viewer.compare({ kind: 'watch', id, left, right }).then(
      () => true,
      () => false,
    );
    let compared = false;
    try {
      const next = await window.viewer.compare({ kind: 'run', id, left, right, hashes });
      if (next) {
        setResult(next);
        setChoices(choose(next));
        compared = true;
      }
    } catch (value) {
      setError(errorText(value));
    }
    // an earlier result still shown was not read under this watch
    if (!compared || !watching) stopWatching();
    setRunning('');
    return compared;
  };

  return {
    result,
    ...choices,
    sources,
    /** A later change would be noticed. */
    watching: !!watched.current,
    running,
    error,
    setError,

    compare: (locations: ComparedLocations) =>
      run(locations, (next) => ({ ...noChoices, chosen: suggestedChoices(next) })),

    /** Compares the same locations again and keeps the person's ticks. */
    async refresh(): Promise<void> {
      if (!result) return;
      await run(result, (next) => carryChoices(result, choices, next));
    },

    cancel(): void {
      if (running) void window.viewer.compare({ kind: 'cancel', id: running });
    },

    /** Forgets a result whose locations are no longer the ones asked about. */
    clear(): void {
      stopWatching();
      setResult(undefined);
    },

    stopWatching,

    /** The person looked at a row and ticked or unticked it: it is no longer out of date. */
    choose(path: string, ticked: boolean): void {
      const chosen = new Set(choices.chosen);
      if (ticked) chosen.add(path);
      else chosen.delete(path);
      const outdated = new Set(choices.outdated);
      outdated.delete(path);
      setChoices({ ...choices, chosen, outdated });
    },
  };
}
export type FolderComparison = ReturnType<typeof useFolderComparison>;

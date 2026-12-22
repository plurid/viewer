import { tr } from '@/domain/language/text';
import { useEffect, useRef, useState } from 'react';
import type { FileEntry } from '@/domain/contracts';
import { errorText } from '@/renderer/ui/error-text';
import { sourceVersion } from '@/domain/files/inspection';
import type { OptimizationOptions } from '@/domain/operations/optimization';
import type {
  OptimizationCandidate,
  OptimizationComparison,
} from '@/domain/operations/optimization-review';
import { savesSpace } from './optimization-outcome';
import { report } from '@/renderer/state/store';

export interface OptimizationRow {
  file: FileEntry;
  candidate?: OptimizationCandidate;
  preparing?: boolean;
  /** Left without a copy when the person stopped the batch. */
  stopped?: boolean;
  selected: boolean;
  exported?: boolean;
  error?: string;
}
/** The dialog owns preparation and comparison leases. Queued exports keep their
 * desktop capabilities until the operation journal has finished with them. */
export function useOptimizationSession(files: FileEntry[]) {
  const [rows, setRows] = useState<OptimizationRow[]>(() =>
    files.map((file) => ({ file, selected: false })),
  );
  const [preparing, setPreparing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [jobs, setJobs] = useState<string[]>([]);
  const [comparison, setComparison] = useState<OptimizationComparison>();
  const [reviewing, setReviewing] = useState('');
  const [error, setError] = useState('');
  const state = useRef({
    live: true,
    generation: 0,
    request: '',
    candidates: new Set<string>(),
    jobs: new Set<string>(),
    review: 0,
    exportGeneration: 0,
  });
  const update = (file: string, patch: Partial<OptimizationRow>) =>
    setRows((values) => values.map((row) => (row.file.path === file ? { ...row, ...patch } : row)));
  const release = (ids: string[]) => {
    ids.forEach((id) => state.current.candidates.delete(id));
    if (ids.length) void window.viewer.optimization({ kind: 'release', ids }).catch(report);
  };
  const releaseComparison = (value?: OptimizationComparison) => {
    if (value)
      for (const resource of [value.original, value.candidate])
        void window.viewer.release(resource.id).catch(report);
  };
  const comparisonRef = useRef<OptimizationComparison | undefined>(undefined);
  const clearReview = () => {
    state.current.review++;
    releaseComparison(comparisonRef.current);
    comparisonRef.current = undefined;
    setComparison(undefined);
    setReviewing('');
  };
  const reset = () => {
    const active = state.current;
    active.generation++;
    if (active.request)
      void window.viewer.optimization({ kind: 'cancel', requestID: active.request }).catch(report);
    release([...active.candidates]);
    clearReview();
    setRows(files.map((file) => ({ file, selected: false })));
    setJobs([]);
    setPreparing(false);
    setSaving(false);
    setError('');
  };
  useEffect(() => {
    const active = state.current;
    active.live = true;
    return () => {
      active.live = false;
      active.generation++;
      active.review++;
      if (active.request)
        void window.viewer
          .optimization({ kind: 'cancel', requestID: active.request })
          .catch(report);
      release([...active.candidates]);
      releaseComparison(comparisonRef.current);
    };
    // This hook belongs to one selection for the lifetime of its dialog.
  }, []);
  /** Makes the copies that are missing; or those of `again`, from the files as they are now. */
  const prepare = async (options: OptimizationOptions, again?: readonly string[]) => {
    const active = state.current;
    const generation = ++active.generation;
    setPreparing(true);
    setError('');
    clearReview();
    try {
      const wanted = (row: OptimizationRow) =>
        again ? again.includes(row.file.path) : !row.candidate;
      for (const row of rows.filter(wanted)) {
        if (!active.live || active.generation !== generation) break;
        if (row.candidate) release([row.candidate.id]);
        update(row.file.path, {
          preparing: true,
          stopped: false,
          error: undefined,
          candidate: undefined,
          selected: false,
          exported: false,
        });
        try {
          const file = again ? await window.viewer.stat(row.file.path) : row.file;
          if (!active.live || active.generation !== generation) break;
          const requestID = crypto.randomUUID();
          active.request = requestID;
          const value = await window.viewer.optimization({
            kind: 'prepare',
            requestID,
            source: file.path,
            version: sourceVersion(file),
            options,
          });
          if (value?.kind !== 'prepared')
            throw new Error(tr("Viewer couldn't make a smaller copy. Try again."));
          if (!active.live || active.generation !== generation) {
            release([value.id]);
            break;
          }
          active.candidates.add(value.id);
          update(row.file.path, {
            file: value.source,
            candidate: value,
            preparing: false,
            // in a batch, a copy still over its size limit waits for the person to choose it
            selected: savesSpace(value) && (files.length === 1 || value.targetSize?.met !== false),
          });
        } catch (reason) {
          if (active.live && active.generation === generation)
            update(row.file.path, { preparing: false, error: errorText(reason) });
        } finally {
          if (active.generation === generation) active.request = '';
        }
      }
    } finally {
      if (active.live && active.generation === generation) setPreparing(false);
    }
  };
  const review = async (candidate: OptimizationCandidate) => {
    clearReview();
    const sequence = state.current.review;
    setReviewing(candidate.id);
    setError('');
    try {
      const value = await window.viewer.optimization({ kind: 'review', id: candidate.id });
      if (value?.kind !== 'review')
        throw new Error(tr('The comparison could not be opened. Try again.'));
      if (!state.current.live || state.current.review !== sequence) {
        releaseComparison(value);
        return;
      }
      comparisonRef.current = value;
      setComparison(value);
    } catch (reason) {
      if (state.current.live && state.current.review === sequence) setError(errorText(reason));
    } finally {
      if (state.current.live && state.current.review === sequence) setReviewing('');
    }
  };
  const save = async (destination: string, sourceRoot?: string) => {
    const generation = state.current.exportGeneration;
    setSaving(true);
    setError('');
    try {
      const value = await window.viewer.optimization({
        kind: 'export',
        destination,
        sourceRoot,
        ids: rows.flatMap((row) => (row.selected && row.candidate ? [row.candidate.id] : [])),
      });
      if (value?.kind !== 'exported') throw new Error(tr('The export did not start. Try again.'));
      value.jobs.forEach((id) => state.current.jobs.add(id));
      if (state.current.exportGeneration !== generation)
        await Promise.all(value.jobs.map((id) => window.viewer.cancelJob(id)));
      if (state.current.live) {
        setJobs((ids) => [...ids, ...value.jobs]);
        setRows((values) =>
          values.map((row) => {
            if (!row.selected) return row;
            const failure = value.failures.find((item) => item.path === row.file.path);
            return { ...row, selected: false, exported: !failure, error: failure?.message };
          }),
        );
      }
    } catch (reason) {
      if (state.current.live) setError(errorText(reason));
    } finally {
      if (state.current.live) setSaving(false);
    }
  };
  const cancel = async () => {
    const active = state.current;
    active.generation++;
    active.exportGeneration++;
    if (active.request)
      await window.viewer.optimization({ kind: 'cancel', requestID: active.request });
    await Promise.all([...active.jobs].map((id) => window.viewer.cancelJob(id)));
    active.request = '';
    setRows((values) =>
      values.map((row) =>
        row.candidate || row.exported || row.error
          ? row
          : { ...row, preparing: false, stopped: true },
      ),
    );
    setPreparing(false);
    setSaving(false);
  };
  return {
    rows,
    preparing,
    saving,
    jobs,
    comparison,
    reviewing,
    error,
    prepare,
    review,
    save,
    cancel,
    reset,
    select: (file: string, selected: boolean) => update(file, { selected }),
    clearReview,
  };
}

export type OptimizationSession = ReturnType<typeof useOptimizationSession>;

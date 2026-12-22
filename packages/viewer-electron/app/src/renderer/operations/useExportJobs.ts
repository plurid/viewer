import { tr } from '@/domain/language/text';
import { useMemo, useSyncExternalStore } from 'react';
import type { OperationJob } from '@/domain/contracts';
import { isActiveJob } from '@/domain/operations/jobs';
import { getState, subscribe } from '@/renderer/state/core';

interface ExportStatus {
  jobs: OperationJob[];
  starting: boolean;
  problem?: string;
}

/** Keep only this export's receipts while its view is open. The operations list has a separate limit. */
function watchExport(ids: string[]) {
  const wanted = new Set(ids);
  const known = new Map<string, OperationJob>();
  let snapshot: ExportStatus = { jobs: [], starting: !!ids.length };
  let listed: readonly OperationJob[] | undefined;
  function read(jobs: readonly OperationJob[], checked = false) {
    let changed = false;
    for (const job of jobs) {
      if (!wanted.has(job.id)) continue;
      const previous = known.get(job.id);
      if (previous && previous.revision >= job.revision) continue;
      known.set(job.id, job);
      changed = true;
    }
    if (!changed && !checked) return;
    const missing = known.size < wanted.size;
    const unavailable = missing && (checked || !!snapshot.problem);
    snapshot = {
      jobs: ids.flatMap((id) => known.get(id) ?? []),
      starting: missing && !unavailable,
      ...(unavailable
        ? {
            problem: tr(
              'Export status unavailable. Check File Operations and the destination before trying again.',
            ),
          }
        : {}),
    };
  }
  function status() {
    const current = getState().jobs;
    if (listed !== current) {
      listed = current;
      if (wanted.size) read(current);
    }
    return snapshot;
  }
  function listen(notify: () => void) {
    if (!wanted.size) return () => {};
    let live = true;
    const stop = subscribe(() => {
      const was = snapshot;
      if (was !== status()) notify();
    });
    // The operation ID and its first event may arrive in either order. Recover one missed event.
    const timer = status().starting
      ? setTimeout(async () => {
          if (!status().starting) return;
          let jobs: OperationJob[] = [];
          try {
            jobs = await window.viewer.jobs();
          } catch {
            /* The view reports unavailable status. */
          }
          if (!live || !status().starting) return;
          read(jobs, true);
          notify();
        }, 500)
      : undefined;
    return () => {
      live = false;
      clearTimeout(timer);
      stop();
    };
  }
  return { listen, status };
}

export function useExportJobs(ids: readonly string[]) {
  const key = JSON.stringify(ids);
  const observer = useMemo(() => watchExport(JSON.parse(key)), [key]);
  const status = useSyncExternalStore(observer.listen, observer.status);
  return { ...status, working: status.starting || status.jobs.some(isActiveJob) };
}

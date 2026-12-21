import { useEffect } from 'react';
import type { OperationJob } from '../../domain/contracts';
import { getState, subscribe } from '../state/core';

/** Beyond this, a glow on every row is noise, not news. */
const mostRows = 40;
/** When to look for the new rows: the folder is read again after its job ends. */
const looks = [60, 200, 450, 900, 1600];

const placed = (job: OperationJob): string[] =>
  job.kind === 'copy' || job.kind === 'move' || job.kind === 'duplicate'
    ? job.completed.flatMap((item) => item.destination ?? [])
    : [];

function glow(row: HTMLElement): void {
  // to the row's own color, whatever it is by then
  row.animate([{ backgroundColor: 'var(--selection)', offset: 0 }], {
    duration: 1400,
    easing: 'cubic-bezier(0.3, 0, 0.4, 1)',
  });
}

/**
 * Shows where a copy or a move put its items: each new row or tile glows once, fading, as its
 * folder lists it. Nothing scrolls and nothing is selected.
 */
export function useArrivals(): void {
  useEffect(() => {
    if (typeof document.body.animate !== 'function') return;
    const still = matchMedia('(prefers-reduced-motion: reduce)');
    const timers = new Set<ReturnType<typeof setTimeout>>();
    // jobs that ended before the window opened, or were read again, are not news
    const running = new Set<string>();
    const announce = (paths: string[]) => {
      const awaited = new Set(paths);
      for (const delay of looks) {
        const timer = setTimeout(() => {
          timers.delete(timer);
          if (!awaited.size) return;
          const found = new Set<string>();
          for (const row of document.querySelectorAll<HTMLElement>(
            '[data-file-path], [data-server-item]',
          )) {
            const path = row.dataset.filePath ?? row.dataset.serverItem;
            if (!path || !awaited.has(path)) continue;
            glow(row);
            found.add(path);
          }
          for (const path of found) awaited.delete(path);
        }, delay);
        timers.add(timer);
      }
    };
    const stop = subscribe(() => {
      for (const job of getState().jobs) {
        if (job.status === 'running' || job.status === 'queued') running.add(job.id);
        else if (running.delete(job.id) && job.status === 'completed') {
          const paths = placed(job);
          if (paths.length && paths.length <= mostRows && !still.matches) announce(paths);
        }
      }
    });
    return () => {
      stop();
      for (const timer of timers) clearTimeout(timer);
    };
  }, []);
}

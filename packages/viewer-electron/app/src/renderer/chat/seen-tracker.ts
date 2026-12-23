import { useEffect, useState } from 'react';
import type { RefObject } from 'react';
import { seenReportLimit } from '@/domain/agents/seen-sessions';
import type { SeenReport } from '@/domain/agents/seen-sessions';

type Shown = SeenReport[number];

/** How long a session stays in view, with nothing moving, before it counts as seen. */
const restMs = 1000;
/** Below this scale on the canvas a plane is a thumbnail nobody reads. */
const readableScale = 0.5;
/** What can bring a session into sight without it scrolling: the window coming forward, a dialog
 * over it closing, the canvas being zoomed. */
const wakes = ['focusin', 'pointerup', 'keyup', 'wheel'] as const;

/** Whether the middle of `element` is what the person sees there, large enough to read. */
function inSight(element: HTMLElement): boolean {
  const box = element.getBoundingClientRect();
  if (!box.height || box.height < element.offsetHeight * readableScale) return false;
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  if (!hit) return false;
  const plane = element.closest('[data-plurid-plane]');
  return (
    element.contains(hit) ||
    hit.contains(element) ||
    (!!plane && hit.closest('[data-plurid-plane]') === plane)
  );
}

/**
 * Reports a session as seen only when it really was: in view, uncovered, large enough to read and
 * at rest for a second, in a window that has the person's focus. A session further down a list, in
 * a hidden window or behind a dialog stays new.
 */
export class SeenTracker {
  private watched = new Map<Element, Shown>();
  private inView = new Set<HTMLElement>();
  private observer?: IntersectionObserver;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private report: (sessions: SeenReport) => void) {}
  watch(element: HTMLElement, session: Shown): () => void {
    if (typeof IntersectionObserver === 'undefined') return () => {};
    if (!this.watched.size) this.begin();
    this.watched.set(element, session);
    this.observer?.observe(element);
    return () => {
      this.watched.delete(element);
      this.settle(element);
      if (!this.watched.size) this.end();
    };
  }
  private begin() {
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries)
          if (isIntersecting) this.inView.add(target as HTMLElement);
          else this.inView.delete(target as HTMLElement);
        this.rest();
      },
      { threshold: 0.6 },
    );
    for (const wake of wakes) document.addEventListener(wake, this.rest, { passive: true });
    document.addEventListener('visibilitychange', this.rest);
    window.addEventListener('focus', this.rest);
  }
  private end() {
    clearTimeout(this.timer);
    this.observer?.disconnect();
    this.observer = undefined;
    this.inView.clear();
    for (const wake of wakes) document.removeEventListener(wake, this.rest);
    document.removeEventListener('visibilitychange', this.rest);
    window.removeEventListener('focus', this.rest);
  }
  private settle(element: HTMLElement) {
    this.inView.delete(element);
    this.observer?.unobserve(element);
  }
  private rest = () => {
    clearTimeout(this.timer);
    if (this.inView.size) this.timer = setTimeout(this.look, restMs);
  };
  private look = () => {
    if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
    const seen: Shown[] = [];
    for (const element of [...this.inView]) {
      const session = this.watched.get(element);
      if (!session || seen.length >= seenReportLimit || !inSight(element)) continue;
      seen.push(session);
      this.settle(element);
    }
    if (seen.length) this.report(seen);
  };
}

/** A session that could not be marked as seen stays new, which the next look corrects. */
function reportSeen(sessions: SeenReport) {
  void window.viewer.agentSessions({ kind: 'seen', sessions }).catch(() => {});
}

export function useSeenTracker(): SeenTracker {
  return useState(() => new SeenTracker(reportSeen))[0];
}

/** Marks this version of a session as seen once `element` has been in the person's sight. */
export function useSeen(
  tracker: SeenTracker,
  element: RefObject<HTMLElement | null>,
  id: string | undefined,
  updated: number | undefined,
): void {
  useEffect(() => {
    if (!element.current || !id || updated === undefined) return;
    return tracker.watch(element.current, { id, updated });
  }, [tracker, element, id, updated]);
}

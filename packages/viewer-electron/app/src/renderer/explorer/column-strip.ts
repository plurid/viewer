import { useLayoutEffect, useRef } from 'react';
import { alongReading, readsRightToLeft } from '@/renderer/ui/reading-direction';

/** The least width of the strip's last part while it keeps the place of columns that went. */
const heldWidth = '--column-room-held';

/** Lets the preview take its own width again, as when the person resizes it. */
export function releaseColumnRoom(part: HTMLElement | null): void {
  part?.closest<HTMLElement>('.columns-view')?.style.removeProperty(heldWidth);
}

/** Where a part starts along the line of reading, from the strip's own start. */
const startOf = (strip: HTMLElement, part: HTMLElement): number =>
  readsRightToLeft() ? strip.clientWidth - part.offsetLeft - part.offsetWidth : part.offsetLeft;
/** How far the strip is scrolled along the line of reading: `scrollLeft` is negative in Arabic. */
const scrolled = (strip: HTMLElement): number => alongReading(strip.scrollLeft);

interface ColumnStrip {
  /** The folder the plane shows. Another one is a new strip, which stands where it fits. */
  path: string;
  trail: readonly string[];
  /** The column the strip keeps in view, with as much of the preview's room as fits beside it. */
  directory: string;
  /** The column that has the selection and the keys: the one just clicked. */
  scope: string;
  hasPreview: boolean;
}

/**
 * WHERE THE COLUMNS STRIP STANDS. It moves only to bring a column into view, by the least that
 * does. The preview's room is always at its end, so a preview that opens moves nothing; and when
 * columns go, that room takes their place, so the clicked column stays under the pointer and a
 * second click finds the same row. A plane that resizes gives the held room back.
 */
export function useColumnStrip({ path, trail, directory, scope, hasPreview }: ColumnStrip) {
  const strip = useRef<HTMLDivElement>(null);
  // Kept apart from the element: a strip that gets shorter loses its place before effects run.
  const stood = useRef<{ path: string; left: number }>(undefined);
  useLayoutEffect(() => {
    const element = strip.current;
    if (!element) return;
    const columns = [...element.querySelectorAll<HTMLElement>(':scope > .file-column')];
    const columnOf = (folder: string) =>
      columns.find((column) => column.dataset.folderPath === folder);
    const current = columnOf(directory);
    const room = element.lastElementChild;
    if (!current || !(room instanceof HTMLElement)) return;
    const clicked = columnOf(scope) ?? current;
    const settle = (place?: number) => {
      element.style.removeProperty(heldWidth);
      const width = element.clientWidth;
      const held =
        place !== undefined && startOf(element, clicked) + clicked.offsetWidth > place
          ? place
          : undefined;
      const from = held ?? scrolled(element);
      const spare = Math.max(0, width - current.offsetWidth);
      const right =
        startOf(element, current) + current.offsetWidth + Math.min(room.offsetWidth, spare);
      // both columns when they fit, else the current one
      const first =
        right - startOf(element, clicked) <= width
          ? startOf(element, clicked)
          : startOf(element, current);
      let left = from;
      if (right > from + width) left = Math.max(0, right - width);
      else if (Math.min(first, startOf(element, current)) < from)
        left = Math.min(first, startOf(element, current));
      const missing = left + width - (startOf(element, room) + room.offsetWidth);
      if (held !== undefined && missing > 0)
        element.style.setProperty(heldWidth, `${room.offsetWidth + missing}px`);
      if (scrolled(element) !== left) element.scrollLeft = alongReading(left);
      stood.current = { path, left: scrolled(element) };
    };
    settle(stood.current?.path === path ? stood.current.left : undefined);
    const record = () => {
      stood.current = { path, left: scrolled(element) };
    };
    element.addEventListener('scroll', record, { passive: true });
    // test documents may lack ResizeObserver; Chromium always has it
    if (typeof ResizeObserver === 'undefined')
      return () => element.removeEventListener('scroll', record);
    let width = element.clientWidth;
    const resized = new ResizeObserver(() => {
      const samePlane = element.clientWidth === width;
      width = element.clientWidth;
      settle(samePlane ? scrolled(element) : undefined);
    });
    resized.observe(element);
    for (const column of columns) resized.observe(column);
    resized.observe(room);
    return () => {
      element.removeEventListener('scroll', record);
      resized.disconnect();
    };
  }, [path, trail, directory, scope, hasPreview]);
  return strip;
}

import { useLayoutEffect, useRef } from 'react';

/** The least width of the strip's last part while it keeps the place of columns that went. */
const heldWidth = '--column-room-held';

/** Lets the preview take its own width again, as when the person resizes it. */
export function releaseColumnRoom(part: HTMLElement | null): void {
  part?.closest<HTMLElement>('.columns-view')?.style.removeProperty(heldWidth);
}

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
        place !== undefined && clicked.offsetLeft + clicked.offsetWidth > place ? place : undefined;
      const from = held ?? element.scrollLeft;
      const spare = Math.max(0, width - current.offsetWidth);
      const right = current.offsetLeft + current.offsetWidth + Math.min(room.offsetWidth, spare);
      // both columns when they fit, else the current one
      const first = right - clicked.offsetLeft <= width ? clicked.offsetLeft : current.offsetLeft;
      let left = from;
      if (right > from + width) left = Math.max(0, right - width);
      else if (Math.min(first, current.offsetLeft) < from)
        left = Math.min(first, current.offsetLeft);
      const missing = left + width - (room.offsetLeft + room.offsetWidth);
      if (held !== undefined && missing > 0)
        element.style.setProperty(heldWidth, `${room.offsetWidth + missing}px`);
      if (element.scrollLeft !== left) element.scrollLeft = left;
      stood.current = { path, left: element.scrollLeft };
    };
    settle(stood.current?.path === path ? stood.current.left : undefined);
    const record = () => {
      stood.current = { path, left: element.scrollLeft };
    };
    element.addEventListener('scroll', record, { passive: true });
    // test documents may lack ResizeObserver; Chromium always has it
    if (typeof ResizeObserver === 'undefined')
      return () => element.removeEventListener('scroll', record);
    let width = element.clientWidth;
    const resized = new ResizeObserver(() => {
      const samePlane = element.clientWidth === width;
      width = element.clientWidth;
      settle(samePlane ? element.scrollLeft : undefined);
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

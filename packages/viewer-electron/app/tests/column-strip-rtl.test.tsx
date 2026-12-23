// @vitest-environment jsdom
/**
 * COLUMNS IN ARABIC: the strip runs from right to left, where Chromium counts `scrollLeft` down
 * from 0. It opens on the last column and the preview's room, as it does in every language.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { useColumnStrip } from '@/renderer/explorer/column-strip';

vi.mock('@/renderer/ui/reading-direction', () => ({
  readsRightToLeft: () => true,
  alongReading: (distance: number) => -distance,
}));

const planeWidth = 1000;
const columnWidth = 280;
const roomWidth = 360;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Strip({ trail }: { trail: string[] }) {
  const directory = trail.at(-1)!;
  const strip = useColumnStrip({
    path: '/',
    trail,
    directory,
    scope: directory,
    hasPreview: false,
  });
  return (
    <div ref={strip} data-testid="strip">
      {trail.map((folder) => (
        <div key={folder} className="file-column" data-folder-path={folder} />
      ))}
      <div data-part="room" />
    </div>
  );
}

it('opens with the last column and the preview’s room in view', () => {
  const prototype = HTMLElement.prototype;
  const widthOf = (part: HTMLElement) => (part.dataset.part === 'room' ? roomWidth : columnWidth);
  vi.spyOn(prototype, 'clientWidth', 'get').mockReturnValue(planeWidth);
  vi.spyOn(prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return widthOf(this);
  });
  vi.spyOn(prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
    const before = [...this.parentElement!.children].indexOf(this) * columnWidth;
    return planeWidth - before - widthOf(this);
  });
  let scrolled = 0;
  vi.spyOn(Element.prototype, 'scrollLeft', 'get').mockImplementation(() => scrolled);
  vi.spyOn(Element.prototype, 'scrollLeft', 'set').mockImplementation((left: number) => {
    scrolled = left;
  });
  render(<Strip trail={['/', '/a', '/a/b', '/a/b/c', '/a/b/c/d']} />);
  // five columns and the room are 1760 px in a plane of 1000
  expect(scrolled).toBe(-760);
});

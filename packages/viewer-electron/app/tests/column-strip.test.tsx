// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { releaseColumnRoom, useColumnStrip } from '../src/renderer/explorer/column-strip';

/** A strip laid out as Chromium lays it out: 280 px columns, then the preview's room. */
const columnWidth = 280;
const previewWidth = 360;
let planeWidth = 0;
let scrolled = 0;
const resizeCallbacks = new Set<ResizeObserverCallback>();

const partsOf = (part: HTMLElement) => [...part.parentElement!.children];
const isRoom = (part: HTMLElement) => part.dataset.part === 'room';
const roomWidth = (room: HTMLElement) =>
  Math.max(
    previewWidth,
    planeWidth - (partsOf(room).length - 1) * columnWidth,
    Number.parseFloat(room.parentElement!.style.getPropertyValue('--column-room-held')) || 0,
  );

beforeEach(() => {
  planeWidth = 1000;
  scrolled = 0;
  resizeCallbacks.clear();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly callback: ResizeObserverCallback) {
        resizeCallbacks.add(callback);
      }
      observe() {}
      disconnect() {
        resizeCallbacks.delete(this.callback);
      }
    },
  );
  const prototype = HTMLElement.prototype;
  vi.spyOn(prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return isRoom(this) ? roomWidth(this) : columnWidth;
  });
  vi.spyOn(prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
    return partsOf(this).indexOf(this) * columnWidth;
  });
  vi.spyOn(prototype, 'clientWidth', 'get').mockImplementation(() => planeWidth);
  // a strip that gets shorter loses its place as soon as anything measures it
  const furthest = (strip: Element) => {
    const room = strip.lastElementChild as HTMLElement;
    return Math.max(0, room.offsetLeft + room.offsetWidth - planeWidth);
  };
  vi.spyOn(Element.prototype, 'scrollLeft', 'get').mockImplementation(function (this: Element) {
    scrolled = Math.min(scrolled, furthest(this));
    return scrolled;
  });
  vi.spyOn(Element.prototype, 'scrollLeft', 'set').mockImplementation(function (
    this: Element,
    left: number,
  ) {
    scrolled = Math.min(left, furthest(this));
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

interface StripProps {
  trail: string[];
  /** The column that has the keys; the last one unless a test says. */
  scope?: string;
  path?: string;
  preview?: boolean;
}
function Strip({ trail, scope, path = '/', preview = false }: StripProps) {
  const directory = trail.at(-1)!;
  const strip = useColumnStrip({
    path,
    trail,
    directory,
    scope: scope ?? directory,
    hasPreview: preview,
  });
  return (
    <div className="columns-view" ref={strip}>
      {trail.map((folder) => (
        <div key={folder} className="file-column" data-folder-path={folder} />
      ))}
      <div key={preview ? 'preview' : 'empty'} data-part="room" />
    </div>
  );
}
const deep = ['/', '/a', '/a/b', '/a/b/c', '/a/b/c/d'];
const stripOf = (view: ReturnType<typeof render>) =>
  view.container.querySelector<HTMLElement>('.columns-view')!;
/** Where a column's left edge is on screen. */
const shownAt = (view: ReturnType<typeof render>, folder: string) =>
  view.container.querySelector<HTMLElement>(`[data-folder-path="${folder}"]`)!.offsetLeft -
  stripOf(view).scrollLeft;

it('opens with the last column and the preview’s whole room in view', () => {
  const view = render(<Strip trail={deep} />);
  // five columns and the room are 1760 px in a plane of 1000
  expect(stripOf(view).scrollLeft).toBe(760);
  expect(shownAt(view, '/a/b/c/d')).toBe(360);
});

it('moves nothing when a preview opens or closes', () => {
  const view = render(<Strip trail={deep} />);
  view.rerender(<Strip trail={deep} preview />);
  expect(shownAt(view, '/a/b/c/d')).toBe(360);
  view.rerender(<Strip trail={deep} />);
  expect(shownAt(view, '/a/b/c/d')).toBe(360);
});

it('keeps the clicked column under the pointer when the columns after it go', () => {
  const view = render(<Strip trail={deep} />);
  expect(shownAt(view, '/a/b/c')).toBe(80);
  // a file in the column before the last: its preview takes the last column's place
  view.rerender(<Strip trail={deep.slice(0, 4)} preview />);
  expect(shownAt(view, '/a/b/c')).toBe(80);
  // a folder there next, whose column stands where the other one did
  view.rerender(<Strip trail={[...deep.slice(0, 4), '/a/b/c/e']} scope="/a/b/c" />);
  expect(shownAt(view, '/a/b/c')).toBe(80);
  expect(shownAt(view, '/a/b/c/e')).toBe(360);
});

it('shows a clicked column whole when the plane’s edge cut it, by no more than that', () => {
  const view = render(<Strip trail={deep} />);
  expect(shownAt(view, '/a/b')).toBe(-200);
  view.rerender(<Strip trail={deep.slice(0, 3)} preview />);
  expect(shownAt(view, '/a/b')).toBe(0);
});

it('moves by the least that shows a new column with the preview’s room', () => {
  const view = render(<Strip trail={deep.slice(0, 3)} />);
  expect(stripOf(view).scrollLeft).toBe(200);
  view.rerender(<Strip trail={deep.slice(0, 4)} scope="/a/b" />);
  expect(stripOf(view).scrollLeft).toBe(480);
  expect(shownAt(view, '/a/b')).toBe(80);
});

it('shows the columns before one the keys reach out of view', () => {
  const view = render(<Strip trail={deep} />);
  // Left, from the first column in view to the one before it
  view.rerender(<Strip trail={deep.slice(0, 3)} scope="/a" />);
  expect(stripOf(view).scrollLeft).toBe(200);
  expect(shownAt(view, '/a')).toBe(80);
});

it('gives the held room back when the plane resizes or the person resizes the preview', () => {
  const view = render(<Strip trail={deep} />);
  view.rerender(<Strip trail={deep.slice(0, 4)} preview />);
  const held = () => stripOf(view).style.getPropertyValue('--column-room-held');
  expect(held()).toBe('640px');
  const observed = () =>
    act(() => {
      for (const callback of [...resizeCallbacks]) callback([], {} as ResizeObserver);
    });
  // the observer's own first report changes nothing
  observed();
  expect(held()).toBe('640px');
  expect(shownAt(view, '/a/b/c')).toBe(80);
  releaseColumnRoom(stripOf(view).lastElementChild as HTMLElement);
  observed();
  expect(held()).toBe('');
  expect(stripOf(view).scrollLeft).toBe(480);

  view.rerender(<Strip trail={deep.slice(0, 3)} preview />);
  expect(held()).not.toBe('');
  planeWidth = 1300;
  observed();
  expect(held()).toBe('');
  expect(stripOf(view).scrollLeft).toBe(0);
});

it('starts again in another folder, and never slides between two places in a narrow plane', () => {
  const view = render(<Strip trail={deep} />);
  view.rerender(<Strip path="/other" trail={['/', '/other']} />);
  expect(stripOf(view).scrollLeft).toBe(0);
  planeWidth = 400;
  view.rerender(<Strip path="/a" trail={deep} scope="/a/b/c" />);
  const left = stripOf(view).scrollLeft;
  // the current column whole, with the 120 px of room beside it
  expect(left).toBe(1120);
  view.rerender(<Strip path="/a" trail={[...deep]} scope="/a/b/c" />);
  expect(stripOf(view).scrollLeft).toBe(left);
});

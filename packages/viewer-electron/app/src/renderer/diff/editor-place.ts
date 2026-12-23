import { diff } from '@codemirror/merge';
import { EditorSelection } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

/** Where a person is in the text of a comparison, kept while the comparison shows a new version. */
export interface EditorPlace {
  text: string;
  anchor: number;
  head: number;
  /** The first line in view, and how far the view is scrolled past its top. */
  topLine: number;
  offset: number;
  focused: boolean;
}

export function readPlace(view: EditorView, scroller: HTMLElement): EditorPlace {
  const { anchor, head } = view.state.selection.main;
  const line = view.lineBlockAtHeight(scroller.scrollTop);
  return {
    text: view.state.doc.toString(),
    anchor,
    head,
    topLine: line.from,
    offset: scroller.scrollTop - line.top,
    focused: view.hasFocus,
  };
}

/** The same place in a newer text: a position follows the words it stands at. */
export function placeIn(place: EditorPlace, text: string): EditorPlace {
  if (place.text === text) return place;
  const changes = diff(place.text, text, { scanLimit: 500 });
  const moved = (position: number): number => {
    let shift = 0;
    for (const change of changes) {
      if (position < change.fromA) break;
      if (position < change.toA) return Math.min(position + shift, change.toB);
      shift = change.toB - change.toA;
    }
    return position + shift;
  };
  return {
    ...place,
    text,
    anchor: moved(place.anchor),
    head: moved(place.head),
    topLine: moved(place.topLine),
  };
}

export const placeSelection = (place: EditorPlace) =>
  EditorSelection.single(place.anchor, place.head);

/** Scrolls back once the editor has measured its lines. The second pass follows the space the
 * merge view adds beside inserted and removed lines, which the first measurement brings. */
export function restoreScroll(view: EditorView, scroller: HTMLElement, place: EditorPlace): void {
  const scroll = (passes: number) =>
    view.requestMeasure({
      read: () => view.lineBlockAt(place.topLine).top + place.offset,
      write: (top) => {
        scroller.scrollTop = top;
        if (passes > 1) scroll(passes - 1);
      },
    });
  scroll(2);
}

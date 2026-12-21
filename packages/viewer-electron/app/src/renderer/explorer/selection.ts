import { useEffect, useMemo, useRef } from 'react';
import type { FileEntry, SortKey } from '../../domain/contracts';
import { entryOrder } from '../../domain/files/entries';
import type { BrowseSession } from '../workspace/sessions';

export type FileModifiers = { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean };
export type FileKey = Pick<
  KeyboardEvent,
  | 'key'
  | 'code'
  | 'shiftKey'
  | 'metaKey'
  | 'ctrlKey'
  | 'altKey'
  | 'target'
  | 'preventDefault'
  | 'stopPropagation'
> & {
  /** Passed on by Quick Preview, which shows the plane's selection: its dialog would otherwise
   * keep the plane from the keys. */
  fromQuickPreview?: boolean;
};
const keyboards = new Map<string, (event: FileKey) => void>();

/** File views and their chrome share input ownership, without subscribing the engine to selection. */
export function useFileKeyboard(id: string, handler: (event: FileKey) => void) {
  const current = useRef(handler);
  current.current = handler;
  useEffect(() => {
    const invoke = (event: FileKey) => current.current(event);
    keyboards.set(id, invoke);
    return () => {
      if (keyboards.get(id) === invoke) keyboards.delete(id);
    };
  }, [id]);
  return handler;
}
/** Whether a plane's file view is there to take keys. */
export const hasFileKeyboard = (id: string) => keyboards.has(id);
export function routeFileKeyboard(id: string, event: FileKey): void {
  keyboards.get(id)?.(event);
}
const previewKeys = [
  'ArrowDown',
  'ArrowUp',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
];
export function fileControlOwnsKey(event: FileKey): boolean {
  if (!(event.target instanceof Element)) return false;
  if (event.target.closest('[role="separator"]')) return true;
  // A preview's keys are its own; `keepPreviewKeys` keeps them from the space once it has had them.
  if (event.target.closest('.preview-host')) return true;
  return (
    [' ', 'Enter'].includes(event.key) &&
    !!event.target.closest('button:not([data-file-path]), [role="button"]')
  );
}
/**
 * The ref of a preview inside a view: its navigation keys stop at its edge once the preview has had
 * them, so neither the view nor the space moves on them. They were stopped while still capturing,
 * before the preview had them: a focused drawing could not pan with the arrows or reframe with Home.
 */
export function keepPreviewKeys(element: HTMLElement | null): (() => void) | undefined {
  if (!element) return;
  const keydown = (event: KeyboardEvent) => {
    if (previewKeys.includes(event.key)) event.stopPropagation();
  };
  element.addEventListener('keydown', keydown);
  return () => element.removeEventListener('keydown', keydown);
}

/** The moving cursor is independent of the fixed range anchor and the ordered selected paths. */
/** Every order a view sorts by, the default first. */
const sortKeys: readonly SortKey[] = ['name', 'modified', 'created', 'size', 'kind', 'extension'];
const orders = [true, false].flatMap((foldersFirst) =>
  sortKeys.flatMap((key) =>
    [false, true].map((descending) => entryOrder(key, descending, foldersFirst)),
  ),
);
/**
 * Where `entry`, no longer in `scope`, stood in it, as a file a search has just hidden: the index of
 * the first entry after it, by the order `scope` is sorted in. None when no order a view uses fits.
 */
function standing(scope: readonly FileEntry[], entry: FileEntry): number | undefined {
  for (const order of orders) {
    if (scope.some((item, index) => index > 0 && order(scope[index - 1]!, item) > 0)) continue;
    const after = scope.findIndex((item) => order(entry, item) < 0);
    return after < 0 ? scope.length : after;
  }
}

const foldName = (value: string) =>
  value.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase();
/**
 * The letters typed over a view's files. Typed together they are the start of a name; the same
 * letter again goes to the next name that starts with it, and round to the first.
 */
export class TypedName {
  private prefix = '';
  private at = 0;
  find(
    scope: readonly FileEntry[],
    cursor: string | undefined,
    text: string,
    now = performance.now(),
  ): FileEntry | undefined {
    const character = foldName(text);
    if (now - this.at > 900) this.prefix = '';
    const cycle = this.prefix === character;
    this.prefix = cycle ? character : this.prefix + character;
    this.at = now;
    const current = scope.findIndex((entry) => entry.path === cursor);
    const ordered =
      cycle || this.prefix.length === character.length
        ? [...scope.slice(current + 1), ...scope.slice(0, current + 1)]
        : scope;
    return ordered.find((entry) => foldName(entry.name).startsWith(this.prefix));
  }
}

export class FileSelection {
  private typed = new TypedName();
  constructor(
    private session: Pick<BrowseSession, 'selection' | 'anchor' | 'cursor' | 'cache'>,
    private commit: (paths: string[]) => void,
  ) {}
  private apply(entries: readonly FileEntry[], preserve = false) {
    for (const entry of entries) this.session.cache.set(entry.path, entry);
    const paths = entries.map((entry) => entry.path);
    this.commit(preserve ? [...new Set([...this.session.selection, ...paths])] : paths);
  }
  click(entry: FileEntry, modifiers: FileModifiers, scope: readonly FileEntry[]) {
    const { session } = this;
    session.cursor = entry.path;
    if (modifiers.shiftKey) {
      let anchor = scope.findIndex((file) => file.path === session.anchor);
      const index = scope.findIndex((file) => file.path === entry.path);
      if (anchor < 0) {
        session.anchor = entry.path;
        anchor = index;
      }
      this.apply(
        scope.slice(Math.min(anchor, index), Math.max(anchor, index) + 1),
        modifiers.metaKey || modifiers.ctrlKey,
      );
    } else {
      session.anchor = entry.path;
      session.cache.set(entry.path, entry);
      this.commit(
        modifiers.metaKey || modifiers.ctrlKey
          ? session.selection.includes(entry.path)
            ? session.selection.filter((path) => path !== entry.path)
            : [...session.selection, entry.path]
          : [entry.path],
      );
    }
  }
  move(scope: readonly FileEntry[], key: string, shift: boolean, stride = 1, page = 10) {
    if (!scope.length) return;
    const { session } = this;
    const current = scope.findIndex((entry) => entry.path === session.cursor);
    const backwards = ['ArrowUp', 'ArrowLeft', 'PageUp'].includes(key);
    const step = ['PageUp', 'PageDown'].includes(key) ? page : stride;
    // The entry the cursor is on is hidden now, as by a search typed while Quick Preview shows it:
    // the keys go on from where it stood, not from an end.
    const hidden = current < 0 && session.cursor ? session.cache.get(session.cursor) : undefined;
    const after = hidden ? standing(scope, hidden) : undefined;
    const clamp = (value: number) => Math.max(0, Math.min(scope.length - 1, value));
    const index =
      key === 'Home'
        ? 0
        : key === 'End'
          ? scope.length - 1
          : after !== undefined
            ? clamp(backwards ? after - step : after + step - 1)
            : current < 0
              ? backwards
                ? scope.length - 1
                : 0
              : clamp(current + (backwards ? -step : step));
    const target = scope[index];
    if (!target) return;
    if (shift && !scope.some((entry) => entry.path === session.anchor))
      session.anchor = (scope[current] ?? target).path;
    this.click(target, { shiftKey: shift, metaKey: false, ctrlKey: false }, scope);
  }
  type(scope: readonly FileEntry[], text: string, now?: number): FileEntry | undefined {
    const entry = this.typed.find(scope, this.session.cursor, text, now);
    if (entry) this.click(entry, { shiftKey: false, metaKey: false, ctrlKey: false }, scope);
    return entry;
  }
  target(entry: FileEntry) {
    this.session.cache.set(entry.path, entry);
    if (!this.session.selection.includes(entry.path))
      this.click(entry, { shiftKey: false, metaKey: false, ctrlKey: false }, [entry]);
  }
  all(scope: readonly FileEntry[]) {
    if (!scope.some((entry) => entry.path === this.session.cursor)) {
      this.session.cursor = scope[0]?.path || '';
      this.session.anchor = this.session.cursor;
    }
    this.apply(scope);
  }
  invert(scope: readonly FileEntry[]) {
    const selected = new Set(this.session.selection);
    const next = scope.filter((entry) => !selected.has(entry.path));
    this.session.cursor = next[0]?.path || '';
    this.session.anchor = this.session.cursor;
    this.apply(next);
  }
  /** Marquee selection: the entries under the rectangle, added to `base`. */
  region(entries: readonly FileEntry[], base: readonly string[] = []) {
    for (const entry of entries) this.session.cache.set(entry.path, entry);
    const first = entries[0],
      last = entries.at(-1);
    if (first && last) {
      this.session.anchor = first.path;
      this.session.cursor = last.path;
    }
    this.commit([...new Set([...base, ...entries.map((entry) => entry.path)])]);
  }
  clear() {
    this.session.cursor = '';
    this.session.anchor = '';
    this.commit([]);
  }
  removeBranch(path: string) {
    const belongs = (value: string) =>
      value === path ||
      value.startsWith(path.replace(/[\\/]$/, '') + (path.includes('\\') ? '\\' : '/'));
    for (const key of this.session.cache.keys()) if (belongs(key)) this.session.cache.delete(key);
    if (belongs(this.session.cursor)) this.session.cursor = '';
    if (belongs(this.session.anchor)) this.session.anchor = '';
    const next = this.session.selection.filter((value) => !belongs(value));
    if (next.length !== this.session.selection.length) this.commit(next);
  }
}
export function useFileSelection(session: BrowseSession, commit: (paths: string[]) => void) {
  return useMemo(() => new FileSelection(session, commit), [session, commit]);
}

export function blankFileSpace(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    !!target.closest(
      '.folder-content, .file-scroll, .gallery-strip, .gallery-preview, .search-explorer > .empty-state',
    ) &&
    !target.closest(
      '[data-file-path], [data-server-item], button, input, select, textarea, a, [role=separator], .preview-host',
    )
  );
}

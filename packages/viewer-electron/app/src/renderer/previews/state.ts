import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import type { PreviewContext } from './contracts';
import type { FileEntry } from '../../domain/contracts';
import {
  sameSourceVersion,
  sourceVersion,
  type SourceVersion,
} from '../../domain/files/inspection';
import { activeWorkspace, getState, previewValues, savePreviewValue } from '../state/store';
import { rememberPreviewFile } from '../state/persistence';
import type { JSONValue } from '../../domain/workspaces/project';
import { preservePreviewValue } from '../../domain/previews/history';
const views = new Map<string, Map<string, unknown>>();
export function previewState(id: string, file?: FileEntry): NonNullable<PreviewContext['state']> {
  const owner = getState() && activeWorkspace().id;
  if (owner && activeWorkspace().panes.some((pane) => pane.id === id))
    return {
      get: (key) => {
        const values = previewValues(id, owner),
          before = values['_sourceVersion'] as SourceVersion | undefined;
        if (
          file &&
          before &&
          !sameSourceVersion(before, sourceVersion(file)) &&
          !preservePreviewValue(key)
        )
          return;
        return values[key];
      },
      set: (key, value) => {
        const before = previewValues(id, owner)['_sourceVersion'] as SourceVersion | undefined;
        // Record the source version only when it changes; a new file resets its view.
        if (file && !(before && sameSourceVersion(before, sourceVersion(file))))
          savePreviewValue(id, '_sourceVersion', sourceVersion(file), owner, !!before);
        savePreviewValue(id, key, value, owner);
      },
    };
  const cacheID = owner ? owner + ':' + id : id;
  let view = views.get(cacheID);
  if (!view) {
    const remembered =
      file && owner
        ? getState().saved.previewHistory?.[owner]?.find((entry) => entry.path === file.path)
            ?.values
        : undefined;
    view = new Map(Object.entries(remembered ?? {}));
    views.set(cacheID, view);
    while (views.size > 500) views.delete(views.keys().next().value!);
  }
  // A loading PreviewHost asks for state before its resource metadata exists.
  // Hydrate that placeholder too, before its first rendered view can save zero.
  if (file && owner && !view.has('_sourceVersion')) {
    const remembered = getState().saved.previewHistory?.[owner]?.find(
      (entry) => entry.path === file.path,
    )?.values;
    for (const [key, value] of Object.entries(remembered ?? {}))
      if (!view.has(key)) view.set(key, value);
  }
  // Reset transient coordinates after a source revision, retaining notes and reading markers.
  return {
    get: (key) => {
      const before = view!.get('_sourceVersion') as SourceVersion | undefined;
      if (
        file &&
        before &&
        !sameSourceVersion(before, sourceVersion(file)) &&
        !preservePreviewValue(key)
      )
        return;
      return view!.get(key);
    },
    set: (key, value) => {
      const before = view!.get('_sourceVersion') as SourceVersion | undefined;
      if (file && !(before && sameSourceVersion(before, sourceVersion(file)))) {
        if (before)
          for (const old of [...view!.keys()]) if (!preservePreviewValue(old)) view!.delete(old);
        view!.set('_sourceVersion', sourceVersion(file));
      }
      view!.set(key, value);
      if (file && owner) {
        const values = Object.fromEntries(view!) as Record<string, JSONValue>;
        rememberPreviewFile(owner, file.path, values);
      }
    },
  };
}
export function usePreviewState<T>(
  context: Pick<PreviewContext, 'state'>,
  key: string,
  initial: T,
): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(
    () => (context.state?.get(key) as T | undefined) ?? initial,
  );
  useEffect(
    () => context.state?.subscribe?.(key, (next) => setValue(() => next as T)),
    [context.state, key],
  );
  const set = useCallback(
    (next: SetStateAction<T>) => {
      setValue((previous) => {
        const value = typeof next === 'function' ? (next as (value: T) => T)(previous) : next;
        context.state?.set(key, value);
        return value;
      });
    },
    [context.state, key],
  );
  return [value, set];
}
